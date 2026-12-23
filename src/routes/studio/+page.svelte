<script lang="ts">
	import { onMount } from 'svelte';
	import { page } from '$app/state';
	import { appUrl } from '../../lib/apps';
	import SiteBar from '../../lib/bloom/SiteBar.svelte';
	import {
		AUDIO_ONLY_FORMATS,
		applyDocScanToCanvas,
		applyUnsharpMaskToCanvas,
		buildAudioFfmpegArgs,
		buildVideoFfmpegArgs,
		encodeBmp24,
		encodeTiffRgb,
		runBrowserFfmpeg,
		runBrowserGuitarTab,
		runBrowserPhotoOcr,
		runBrowserWhisperTranscribe,
		wrapPngAsIco
	} from '../../lib/studio/browserEngine';
	import { buildPdfFromCanvases } from '../../lib/studio/pdf';
	import { rotationLayout } from '../../lib/studio/rotate';
	import { stitchLayout } from '../../lib/studio/stitch';
	import { cropRectToPixels, fitToRatio, initialCropRect, normRatio, type CropRect } from '../../lib/studio/crop';
	import CropOverlay from '../../lib/studio/CropOverlay.svelte';
	import { defaultOutputFormat } from '../../lib/studio/defaultFormat';
	import InfoTip from '../../lib/studio/InfoTip.svelte';
	import SaveToNotes from '../../lib/studio/SaveToNotes.svelte';
	import { AUDIO_HELP, PDF_HELP, PHOTO_HELP, VIDEO_HELP } from '../../lib/studio/controlHelp';
	import { estimateEncodedSize, findQualityForSize, formatEstimate, type SizeEstimate } from '../../lib/studio/estimateSize';

	type MediaKind = 'photo' | 'video' | 'audio';
	type EngineMode = 'local' | 'gpu';

	interface DeviceInfo {
		online: boolean;
		last_heartbeat: number;
		tunnel_url: string;
		gpu_status: string;
		hostname: string;
	}

	interface JobResult {
		id: string;
		inputName: string;
		outputName: string;
		mediaType: MediaKind;
		origSize: number;
		outSize: number;
		dimensions?: string;
		downloadUrl: string;
		transcript?: string;
		srt?: string;
		vtt?: string;
		guitarTab?: string;
		elapsedSec?: number;
		engine: string;
	}

	let device = $state<DeviceInfo>({
		online: false,
		last_heartbeat: 0,
		tunnel_url: '',
		gpu_status: '',
		hostname: 'ryan-nixos'
	});
	let localDaemonOnline = $state(false);
	let cosmoOwner = $state(false);

	// Active media state
	let activeTab = $state<MediaKind>('photo');
	let filesQueue = $state<File[]>([]);
	let selectedIdx = $state(0);
	let previewUrl = $state('');
	let mediaWidth = $state(0);
	let mediaHeight = $state(0);
	let mediaDuration = $state(0);
	let currentPlayTime = $state(0);
	let dragActive = $state(false);
	let processing = $state(false);
	let statusMsg = $state('');
	let progressPct = $state(0);
	let progressLabel = $state('');
	let engineMode = $state<EngineMode>('local');
	let checkingPc = $state(false);
	let results = $state<JobResult[]>([]);
	let activeTranscript = $state('');
	let activeSrt = $state('');
	let activeVtt = $state('');
	let activeGuitarTab = $state('');
	let theme = $state<'light' | 'dark'>('light');

	// GPU jobs run on the rig's RTX 4090. The laptop's bridge (Auto Suite, ~/Documents/auto/bridge) relays
	// them, so they need it online; they're owner-only (or a bridge on this machine, 127.0.0.1:8766).
	let pcAvailable = $derived(localDaemonOnline || (cosmoOwner && device.online));
	let pcGpuAllowed = $derived(cosmoOwner || localDaemonOnline);
	let pcStatusDetail = $derived.by(() => {
		const rig = device.gpu_status ? ` · ${device.gpu_status}` : '';
		if (localDaemonOnline) return `Laptop bridge on this computer (127.0.0.1:8766)${rig}`;
		if (device.online) {
			const ago = device.last_heartbeat
				? Math.max(0, Math.round((Date.now() - device.last_heartbeat) / 1000))
				: 0;
			return `Laptop bridge seen ${ago}s ago${rig}`;
		}
		if (device.last_heartbeat > 0) {
			const mins = Math.max(1, Math.round((Date.now() - device.last_heartbeat) / 60000));
			return `Laptop bridge offline (last seen ${mins < 60 ? `${mins}m` : `${Math.round(mins / 60)}h`} ago), so rig jobs can't be sent`;
		}
		return 'Laptop bridge offline · the browser engine is ready';
	});

	function setEngineMode(next: EngineMode) {
		engineMode = next;
		try {
			localStorage.setItem('peckhamr-studio-engine', next);
		} catch {}
	}

	function applyTheme(next: 'light' | 'dark') {
		theme = next === 'dark' ? 'dark' : 'light';
		if (typeof document !== 'undefined') {
			document.documentElement.setAttribute('data-theme', theme);
		}
		try {
			localStorage.setItem('peckhamr-theme', theme);
		} catch {}
		if (activeTab === 'audio' && currentFile) {
			drawAudioWaveform(currentFile);
		}
	}

	function toggleTheme() {
		applyTheme(theme === 'light' ? 'dark' : 'light');
	}

	// Mic / Camera capture inside converter
	let isRecordingAudio = $state(false);
	let recSeconds = $state(0);
	let mediaRecorder: MediaRecorder | null = null;
	let recChunks: BlobPart[] = [];
	let recTimer: any = null;

	// PHOTO options
	let photoFormat = $state('jpg');
	let photoQuality = $state(88);
	let photoScalePct = $state(100);
	let photoMaxDim = $state(0);
	let photoCustomW = $state(0);
	let photoCustomH = $state(0);
	let photoLockAspect = $state(true);
	// Rotation never crops: off = canvas grows to fit, on = keep pixel size and shrink to fit.
	let photoLockSize = $state(false);
	let photoRotateDeg = $state(0);
	let photoFineAngle = $state(0);
	let photoFlipH = $state(false);
	let photoFlipV = $state(false);
	let photoCropAspect = $state('free');
	// Drawn crop box (normalized to the source). Replaces the centered aspect crop when set.
	let photoCropRect = $state<CropRect | null>(null);
	let cropping = $state(false);
	let photoBrightness = $state(1.0);
	let photoContrast = $state(1.0);
	let photoSaturation = $state(1.0);
	let photoSharpness = $state(1.0);
	let photoBlurPx = $state(0);
	let photoGrayscale = $state(false);
	let photoInvert = $state(false);
	let photoSepia = $state(false);
	let photoAutocontrast = $state(false);
	let photoDocScan = $state(false);
	let photoStripExif = $state(true);
	let photoTranscribe = $state(false);
	let photoTranscribeHint = $state('');

	// PDF Input & Output options
	let pdfTotalPages = $state(0);
	let pdfPreviewPage = $state(1);
	let pdfPageMode = $state<'all' | 'current' | 'stitch' | 'stitch-h' | 'range'>('all');
	let pdfPageRange = $state('');
	let pdfDpi = $state(200);
	let pdfPageLayout = $state<'fit' | 'letter' | 'a4'>('fit');
	let pdfMergeQueue = $state(true);
	let pdfLoadingPreview = $state(false);

	// VIDEO options
	let videoFormat = $state('mp4');
	let videoCodec = $state('h264');
	let videoResolution = $state('original');
	let videoCustomW = $state(0);
	let videoCustomH = $state(0);
	let videoFps = $state(0);
	let videoCrf = $state(23);
	let videoTargetMb = $state(0);
	let videoRotateDeg = $state(0);
	let videoFlipH = $state(false);
	let videoFlipV = $state(false);
	let videoGrayscale = $state(false);
	let videoTrimStart = $state('');
	let videoTrimEnd = $state('');
	let videoSpeed = $state(1.0);
	let videoMute = $state(false);
	let videoNormalize = $state(false);
	let videoGainDb = $state(0);
	let videoTranscribe = $state(false);
	let videoBurnSubs = $state(false);

	// AUDIO options
	let audioFormat = $state('mp3');
	let audioBitrate = $state('192k');
	let audioSampleRate = $state(0);
	let audioChannels = $state(0);
	let audioTrimStart = $state('');
	let audioTrimEnd = $state('');
	let audioSpeed = $state(1.0);
	let audioPitchSemitones = $state(0);
	let audioGainDb = $state(0);
	let audioFadeIn = $state(0);
	let audioFadeOut = $state(0);
	let audioNormalize = $state(false);
	let audioStripSilence = $state(false);
	let audioVoiceClean = $state(false);
	let audioReverse = $state(false);
	let audioTranscribe = $state(false);
	let audioGuitarTab = $state(false);

	let fileInputEl: HTMLInputElement | undefined = $state();
	let videoPreviewEl: HTMLVideoElement | undefined = $state();
	let audioPreviewEl: HTMLAudioElement | undefined = $state();
	let waveformCanvasEl: HTMLCanvasElement | undefined = $state();

	let currentFile = $derived(filesQueue[selectedIdx] || null);
	let isPdfInput = $derived(
		currentFile
			? (currentFile.type || '').toLowerCase() === 'application/pdf' ||
					currentFile.name.toLowerCase().endsWith('.pdf')
			: false
	);

	let cssFilterPreview = $derived.by(() => {
		if (activeTab !== 'photo') return '';
		const parts: string[] = [];
		if (photoBrightness !== 1) parts.push(`brightness(${photoBrightness})`);
		if (photoContrast !== 1) parts.push(`contrast(${photoContrast})`);
		if (photoSaturation !== 1) parts.push(`saturate(${photoSaturation})`);
		if (photoGrayscale || photoDocScan) parts.push('grayscale(1)');
		if (photoInvert) parts.push('invert(1)');
		if (photoSepia) parts.push('sepia(1)');
		if (photoBlurPx > 0) parts.push(`blur(${photoBlurPx}px)`);
		if (photoDocScan) parts.push('contrast(1.65) brightness(1.08)');
		return parts.join(' ');
	});

	let cssTransformPreview = $derived.by(() => {
		const rot = (activeTab === 'photo' ? photoRotateDeg + photoFineAngle : videoRotateDeg) || 0;
		const sx = (activeTab === 'photo' ? photoFlipH : videoFlipH) ? -1 : 1;
		const sy = (activeTab === 'photo' ? photoFlipV : videoFlipV) ? -1 : 1;
		return `rotate(${rot}deg) scale(${sx}, ${sy})`;
	});

	async function pollBackendStatus() {
		checkingPc = true;
		try {
			// 1. Check local daemon on 127.0.0.1:8766
			try {
				const c = new AbortController();
				const id = setTimeout(() => c.abort(), 1200);
				const r = await fetch('http://127.0.0.1:8766/api/state', { signal: c.signal });
				clearTimeout(id);
				localDaemonOnline = r.ok;
			} catch {
				localDaemonOnline = false;
			}

			// 2. Check Cosmo D1 device state
			try {
				const res = await fetch(appUrl('cosmo', '/api?action=device_status'), { cache: 'no-store' });
				if (res.ok) {
					const data = (await res.json()) as { ok?: boolean; device?: typeof device };
					if (data.ok && data.device) {
						device = data.device;
					}
				}
			} catch {}
		} finally {
			checkingPc = false;
		}
	}

	onMount(() => {
		try {
			const saved = localStorage.getItem('peckhamr-theme');
			applyTheme(saved === 'dark' ? 'dark' : 'light');
		} catch {
			applyTheme('light');
		}
		try {
			const savedEng =
				localStorage.getItem('peckhamr-studio-engine') ?? localStorage.getItem('peckhamr-media-engine');
			if (savedEng === 'local' || savedEng === 'gpu') {
				engineMode = savedEng;
			}
		} catch {}
		pollBackendStatus();
		const timer = setInterval(pollBackendStatus, 5000);

		void checkCosmoOwner();
		const cosmoId = page.url.searchParams.get('cosmo');
		if (cosmoId) void loadFromCosmo(cosmoId, page.url.searchParams.get('folder') || '');

		const onPaste = (e: ClipboardEvent) => {
			if (e.clipboardData?.files && e.clipboardData.files.length > 0) {
				loadFiles(e.clipboardData.files);
			}
		};
		window.addEventListener('paste', onPaste);
		return () => {
			clearInterval(timer);
			window.removeEventListener('paste', onPaste);
		};
	});

	function isFilePdf(file: File): boolean {
		const t = (file.type || '').toLowerCase();
		const ext = file.name.split('.').pop()?.toLowerCase() || '';
		return t === 'application/pdf' || ext === 'pdf';
	}

	let _pdfJsPromise: Promise<any> | null = null;
	async function getPdfJs(): Promise<any> {
		if (!_pdfJsPromise) {
			_pdfJsPromise = (async () => {
				const pdfjsUrl = 'https://cdn.jsdelivr.net/npm/pdfjs-dist@4.10.38/build/pdf.min.mjs';
				const pdfjs: any = await import(/* @vite-ignore */ pdfjsUrl);
				pdfjs.GlobalWorkerOptions.workerSrc =
					'https://cdn.jsdelivr.net/npm/pdfjs-dist@4.10.38/build/pdf.worker.min.mjs';
				return pdfjs;
			})();
		}
		return _pdfJsPromise;
	}

	async function renderPdfPageToCanvas(
		pdfDoc: any,
		pageNum: number,
		scale: number
	): Promise<HTMLCanvasElement> {
		const page = await pdfDoc.getPage(Math.max(1, Math.min(pdfDoc.numPages, pageNum)));
		const viewport = page.getViewport({ scale });
		const canvas = document.createElement('canvas');
		canvas.width = Math.max(1, Math.round(viewport.width));
		canvas.height = Math.max(1, Math.round(viewport.height));
		const ctx = canvas.getContext('2d')!;
		ctx.fillStyle = '#ffffff';
		ctx.fillRect(0, 0, canvas.width, canvas.height);
		await page.render({ canvasContext: ctx, viewport }).promise;
		return canvas;
	}

	async function loadPdfPreview(file: File, pageNum = 1) {
		pdfLoadingPreview = true;
		try {
			const pdfjs = await getPdfJs();
			const buf = await file.arrayBuffer();
			const pdfDoc = await pdfjs.getDocument({ data: buf }).promise;
			pdfTotalPages = pdfDoc.numPages;
			const targetPage = Math.max(1, Math.min(pdfDoc.numPages, pageNum));
			pdfPreviewPage = targetPage;
			const canvas = await renderPdfPageToCanvas(pdfDoc, targetPage, pdfDpi / 72);
			mediaWidth = canvas.width;
			mediaHeight = canvas.height;
			photoCustomW = canvas.width;
			photoCustomH = canvas.height;
			const blob: Blob | null = await new Promise((r) => canvas.toBlob(r, 'image/png'));
			if (blob) {
				if (previewUrl) URL.revokeObjectURL(previewUrl);
				previewUrl = URL.createObjectURL(blob);
			}
		} catch (err: any) {
			statusMsg = `pdf preview error: ${err?.message || err}`;
		} finally {
			pdfLoadingPreview = false;
		}
	}

	async function stepPdfPreviewPage(delta: number) {
		if (!currentFile || !isFilePdf(currentFile) || pdfTotalPages <= 1) return;
		const next = Math.max(1, Math.min(pdfTotalPages, pdfPreviewPage + delta));
		if (next !== pdfPreviewPage) {
			await loadPdfPreview(currentFile, next);
		}
	}

	function detectMediaKind(file: File): MediaKind {
		const t = (file.type || '').toLowerCase();
		const ext = file.name.split('.').pop()?.toLowerCase() || '';
		if (t.startsWith('video/') || ['mp4', 'mkv', 'webm', 'mov', 'avi', 'm4v'].includes(ext)) {
			return 'video';
		}
		if (t.startsWith('audio/') || ['mp3', 'wav', 'flac', 'ogg', 'm4a', 'opus', 'aac'].includes(ext)) {
			return 'audio';
		}
		return 'photo';
	}

	// ---- Cosmo handoff ----
	// /studio/?cosmo=<file id>&folder=<folder id> opens a Drive file here (from Cosmo's "Edit in Studio"),
	// and results can be saved back: into the source's folder, or a "Studio" folder for local files.
	let cosmoSource = $state<{ id: string; folderId: string; name: string } | null>(null);
	let cosmoSaved = $state<Record<string, string>>({});
	let cosmoSaving = $state<Record<string, boolean>>({});

	function filenameFromDisposition(header: string | null, fallback: string): string {
		if (!header) return fallback;
		const star = /filename\*=UTF-8''([^;]+)/i.exec(header);
		if (star) {
			try {
				return decodeURIComponent(star[1]);
			} catch {}
		}
		const plain = /filename="([^"]+)"/i.exec(header);
		return plain ? plain[1] : fallback;
	}

	function cosmoFolderUrl(folderId: string): string {
		return appUrl('cosmo', folderId ? `/?folder=${encodeURIComponent(folderId)}` : '/');
	}

	async function checkCosmoOwner() {
		try {
			const res = await fetch('/api/auth?action=me', { cache: 'no-store' });
			const data = (await res.json()) as { isOwner?: boolean };
			cosmoOwner = Boolean(data.isOwner);
		} catch {
			cosmoOwner = false;
		} finally {
			ownerChecked = true;
		}
	}

	let ownerChecked = $state(false);
	// A saved "Rig GPU" choice doesn't apply to visitors (not saved back, so the owner's choice is kept).
	$effect(() => {
		if (ownerChecked && !pcGpuAllowed && engineMode === 'gpu') engineMode = 'local';
	});

	async function loadFromCosmo(id: string, folderId: string) {
		statusMsg = 'loading file from cosmo...';
		try {
			const res = await fetch(appUrl('cosmo', `/api?action=download&id=${encodeURIComponent(id)}`));
			if (!res.ok) {
				statusMsg =
					res.status === 401 || res.status === 403
						? 'sign in to cosmo to open drive files here'
						: `could not load the drive file (${res.status})`;
				return;
			}
			const blob = await res.blob();
			const name = filenameFromDisposition(res.headers.get('content-disposition'), 'cosmo-file');
			const type = (res.headers.get('content-type') || blob.type || '').split(';')[0].trim();
			loadFiles([new File([blob], name, { type })]);
			cosmoSource = { id, folderId, name };
			statusMsg = `opened ${name} from cosmo; saving sends results back to its folder`;
		} catch (e: any) {
			statusMsg = e?.message || 'could not load the drive file';
		}
	}

	async function saveToCosmo(key: string, blob: Blob, name: string, description: string) {
		if (cosmoSaving[key]) return;
		cosmoSaving[key] = true;
		try {
			const form = new FormData();
			form.append('file', blob, name);
			if (cosmoSource) {
				if (cosmoSource.folderId) form.append('folder_id', cosmoSource.folderId);
			} else {
				form.append('folder_name', 'Studio');
			}
			form.append('source_device', 'studio');
			form.append('description', description.slice(0, 500));
			const res = await fetch(appUrl('cosmo', '/api'), { method: 'POST', body: form });
			const data = (await res.json().catch(() => ({}))) as {
				ok?: boolean;
				error?: string;
				files?: Array<{ folder_id?: string }>;
			};
			if (!data.ok) throw new Error(data.error || `upload failed (${res.status})`);
			cosmoSaved[key] = data.files?.[0]?.folder_id ?? '';
			statusMsg = `saved ${name} to cosmo`;
		} catch (e: any) {
			statusMsg = e?.message || 'could not save to cosmo';
		} finally {
			cosmoSaving[key] = false;
		}
	}

	async function saveResultToCosmo(r: JobResult) {
		try {
			const blob = await (await fetch(r.downloadUrl)).blob();
			await saveToCosmo(r.id, blob, r.outputName, `Made in Studio from ${r.inputName}`);
		} catch (e: any) {
			statusMsg = e?.message || 'could not read the result';
		}
	}

	function saveTextToCosmo(key: string, text: string, ext: string) {
		const src = filesQueue[selectedIdx]?.name || 'transcript';
		const stem = src.replace(/\.[^./]+$/, '') || 'transcript';
		const mime = ext === 'vtt' ? 'text/vtt' : ext === 'srt' ? 'application/x-subrip' : ext === 'md' ? 'text/markdown' : 'text/plain';
		void saveToCosmo(key, new Blob([text], { type: mime }), `${stem}.${ext}`, `Text from ${src}`);
	}

	// ---- Transcript -> class note (owner only) ----
	let notesFormOpen = $state(false);
	/** Transcript text that was saved, with its note path; a new transcript gets a fresh button. */
	let notesSaved = $state<{ text: string; path: string } | null>(null);

	// Keyed by content so a new transcript doesn't inherit the previous one's "saved" state.
	const textSaveKey = $derived.by(() => {
		const text = activeGuitarTab || activeTranscript;
		return `${activeGuitarTab ? 'tab' : 'tx'}:${text.length}:${text.slice(0, 48)}`;
	});

	// ---- Live output-size estimate for the photo quality slider ----
	let photoEstimate = $state<SizeEstimate | null>(null);
	let photoEstimating = $state(false);
	let estimateGen = 0;
	let estBitmap: { file: File; bmp: Promise<ImageBitmap | null> } | null = null;
	// The adjusted canvas only depends on the non-quality settings; dragging quality just re-encodes.
	let estCanvas: { key: string; canvas: HTMLCanvasElement } | null = null;

	const CROP_ASPECTS: Record<string, number> = {
		'1:1': 1,
		'16:9': 16 / 9,
		'9:16': 9 / 16,
		'4:3': 4 / 3,
		'3:2': 3 / 2,
		a4: 1 / 1.4142
	};

	/** Normalized ratio the crop box keeps, from the aspect crop setting (null = free). */
	const cropBoxRatio = $derived(
		photoCropAspect in CROP_ASPECTS && mediaWidth > 0 && mediaHeight > 0
			? normRatio(CROP_ASPECTS[photoCropAspect], mediaWidth, mediaHeight)
			: null
	);

	function startCropping() {
		if (!mediaWidth || !mediaHeight) return;
		photoCropRect ??= initialCropRect(
			mediaWidth,
			mediaHeight,
			photoCropAspect in CROP_ASPECTS ? CROP_ASPECTS[photoCropAspect] : null
		);
		cropping = true;
	}

	function clearCrop() {
		photoCropRect = null;
		cropping = false;
	}

	/** Changing the aspect setting reshapes an existing crop box to match. */
	function onAspectChange() {
		queueMicrotask(() => {
			if (photoCropRect && cropBoxRatio !== null) photoCropRect = fitToRatio(photoCropRect, cropBoxRatio);
		});
	}

	/** Formats with no alpha channel: transparent areas are filled white on export. */
	const flattensAlpha = (fmt: string) => fmt === 'jpg' || fmt === 'bmp' || fmt === 'pdf' || fmt === 'tiff';

	function photoSettingsKey(file: File | null): string {
		return JSON.stringify([
			flattensAlpha(photoFormat),
			file?.name, file?.size, file?.lastModified, photoScalePct, photoMaxDim, photoCustomW, photoCustomH,
			photoLockAspect, photoLockSize, photoRotateDeg, photoFineAngle, photoFlipH, photoFlipV, photoCropAspect, photoCropRect,
			photoBrightness, photoContrast, photoSaturation, photoSharpness, photoBlurPx, photoGrayscale,
			photoInvert, photoSepia, photoAutocontrast, photoDocScan
		]);
	}

	/** The photo with every non-quality setting applied, cached per file + settings. */
	async function getAdjustedCanvas(file: File, key: string): Promise<HTMLCanvasElement | null> {
		if (estBitmap?.file !== file) {
			estCanvas = null;
			estBitmap = { file, bmp: createImageBitmap(file).catch(() => null) };
		}
		const bmp = await estBitmap.bmp;
		if (!bmp) return null;
		if (estCanvas?.key !== key) estCanvas = { key, canvas: applyPhotoAdjustmentsToCanvas(bmp, true) };
		return estCanvas.canvas;
	}

	// ---- Export preview: the real pipeline output, scaled for display ----
	const PREVIEW_MAX_EDGE = 1600;
	let exportPreviewUrl = $state('');
	let exportPreviewSize = $state<{ w: number; h: number } | null>(null);
	let exportPreviewBusy = $state(false);
	let previewGen = 0;

	function clearExportPreview() {
		if (exportPreviewUrl) URL.revokeObjectURL(exportPreviewUrl);
		exportPreviewUrl = '';
		exportPreviewSize = null;
	}

	$effect(() => {
		const file = currentFile;
		const key = photoSettingsKey(file);
		if (!file || isPdfInput || activeTab !== 'photo') {
			previewGen++;
			exportPreviewBusy = false;
			clearExportPreview();
			return;
		}
		const gen = ++previewGen;
		exportPreviewBusy = true;
		const timer = setTimeout(async () => {
			try {
				const out = await getAdjustedCanvas(file, key);
				if (gen !== previewGen) return;
				if (!out) {
					clearExportPreview();
					return;
				}
				const k = Math.min(1, PREVIEW_MAX_EDGE / Math.max(out.width, out.height));
				const view = document.createElement('canvas');
				view.width = Math.max(1, Math.round(out.width * k));
				view.height = Math.max(1, Math.round(out.height * k));
				const vctx = view.getContext('2d')!;
				vctx.imageSmoothingQuality = 'high';
				vctx.drawImage(out, 0, 0, view.width, view.height);
				const blob = await new Promise<Blob | null>((r) => view.toBlob(r, 'image/png'));
				if (gen !== previewGen || !blob) return;
				if (exportPreviewUrl) URL.revokeObjectURL(exportPreviewUrl);
				exportPreviewUrl = URL.createObjectURL(blob);
				exportPreviewSize = { w: out.width, h: out.height };
			} catch {
				if (gen === previewGen) clearExportPreview();
			} finally {
				if (gen === previewGen) exportPreviewBusy = false;
			}
		}, 250);
		return () => clearTimeout(timer);
	});

	let matchingSize = $state(false);

	/** Sets quality to the highest value whose output is no bigger than the original (+0%). */
	async function matchOriginalSize() {
		const file = currentFile;
		if (!file || matchingSize) return;
		matchingSize = true;
		try {
			const canvas = await getAdjustedCanvas(file, photoSettingsKey(file));
			if (!canvas) throw new Error('could not decode this image');
			const fmt = photoFormat;
			const m = await findQualityForSize(
				async (q) => (await estimateEncodedSize(canvas, canvas.width, canvas.height, canvas.width, canvas.height, fmt, q))?.bytes ?? null,
				file.size,
				5,
				100
			);
			if (!m) throw new Error(`no size estimate for ${fmt} in this browser`);
			photoQuality = m.quality;
			statusMsg = m.fits
				? m.quality === 100
					? 'already no bigger than the original at 100%'
					: `quality ${m.quality}% keeps it at or under the original size`
				: 'still bigger than the original at 5%; downscale to shrink it further';
		} catch (e: any) {
			statusMsg = e?.message || 'could not match the original size';
		} finally {
			matchingSize = false;
		}
	}

	$effect(() => {
		const file = currentFile;
		const fmt = photoFormat;
		const q = photoQuality;
		const key = photoSettingsKey(file);
		const lossy = fmt === 'jpg' || fmt === 'webp' || fmt === 'avif' || fmt === 'pdf';
		if (!file || isPdfInput || activeTab !== 'photo' || !lossy) {
			photoEstimate = null;
			photoEstimating = false;
			return;
		}
		const gen = ++estimateGen;
		photoEstimating = true;
		const timer = setTimeout(async () => {
			try {
				const c = await getAdjustedCanvas(file, key);
				if (gen !== estimateGen) return;
				if (!c) {
					photoEstimate = null;
					return;
				}
				const est = await estimateEncodedSize(c, c.width, c.height, c.width, c.height, fmt, q);
				if (gen === estimateGen) photoEstimate = est;
			} catch {
				if (gen === estimateGen) photoEstimate = null;
			} finally {
				if (gen === estimateGen) photoEstimating = false;
			}
		}, 300);
		return () => clearTimeout(timer);
	});

	function loadFiles(list: FileList | File[] | null) {
		if (!list || list.length === 0) return;
		cosmoSource = null;
		editHistory = [];
		const arr = Array.from(list);
		filesQueue = arr;
		selectedIdx = 0;
		photoCropRect = null;
		cropping = false;
		selectFile(0);
		// Output starts in the input's format (set on load only, so a format picked
		// for a batch isn't reset when clicking between files).
		const kind = detectMediaKind(arr[0]);
		const fmt = defaultOutputFormat(arr[0].name, arr[0].type, kind);
		if (kind === 'photo') photoFormat = fmt;
		else if (kind === 'video') videoFormat = fmt;
		else audioFormat = fmt;
	}

	function inputFormat(kind: 'photo' | 'video' | 'audio'): string {
		const f = currentFile;
		return f && detectMediaKind(f) === kind
			? defaultOutputFormat(f.name, f.type, kind)
			: { photo: 'jpg', video: 'mp4', audio: 'mp3' }[kind];
	}

	function selectFile(idx: number) {
		selectedIdx = idx;
		const f = filesQueue[idx];
		if (!f) return;
		if (previewUrl) URL.revokeObjectURL(previewUrl);
		previewUrl = '';
		const kind = detectMediaKind(f);
		activeTab = kind;
		mediaWidth = 0;
		mediaHeight = 0;
		mediaDuration = 0;
		pdfTotalPages = 0;
		pdfPreviewPage = 1;

		if (isFilePdf(f)) {
			if (photoFormat === 'pdf') {
				photoFormat = 'png';
			}
			loadPdfPreview(f, 1);
		} else if (kind === 'photo') {
			previewUrl = URL.createObjectURL(f);
			const img = new Image();
			img.onload = () => {
				mediaWidth = img.naturalWidth;
				mediaHeight = img.naturalHeight;
				photoCustomW = img.naturalWidth;
				photoCustomH = img.naturalHeight;
			};
			img.src = previewUrl;
		} else {
			previewUrl = URL.createObjectURL(f);
			if (kind === 'audio') {
				drawAudioWaveform(f);
			}
		}
	}

	async function drawAudioWaveform(file: File) {
		try {
			const arrayBuf = await file.arrayBuffer();
			const actx = new (window.AudioContext || (window as any).webkitAudioContext)();
			const audioBuf = await actx.decodeAudioData(arrayBuf);
			mediaDuration = audioBuf.duration;
			const raw = audioBuf.getChannelData(0);
			setTimeout(() => {
				if (!waveformCanvasEl) return;
				const ctx = waveformCanvasEl.getContext('2d');
				if (!ctx) return;
				const w = (waveformCanvasEl.width = waveformCanvasEl.clientWidth || 500);
				const h = (waveformCanvasEl.height = 72);
				const styles = getComputedStyle(document.documentElement);
				const bgColor = styles.getPropertyValue('--mp-bg').trim() || (theme === 'dark' ? '#19181a' : '#faf4f2');
				const strokeColor = styles.getPropertyValue('--mp-green').trim() || (theme === 'dark' ? '#a9dc76' : '#218859');
				ctx.fillStyle = bgColor;
				ctx.fillRect(0, 0, w, h);
				ctx.strokeStyle = strokeColor;
				ctx.lineWidth = 1.2;
				ctx.beginPath();
				const step = Math.max(1, Math.floor(raw.length / w));
				const mid = h / 2;
				for (let x = 0; x < w; x++) {
					let min = 1.0;
					let max = -1.0;
					const start = x * step;
					for (let j = 0; j < step && start + j < raw.length; j++) {
						const v = raw[start + j];
						if (v < min) min = v;
						if (v > max) max = v;
					}
					ctx.moveTo(x, mid + min * mid * 0.9);
					ctx.lineTo(x, mid + max * mid * 0.9);
				}
				ctx.stroke();
			}, 40);
			actx.close();
		} catch {}
	}

	function onCustomWChange(val: number) {
		photoCustomW = val;
		if (photoLockAspect && mediaWidth > 0 && mediaHeight > 0 && val > 0) {
			photoCustomH = Math.round((val * mediaHeight) / mediaWidth);
		}
	}

	function onCustomHChange(val: number) {
		photoCustomH = val;
		if (photoLockAspect && mediaWidth > 0 && mediaHeight > 0 && val > 0) {
			photoCustomW = Math.round((val * mediaWidth) / mediaHeight);
		}
	}

	// Each tab's "reset" restores every setting on that tab, output format and quality included.
	function resetPhotoAdjustments() {
		photoFormat = inputFormat('photo');
		photoQuality = 88;
		photoLockAspect = true;
		photoLockSize = false;
		photoStripExif = true;
		pdfPageMode = 'all';
		pdfPageRange = '';
		pdfDpi = 200;
		pdfPageLayout = 'fit';
		pdfMergeQueue = true;
		resetPhotoEdits();
	}

	/** Edits that "Apply" bakes into the file (output format / quality are kept). */
	function resetPhotoEdits() {
		photoTranscribe = false;
		photoTranscribeHint = '';
		photoScalePct = 100;
		photoMaxDim = 0;
		photoCustomW = mediaWidth;
		photoCustomH = mediaHeight;
		photoRotateDeg = 0;
		photoFineAngle = 0;
		photoFlipH = false;
		photoFlipV = false;
		photoCropAspect = 'free';
		photoCropRect = null;
		cropping = false;
		photoBrightness = 1.0;
		photoContrast = 1.0;
		photoSaturation = 1.0;
		photoSharpness = 1.0;
		photoBlurPx = 0;
		photoGrayscale = false;
		photoInvert = false;
		photoSepia = false;
		photoAutocontrast = false;
		photoDocScan = false;
	}

	function resetVideoSettings() {
		videoFormat = inputFormat('video');
		videoCodec = 'h264';
		videoCrf = 23;
		resetVideoEdits();
	}

	function resetVideoEdits() {
		videoResolution = 'original';
		videoCustomW = 0;
		videoCustomH = 0;
		videoFps = 0;
		videoTargetMb = 0;
		videoRotateDeg = 0;
		videoFlipH = false;
		videoFlipV = false;
		videoGrayscale = false;
		videoTrimStart = '';
		videoTrimEnd = '';
		videoSpeed = 1.0;
		videoMute = false;
		videoNormalize = false;
		videoGainDb = 0;
		videoTranscribe = false;
		videoBurnSubs = false;
	}

	function resetAudioSettings() {
		audioFormat = inputFormat('audio');
		audioBitrate = '192k';
		audioSampleRate = 0;
		audioChannels = 0;
		resetAudioEdits();
	}

	function resetAudioEdits() {
		audioTrimStart = '';
		audioTrimEnd = '';
		audioSpeed = 1.0;
		audioPitchSemitones = 0;
		audioGainDb = 0;
		audioFadeIn = 0;
		audioFadeOut = 0;
		audioNormalize = false;
		audioStripSilence = false;
		audioVoiceClean = false;
		audioReverse = false;
		audioTranscribe = false;
		audioGuitarTab = false;
	}

	function formatBytes(bytes: number): string {
		if (!bytes || bytes <= 0) return '0 B';
		if (bytes < 1024) return `${bytes} B`;
		if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
		return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
	}

	function formatTime(sec: number): string {
		if (!sec || !isFinite(sec)) return '0:00';
		const m = Math.floor(sec / 60);
		const s = (sec % 60).toFixed(1).padStart(4, '0');
		return `${m}:${s}`;
	}

	function setTrimFromPlayhead(which: 'start' | 'end') {
		const t = currentPlayTime.toFixed(2);
		if (activeTab === 'video') {
			if (which === 'start') videoTrimStart = t;
			else videoTrimEnd = t;
		} else if (activeTab === 'audio') {
			if (which === 'start') audioTrimStart = t;
			else audioTrimEnd = t;
		}
	}

	async function grabVideoFrame() {
		if (!videoPreviewEl) return;
		const v = videoPreviewEl;
		const canvas = document.createElement('canvas');
		canvas.width = v.videoWidth || 1280;
		canvas.height = v.videoHeight || 720;
		const ctx = canvas.getContext('2d');
		if (!ctx) return;
		ctx.drawImage(v, 0, 0, canvas.width, canvas.height);
		const blob: Blob | null = await new Promise((r) => canvas.toBlob(r, 'image/png'));
		if (!blob) return;
		const url = URL.createObjectURL(blob);
		const outName = `${(currentFile?.name || 'video').replace(/\.[^.]+$/, '')}_frame_${currentPlayTime.toFixed(1)}s.png`;
		results = [
			{
				id: `frame_${Date.now()}`,
				inputName: currentFile?.name || 'video',
				outputName: outName,
				mediaType: 'photo',
				origSize: currentFile?.size || 0,
				outSize: blob.size,
				dimensions: `${canvas.width}x${canvas.height}`,
				downloadUrl: url,
				engine: 'browser-frame-grab'
			},
			...results
		];
		statusMsg = `grabbed frame (${canvas.width}x${canvas.height})`;
	}

	async function toggleAudioRecord() {
		if (isRecordingAudio) {
			if (mediaRecorder && mediaRecorder.state !== 'inactive') mediaRecorder.stop();
			if (recTimer) clearInterval(recTimer);
			isRecordingAudio = false;
			return;
		}
		try {
			const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
			recChunks = [];
			recSeconds = 0;
			mediaRecorder = new MediaRecorder(stream);
			mediaRecorder.ondataavailable = (e) => {
				if (e.data && e.data.size > 0) recChunks.push(e.data);
			};
			mediaRecorder.onstop = () => {
				stream.getTracks().forEach((t) => t.stop());
				const blob = new Blob(recChunks, { type: mediaRecorder?.mimeType || 'audio/webm' });
				const ext = (mediaRecorder?.mimeType || '').includes('mp4') ? 'm4a' : 'webm';
				const file = new File([blob], `mic_recording_${Date.now()}.${ext}`, {
					type: blob.type || 'audio/webm'
				});
				loadFiles([file]);
				statusMsg = `recorded ${recSeconds}s audio`;
			};
			mediaRecorder.start(250);
			isRecordingAudio = true;
			recTimer = setInterval(() => {
				recSeconds += 1;
			}, 1000);
		} catch (err: any) {
			statusMsg = `mic error: ${err?.message || err}`;
		}
	}

	function applyPhotoAdjustmentsToCanvas(
		source: ImageBitmap | HTMLCanvasElement,
		allowCustomDims = true
	): HTMLCanvasElement {
		const srcW = source.width;
		const srcH = source.height;

		// Aspect ratio crop calculation
		let cropX = 0;
		let cropY = 0;
		let cropW = srcW;
		let cropH = srcH;
		if (photoCropRect) {
			const c = cropRectToPixels(photoCropRect, srcW, srcH);
			cropX = c.x;
			cropY = c.y;
			cropW = c.w;
			cropH = c.h;
		} else if (photoCropAspect in CROP_ASPECTS) {
			const targetRatio = CROP_ASPECTS[photoCropAspect];
			const curRatio = srcW / srcH;
			if (curRatio > targetRatio) {
				cropW = Math.round(srcH * targetRatio);
				cropX = Math.floor((srcW - cropW) / 2);
			} else {
				cropH = Math.round(srcW / targetRatio);
				cropY = Math.floor((srcH - cropH) / 2);
			}
		}

		// Target dimensions
		let outW = cropW;
		let outH = cropH;
		if (
			allowCustomDims &&
			photoCustomW > 0 &&
			photoCustomH > 0 &&
			(photoCustomW !== mediaWidth || photoCustomH !== mediaHeight)
		) {
			outW = photoCustomW;
			outH = photoCustomH;
		} else if (photoMaxDim > 0 && Math.max(outW, outH) > photoMaxDim) {
			const s = photoMaxDim / Math.max(outW, outH);
			outW = Math.max(1, Math.round(outW * s));
			outH = Math.max(1, Math.round(outH * s));
		} else if (photoScalePct !== 100 && photoScalePct > 0) {
			const s = photoScalePct / 100;
			outW = Math.max(1, Math.round(outW * s));
			outH = Math.max(1, Math.round(outH * s));
		}

		const { canvasW, canvasH, scale: fitScale, totalDeg: totalRot } = rotationLayout(
			outW,
			outH,
			photoRotateDeg,
			photoFineAngle,
			photoLockSize
		);

		const canvas = document.createElement('canvas');
		canvas.width = canvasW;
		canvas.height = canvasH;
		const ctx = canvas.getContext('2d')!;

		// TIFF is written as RGB too, so without this its transparent areas came out black.
		if (flattensAlpha(photoFormat)) {
			ctx.fillStyle = '#ffffff';
			ctx.fillRect(0, 0, canvasW, canvasH);
		}

		ctx.filter = cssFilterPreview || 'none';
		ctx.save();
		ctx.translate(canvasW / 2, canvasH / 2);
		if (totalRot !== 0) ctx.rotate((totalRot * Math.PI) / 180);
		ctx.scale((photoFlipH ? -1 : 1) * fitScale, (photoFlipV ? -1 : 1) * fitScale);
		ctx.drawImage(source, cropX, cropY, cropW, cropH, -outW / 2, -outH / 2, outW, outH);
		ctx.restore();
		ctx.filter = 'none';

		if (photoAutocontrast) {
			const imgData = ctx.getImageData(0, 0, canvasW, canvasH);
			const d = imgData.data;
			let minLum = 255;
			let maxLum = 0;
			for (let i = 0; i < d.length; i += 4) {
				const lum = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
				if (lum < minLum) minLum = lum;
				if (lum > maxLum) maxLum = lum;
			}
			const span = Math.max(1, maxLum - minLum);
			if (span < 250) {
				const scale = 255 / span;
				for (let i = 0; i < d.length; i += 4) {
					d[i] = Math.max(0, Math.min(255, (d[i] - minLum) * scale));
					d[i + 1] = Math.max(0, Math.min(255, (d[i + 1] - minLum) * scale));
					d[i + 2] = Math.max(0, Math.min(255, (d[i + 2] - minLum) * scale));
				}
				ctx.putImageData(imgData, 0, 0);
			}
		}

		if (photoDocScan) {
			applyDocScanToCanvas(canvas);
		}
		if (Math.abs(photoSharpness - 1.0) >= 0.05) {
			applyUnsharpMaskToCanvas(canvas, photoSharpness);
		}

		return canvas;
	}

	async function canvasToJobResult(
		canvas: HTMLCanvasElement,
		inputName: string,
		origSize: number,
		stemSuffix: string,
		t0: number,
		engineLabel = 'browser-canvas'
	): Promise<JobResult> {
		const stem = inputName.replace(/\.[^.]+$/, '');
		if (photoFormat === 'pdf') {
			const pdfBlob = buildPdfFromCanvases([canvas], pdfPageLayout, photoQuality);
			const url = URL.createObjectURL(pdfBlob);
			const outName = `${stem}${stemSuffix}.pdf`;
			return {
				id: `pdf_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
				inputName,
				outputName: outName,
				mediaType: 'photo',
				origSize,
				outSize: pdfBlob.size,
				dimensions: `${canvas.width}x${canvas.height} (PDF)`,
				downloadUrl: url,
				elapsedSec: Number(((performance.now() - t0) / 1000).toFixed(2)),
				engine: `${engineLabel} (pdf)`
			};
		}

		let blob: Blob;
		if (photoFormat === 'bmp') {
			const ctx = canvas.getContext('2d')!;
			const imgData = ctx.getImageData(0, 0, canvas.width, canvas.height);
			const bmpBytes = encodeBmp24(imgData.data, canvas.width, canvas.height);
			const bmpBuf = new Uint8Array(bmpBytes.byteLength);
			bmpBuf.set(bmpBytes);
			blob = new Blob([bmpBuf], { type: 'image/bmp' });
		} else if (photoFormat === 'tiff') {
			const ctx = canvas.getContext('2d')!;
			const imgData = ctx.getImageData(0, 0, canvas.width, canvas.height);
			const tiffBytes = encodeTiffRgb(imgData.data, canvas.width, canvas.height);
			const tiffBuf = new Uint8Array(tiffBytes.byteLength);
			tiffBuf.set(tiffBytes);
			blob = new Blob([tiffBuf], { type: 'image/tiff' });
		} else if (photoFormat === 'ico') {
			const icoCanvas = document.createElement('canvas');
			const maxEdge = Math.min(256, Math.max(canvas.width, canvas.height));
			const s = maxEdge / Math.max(canvas.width, canvas.height);
			icoCanvas.width = Math.max(1, Math.round(canvas.width * s));
			icoCanvas.height = Math.max(1, Math.round(canvas.height * s));
			icoCanvas.getContext('2d')!.drawImage(canvas, 0, 0, icoCanvas.width, icoCanvas.height);
			const pngBlob: Blob = await new Promise((resolve) =>
				icoCanvas.toBlob((b) => resolve(b || new Blob()), 'image/png')
			);
			const pngBytes = new Uint8Array(await pngBlob.arrayBuffer());
			const icoBytes = wrapPngAsIco(pngBytes, icoCanvas.width, icoCanvas.height);
			const icoBuf = new Uint8Array(icoBytes.byteLength);
			icoBuf.set(icoBytes);
			blob = new Blob([icoBuf], { type: 'image/x-icon' });
		} else {
			const mimeMap: Record<string, string> = {
				jpg: 'image/jpeg',
				png: 'image/png',
				webp: 'image/webp',
				avif: 'image/avif'
			};
			const mime = mimeMap[photoFormat] || 'image/jpeg';
			blob = await new Promise((resolve) =>
				canvas.toBlob((b) => resolve(b || new Blob()), mime, photoQuality / 100)
			);
			// Browsers without an encoder silently return PNG; don't save that under the wrong extension.
			if (blob.type !== mime) {
				throw new Error(`this browser can't encode ${photoFormat.toUpperCase()}; pick another format`);
			}
		}
		const url = URL.createObjectURL(blob);
		const outName = `${stem}${stemSuffix}_${canvas.width}x${canvas.height}.${photoFormat}`;

		let ocrText = '';
		if (photoTranscribe) {
			ocrText = await runBrowserPhotoOcr(canvas, (pct, lbl) => {
				progressPct = pct;
				progressLabel = lbl;
				statusMsg = lbl;
			});
			if (ocrText) activeTranscript = ocrText;
		}

		return {
			id: `photo_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
			inputName,
			outputName: outName,
			mediaType: 'photo',
			origSize,
			outSize: blob.size,
			dimensions: `${canvas.width}x${canvas.height}`,
			downloadUrl: url,
			transcript: ocrText || undefined,
			elapsedSec: Number(((performance.now() - t0) / 1000).toFixed(2)),
			engine: photoTranscribe ? `${engineLabel} + tesseract` : engineLabel
		};
	}

	// Browser-side Photo Conversion (instant fallback & zero-latency, including Image -> PDF)
	async function convertPhotoInBrowser(file: File): Promise<JobResult> {
		if (isFilePdf(file)) {
			const jobs = await convertPdfInBrowser(file);
			return jobs[0];
		}
		const t0 = performance.now();
		const bitmap = await createImageBitmap(file);
		const canvas = applyPhotoAdjustmentsToCanvas(bitmap, true);
		return canvasToJobResult(canvas, file.name, file.size, '', t0, 'browser-canvas');
	}

	function parsePageRangeIndices(totalPages: number): number[] {
		if (pdfPageMode === 'current') {
			return [Math.max(1, Math.min(totalPages, pdfPreviewPage))];
		}
		if (pdfPageMode === 'range') {
			const pages: number[] = [];
			for (const part of pdfPageRange.split(',')) {
				const s = part.trim();
				if (!s) continue;
				if (s.includes('-')) {
					const [aStr, bStr] = s.split('-', 2);
					const a = parseInt(aStr.trim(), 10);
					const b = parseInt(bStr.trim(), 10);
					if (!isNaN(a) && !isNaN(b)) {
						for (let p = Math.min(a, b); p <= Math.max(a, b); p++) {
							if (p >= 1 && p <= totalPages && !pages.includes(p)) pages.push(p);
						}
					}
				} else {
					const p = parseInt(s, 10);
					if (!isNaN(p) && p >= 1 && p <= totalPages && !pages.includes(p)) pages.push(p);
				}
			}
			return pages.length > 0 ? pages : [Math.max(1, Math.min(totalPages, pdfPreviewPage))];
		}
		return Array.from({ length: totalPages }, (_, i) => i + 1);
	}

	// Browser-side PDF -> Image (or PDF -> multi-page PDF) via pdf.js
	async function convertPdfInBrowser(file: File): Promise<JobResult[]> {
		const t0 = performance.now();
		const pdfjs = await getPdfJs();
		const buf = await file.arrayBuffer();
		const pdfDoc = await pdfjs.getDocument({ data: buf }).promise;
		const pageNumbers = parsePageRangeIndices(pdfDoc.numPages);
		const scale = Math.max(72, Math.min(400, pdfDpi)) / 72;

		const rawPageCanvases: { pageNum: number; canvas: HTMLCanvasElement }[] = [];
		for (const pNum of pageNumbers) {
			statusMsg = `rendering pdf page ${pNum}/${pdfDoc.numPages}...`;
			const c = await renderPdfPageToCanvas(pdfDoc, pNum, scale);
			rawPageCanvases.push({ pageNum: pNum, canvas: c });
		}

		// Stitch all selected pages into 1 image: stacked (tall) or side by side (wide)
		if ((pdfPageMode === 'stitch' || pdfPageMode === 'stitch-h') && rawPageCanvases.length > 1) {
			const horizontal = pdfPageMode === 'stitch-h';
			const layout = stitchLayout(
				rawPageCanvases.map((p) => ({ w: p.canvas.width, h: p.canvas.height })),
				horizontal ? 'horizontal' : 'vertical'
			);
			const stitched = document.createElement('canvas');
			stitched.width = layout.width;
			stitched.height = layout.height;
			const sctx = stitched.getContext('2d')!;
			sctx.fillStyle = '#ffffff';
			sctx.fillRect(0, 0, layout.width, layout.height);
			rawPageCanvases.forEach((p, i) => sctx.drawImage(p.canvas, layout.positions[i].x, layout.positions[i].y));
			const adjusted = applyPhotoAdjustmentsToCanvas(stitched, false);
			const job = await canvasToJobResult(
				adjusted,
				file.name,
				file.size,
				`_stitched${horizontal ? '_h' : ''}_${rawPageCanvases.length}p`,
				t0,
				'browser-pdf.js'
			);
			return [job];
		}

		// If target format is PDF, combine all adjusted page canvases into a single PDF
		if (photoFormat === 'pdf') {
			const adjustedCanvases = rawPageCanvases.map((p) =>
				applyPhotoAdjustmentsToCanvas(p.canvas, rawPageCanvases.length === 1)
			);
			const pdfBlob = buildPdfFromCanvases(adjustedCanvases, pdfPageLayout, photoQuality);
			const url = URL.createObjectURL(pdfBlob);
			const stem = file.name.replace(/\.[^.]+$/, '');
			return [
				{
					id: `pdf_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
					inputName: file.name,
					outputName: `${stem}_${adjustedCanvases.length}p.pdf`,
					mediaType: 'photo',
					origSize: file.size,
					outSize: pdfBlob.size,
					dimensions: `${adjustedCanvases.length} page(s)`,
					downloadUrl: url,
					elapsedSec: Number(((performance.now() - t0) / 1000).toFixed(2)),
					engine: 'browser-pdf.js'
				}
			];
		}

		// Otherwise export each selected PDF page as an image (.png, .jpg, .webp, .avif, etc.)
		const jobs: JobResult[] = [];
		for (const p of rawPageCanvases) {
			const adjusted = applyPhotoAdjustmentsToCanvas(p.canvas, rawPageCanvases.length === 1);
			const suffix = pdfDoc.numPages > 1 ? `_p${p.pageNum}` : '';
			const job = await canvasToJobResult(
				adjusted,
				file.name,
				file.size,
				suffix,
				t0,
				'browser-pdf.js'
			);
			jobs.push(job);
		}
		return jobs;
	}

	// Merge multiple queued images/PDFs into a single multi-page PDF in the browser
	async function convertQueueToMergedPdfInBrowser(files: File[]): Promise<JobResult> {
		const t0 = performance.now();
		const allCanvases: HTMLCanvasElement[] = [];
		let totalOrigSize = 0;

		for (let i = 0; i < files.length; i++) {
			const f = files[i];
			totalOrigSize += f.size;
			statusMsg = `adding ${i + 1}/${files.length} to pdf: ${f.name}`;
			if (isFilePdf(f)) {
				const pdfjs = await getPdfJs();
				const buf = await f.arrayBuffer();
				const pdfDoc = await pdfjs.getDocument({ data: buf }).promise;
				const scale = Math.max(72, Math.min(400, pdfDpi)) / 72;
				for (let pNum = 1; pNum <= pdfDoc.numPages; pNum++) {
					const c = await renderPdfPageToCanvas(pdfDoc, pNum, scale);
					allCanvases.push(applyPhotoAdjustmentsToCanvas(c, false));
				}
			} else {
				const bitmap = await createImageBitmap(f);
				allCanvases.push(applyPhotoAdjustmentsToCanvas(bitmap, false));
			}
		}

		const pdfBlob = buildPdfFromCanvases(allCanvases, pdfPageLayout, photoQuality);
		const url = URL.createObjectURL(pdfBlob);
		const firstStem = files[0].name.replace(/\.[^.]+$/, '');
		return {
			id: `pdf_merged_${Date.now()}`,
			inputName: `${files.length} files`,
			outputName: `${firstStem}_merged_${allCanvases.length}p.pdf`,
			mediaType: 'photo',
			origSize: totalOrigSize,
			outSize: pdfBlob.size,
			dimensions: `${allCanvases.length} pages (PDF)`,
			downloadUrl: url,
			elapsedSec: Number(((performance.now() - t0) / 1000).toFixed(2)),
			engine: 'browser-pdf-builder'
		};
	}

	// Browser-side Video Conversion + Audio Extract + Whisper Transcription (ffmpeg.wasm + Transformers.js)
	async function convertVideoInBrowser(file: File): Promise<JobResult> {
		const t0 = performance.now();
		const fmt = (videoFormat || 'mp4').toLowerCase();
		const isAudioExtract = AUDIO_ONLY_FORMATS.has(fmt);

		const { blob, outputName } = await runBrowserFfmpeg(
			file,
			fmt,
			(inName, outName) =>
				buildVideoFfmpegArgs(inName, outName, {
					format: fmt,
					videoCodec,
					resolution: videoResolution,
					customW: videoCustomW,
					customH: videoCustomH,
					fps: videoFps,
					crf: videoCrf,
					targetMb: videoTargetMb,
					rotateDeg: videoRotateDeg,
					flipH: videoFlipH,
					flipV: videoFlipV,
					grayscale: videoGrayscale,
					trimStart: videoTrimStart,
					trimEnd: videoTrimEnd,
					speed: videoSpeed,
					mute: videoMute,
					normalize: videoNormalize,
					gainDb: videoGainDb,
					durationSec: mediaDuration || undefined
				}),
			(pct, lbl) => {
				progressPct = pct;
				progressLabel = lbl;
				statusMsg = lbl;
			}
		);

		let transcript = '';
		let srt = '';
		let vtt = '';
		if (videoTranscribe) {
			const wRes = await runBrowserWhisperTranscribe(file, (pct, lbl) => {
				progressPct = pct;
				progressLabel = lbl;
				statusMsg = lbl;
			});
			transcript = wRes.transcript;
			srt = wRes.srt;
			vtt = wRes.vtt;
			if (transcript) activeTranscript = transcript;
			if (srt) activeSrt = srt;
			if (vtt) activeVtt = vtt;
		}

		const url = URL.createObjectURL(blob);
		return {
			id: `vid_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
			inputName: file.name,
			outputName,
			mediaType: isAudioExtract ? 'audio' : 'video',
			origSize: file.size,
			outSize: blob.size,
			downloadUrl: url,
			transcript: transcript || undefined,
			srt: srt || undefined,
			vtt: vtt || undefined,
			elapsedSec: Number(((performance.now() - t0) / 1000).toFixed(2)),
			engine: videoTranscribe ? 'browser (ffmpeg.wasm + whisper)' : 'browser (ffmpeg.wasm)'
		};
	}

	// Browser-side Audio Conversion (fast WebAudio for WAV, ffmpeg.wasm for MP3/FLAC/M4A/OGG/Opus) + Whisper + Guitar Tab
	async function convertAudioInBrowser(file: File): Promise<JobResult> {
		const t0 = performance.now();
		const fmt = (audioFormat || 'mp3').toLowerCase();
		const useFfmpeg = fmt !== 'wav' || audioStripSilence;

		let outBlob: Blob;
		let outName: string;
		let baseEngine: string;

		if (useFfmpeg) {
			const ffRes = await runBrowserFfmpeg(
				file,
				fmt,
				(inName, outFile) =>
					buildAudioFfmpegArgs(inName, outFile, {
						format: fmt,
						bitrate: audioBitrate,
						sampleRate: audioSampleRate,
						channels: audioChannels,
						trimStart: audioTrimStart,
						trimEnd: audioTrimEnd,
						speed: audioSpeed,
						pitchSemitones: audioPitchSemitones,
						gainDb: audioGainDb,
						fadeIn: audioFadeIn,
						fadeOut: audioFadeOut,
						normalize: audioNormalize,
						stripSilence: audioStripSilence,
						voiceClean: audioVoiceClean,
						reverse: audioReverse,
						durationSec: mediaDuration || undefined
					}),
				(pct, lbl) => {
					progressPct = pct;
					progressLabel = lbl;
					statusMsg = lbl;
				}
			);
			outBlob = ffRes.blob;
			outName = ffRes.outputName;
			baseEngine = 'browser (ffmpeg.wasm)';
		} else {
			progressPct = 20;
			progressLabel = 'rendering wav via WebAudio...';
			const arrayBuf = await file.arrayBuffer();
			const actx = new (window.AudioContext || (window as any).webkitAudioContext)();
			const decoded = await actx.decodeAudioData(arrayBuf);
			await actx.close();

			const sr = audioSampleRate > 0 ? audioSampleRate : decoded.sampleRate;
			const numCh = audioChannels === 1 ? 1 : decoded.numberOfChannels;
			const startSec = Math.max(0, parseFloat(audioTrimStart || '0') || 0);
			const endSec = parseFloat(audioTrimEnd || '0') > startSec ? parseFloat(audioTrimEnd) : decoded.duration;
			const clipDur = Math.max(0.1, endSec - startSec);
			const pitchFactor = Math.pow(2, audioPitchSemitones / 12);
			const playbackRate = Math.max(0.25, Math.min(4.0, audioSpeed * pitchFactor));
			const renderedDur = clipDur / playbackRate;

			const offline = new OfflineAudioContext(numCh, Math.ceil(renderedDur * sr), sr);
			const src = offline.createBufferSource();

			if (audioReverse) {
				for (let c = 0; c < decoded.numberOfChannels; c++) {
					Array.prototype.reverse.call(decoded.getChannelData(c));
				}
			}

			src.buffer = decoded;
			src.playbackRate.value = playbackRate;

			let lastNode: AudioNode = src;
			if (audioVoiceClean) {
				const hp = offline.createBiquadFilter();
				hp.type = 'highpass';
				hp.frequency.value = 85;
				const lp = offline.createBiquadFilter();
				lp.type = 'lowpass';
				lp.frequency.value = 8000;
				lastNode.connect(hp);
				hp.connect(lp);
				lastNode = lp;
			}

			const gainNode = offline.createGain();
			const linearGain = Math.pow(10, audioGainDb / 20);
			gainNode.gain.setValueAtTime(linearGain, 0);
			if (audioFadeIn > 0) {
				gainNode.gain.setValueAtTime(0.001, 0);
				gainNode.gain.linearRampToValueAtTime(linearGain, Math.min(audioFadeIn, renderedDur));
			}
			if (audioFadeOut > 0 && renderedDur > audioFadeOut) {
				gainNode.gain.setValueAtTime(linearGain, renderedDur - audioFadeOut);
				gainNode.gain.linearRampToValueAtTime(0.001, renderedDur);
			}
			lastNode.connect(gainNode);
			gainNode.connect(offline.destination);

			src.start(0, startSec, clipDur);
			const rendered = await offline.startRendering();

			if (audioNormalize) {
				let peak = 0;
				for (let c = 0; c < rendered.numberOfChannels; c++) {
					const ch = rendered.getChannelData(c);
					for (let i = 0; i < ch.length; i++) {
						const a = Math.abs(ch[i]);
						if (a > peak) peak = a;
					}
				}
				if (peak > 0.001) {
					const normScale = 0.96 / peak;
					for (let c = 0; c < rendered.numberOfChannels; c++) {
						const ch = rendered.getChannelData(c);
						for (let i = 0; i < ch.length; i++) ch[i] *= normScale;
					}
				}
			}

			outBlob = audioBufferToWavBlob(rendered);
			const stem = file.name.replace(/\.[^.]+$/, '');
			outName = `${stem}_conv.wav`;
			baseEngine = 'browser (webaudio)';
		}

		let transcript = '';
		let srt = '';
		let vtt = '';
		let guitarTab = '';
		const extras: string[] = [];

		if (audioTranscribe) {
			const wRes = await runBrowserWhisperTranscribe(file, (pct, lbl) => {
				progressPct = pct;
				progressLabel = lbl;
				statusMsg = lbl;
			});
			transcript = wRes.transcript;
			srt = wRes.srt;
			vtt = wRes.vtt;
			if (transcript) activeTranscript = transcript;
			if (srt) activeSrt = srt;
			if (vtt) activeVtt = vtt;
			extras.push('whisper');
		}

		if (audioGuitarTab) {
			guitarTab = await runBrowserGuitarTab(file, (pct, lbl) => {
				progressPct = pct;
				progressLabel = lbl;
				statusMsg = lbl;
			});
			if (guitarTab) activeGuitarTab = guitarTab;
			extras.push('guitar-tab');
		}

		const url = URL.createObjectURL(outBlob);
		return {
			id: `audio_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
			inputName: file.name,
			outputName: outName,
			mediaType: 'audio',
			origSize: file.size,
			outSize: outBlob.size,
			downloadUrl: url,
			transcript: transcript || undefined,
			srt: srt || undefined,
			vtt: vtt || undefined,
			guitarTab: guitarTab || undefined,
			elapsedSec: Number(((performance.now() - t0) / 1000).toFixed(2)),
			engine: extras.length > 0 ? `${baseEngine} + ${extras.join('+')}` : baseEngine
		};
	}

	function audioBufferToWavBlob(buffer: AudioBuffer): Blob {
		const numCh = buffer.numberOfChannels;
		const sampleRate = buffer.sampleRate;
		const length = buffer.length * numCh * 2 + 44;
		const out = new ArrayBuffer(length);
		const view = new DataView(out);
		const writeStr = (offset: number, s: string) => {
			for (let i = 0; i < s.length; i++) view.setUint8(offset + i, s.charCodeAt(i));
		};
		writeStr(0, 'RIFF');
		view.setUint32(4, length - 8, true);
		writeStr(8, 'WAVE');
		writeStr(12, 'fmt ');
		view.setUint32(16, 16, true);
		view.setUint16(20, 1, true);
		view.setUint16(22, numCh, true);
		view.setUint32(24, sampleRate, true);
		view.setUint32(28, sampleRate * numCh * 2, true);
		view.setUint16(32, numCh * 2, true);
		view.setUint16(34, 16, true);
		writeStr(36, 'data');
		view.setUint32(40, length - 44, true);

		const channels: Float32Array[] = [];
		for (let c = 0; c < numCh; c++) channels.push(buffer.getChannelData(c));
		let offset = 44;
		for (let i = 0; i < buffer.length; i++) {
			for (let c = 0; c < numCh; c++) {
				const s = Math.max(-1, Math.min(1, channels[c][i]));
				view.setInt16(offset, s < 0 ? s * 0x8000 : s * 0x7fff, true);
				offset += 2;
			}
		}
		return new Blob([out], { type: 'audio/wav' });
	}

	function buildOptionsPayload(): Record<string, any> {
		if (activeTab === 'photo') {
			return {
				media_type: 'photo',
				format: photoFormat,
				quality: photoQuality,
				scale_pct: photoScalePct,
				max_dim: photoMaxDim,
				width: photoCustomW !== mediaWidth ? photoCustomW : 0,
				height: photoCustomH !== mediaHeight ? photoCustomH : 0,
				rotate_deg: photoRotateDeg + photoFineAngle,
				flip_h: photoFlipH,
				flip_v: photoFlipV,
				crop_aspect: photoCropAspect,
				crop_rect: photoCropRect,
				brightness: photoBrightness,
				contrast: photoContrast,
				saturation: photoSaturation,
				sharpness: photoSharpness,
				grayscale: photoGrayscale,
				invert: photoInvert,
				autocontrast: photoAutocontrast,
				doc_scan: photoDocScan,
				strip_exif: photoStripExif,
				transcribe: photoTranscribe,
				transcribe_hint: photoTranscribeHint,
				pdf_page: pdfPreviewPage,
				pdf_page_mode: pdfPageMode,
				pdf_page_range: pdfPageRange,
				pdf_dpi: pdfDpi,
				pdf_page_layout: pdfPageLayout
			};
		}
		if (activeTab === 'video') {
			return {
				media_type: 'video',
				format: videoFormat,
				video_codec: videoCodec,
				resolution: videoResolution,
				width: videoCustomW,
				height: videoCustomH,
				fps: videoFps,
				crf: videoCrf,
				target_mb: videoTargetMb,
				rotate_deg: videoRotateDeg,
				flip_h: videoFlipH,
				flip_v: videoFlipV,
				grayscale: videoGrayscale,
				trim_start: videoTrimStart,
				trim_end: videoTrimEnd,
				speed: videoSpeed,
				mute_audio: videoMute,
				normalize_audio: videoNormalize,
				gain_db: videoGainDb,
				transcribe: videoTranscribe,
				burn_subtitles: videoBurnSubs
			};
		}
		return {
			media_type: 'audio',
			format: audioFormat,
			bitrate: audioBitrate,
			sample_rate: audioSampleRate,
			channels: audioChannels,
			trim_start: audioTrimStart,
			trim_end: audioTrimEnd,
			speed: audioSpeed,
			pitch_semitones: audioPitchSemitones,
			gain_db: audioGainDb,
			fade_in: audioFadeIn,
			fade_out: audioFadeOut,
			normalize_audio: audioNormalize,
			strip_silence: audioStripSilence,
			voice_clean: audioVoiceClean,
			transcribe: audioTranscribe,
			guitar_tab: audioGuitarTab
		};
	}

	async function convertViaServerOrBridge(file: File, options: Record<string, any>): Promise<JobResult> {
		// 1. Try direct HTTP to local daemon (127.0.0.1:8766) or Cloudflare tunnel
		const endpoints: string[] = [];
		if (localDaemonOnline) endpoints.push('http://127.0.0.1:8766');
		if (cosmoOwner && device.tunnel_url && device.online) endpoints.push(device.tunnel_url.replace(/\/$/, ''));

		for (const base of endpoints) {
			try {
				const res = await fetch(`${base}/api/media/convert`, {
					method: 'POST',
					headers: {
						'Content-Type': 'application/octet-stream',
						'X-Filename': encodeURIComponent(file.name),
						'X-Options': encodeURIComponent(JSON.stringify(options))
					},
					body: file
				});
				const data = (await res.json()) as Record<string, any>;
				if (data.ok) {
					if (data.transcript) activeTranscript = data.transcript;
					if (data.srt) activeSrt = data.srt;
					if (data.vtt) activeVtt = data.vtt;
					if (data.guitar_tab) activeGuitarTab = data.guitar_tab;
					return {
						id: `srv_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
						inputName: file.name,
						outputName: data.output_filename,
						mediaType: data.media_type,
						origSize: data.orig_size_bytes || file.size,
						outSize: data.output_size_bytes || 0,
						dimensions: data.output_dimensions,
						downloadUrl: `${base}${data.download_url}`,
						transcript: data.transcript,
						srt: data.srt,
						vtt: data.vtt,
						guitarTab: data.guitar_tab,
						elapsedSec: data.elapsed_sec,
						engine: 'rig RTX 4090 (direct via laptop)'
					};
				}
			} catch {}
		}

		// 2. Fallback: queue in /cosmo/api studio_jobs; the laptop bridge picks it up and runs it on the rig (owner only)
		if (cosmoOwner && device.online) {
			statusMsg = 'queuing for the rig GPU...';
			const buf = await file.arrayBuffer();
			const upRes = await fetch(appUrl('cosmo', '/api'), {
				method: 'POST',
				headers: {
					'Content-Type': file.type || 'application/octet-stream',
					'X-Studio-Job': '1',
					'X-Filename': encodeURIComponent(file.name),
					'X-Studio-Options': encodeURIComponent(JSON.stringify(options))
				},
				body: buf
			});
			const upData = (await upRes.json()) as { ok?: boolean; error?: string; id?: string };
			if (!upData.ok || !upData.id) throw new Error(upData.error || 'queue failed');
			const jobId = upData.id;

			for (let attempt = 0; attempt < 45; attempt++) {
				await new Promise((r) => setTimeout(r, 2000));
				const stRes = await fetch(
					appUrl('cosmo', `/api?action=studio_job&id=${encodeURIComponent(jobId)}`),
					{ cache: 'no-store' }
				);
				const stData = (await stRes.json()) as { ok?: boolean; job?: any };
				const found = stData.job;
				if (found && found.status === 'converted') {
					let meta: any = {};
					try {
						meta = JSON.parse(found.summary_json || '{}');
					} catch {}
					if (meta.transcript) activeTranscript = meta.transcript;
					if (meta.srt) activeSrt = meta.srt;
					if (meta.vtt) activeVtt = meta.vtt;
					if (meta.guitar_tab) activeGuitarTab = meta.guitar_tab;
					return {
						id: jobId,
						inputName: file.name,
						outputName: found.output_filename || meta.output_filename || `converted_${file.name}`,
						mediaType: activeTab,
						origSize: file.size,
						outSize: meta.output_size_bytes || 0,
						dimensions: meta.output_dimensions,
						downloadUrl: appUrl('cosmo', `/api?action=studio_download&id=${encodeURIComponent(jobId)}&part=output`),
						transcript: meta.transcript,
						srt: meta.srt,
						vtt: meta.vtt,
						guitarTab: meta.guitar_tab,
						elapsedSec: meta.elapsed_sec,
						engine: 'rig RTX 4090 (queued via laptop)'
					};
				}
				if (found && found.status === 'error') {
					throw new Error('Rig GPU conversion failed');
				}
			}
			throw new Error('conversion timed out waiting for daemon');
		}

		throw new Error('The laptop bridge is offline, and this needs the rig (server-only codec or transcription)');
	}

	async function runConversion(files: File[] = filesQueue) {
		if (files.length === 0) {
			statusMsg = 'select or drop a file first';
			return;
		}
		processing = true;
		progressPct = 0;
		progressLabel = 'starting...';
		statusMsg = 'processing...';
		const options = buildOptionsPayload();

		const useGpuServer = engineMode === 'gpu' && pcAvailable;
		const fellBackFromOfflinePc = engineMode === 'gpu' && !pcAvailable;
		if (fellBackFromOfflinePc) {
			statusMsg = 'Rig GPU not available (laptop bridge offline): running in this browser...';
		}

		// Multi-file Image/PDF -> single merged PDF in browser
		if (
			activeTab === 'photo' &&
			photoFormat === 'pdf' &&
			files.length > 1 &&
			pdfMergeQueue &&
			(!photoTranscribe || !useGpuServer)
		) {
			try {
				const mergedJob = await convertQueueToMergedPdfInBrowser(files);
				results = [mergedJob, ...results];
				statusMsg = `merged ${files.length} files into 1 PDF`;
			} catch (err: any) {
				statusMsg = `error: ${err?.message || err}`;
			} finally {
				processing = false;
				progressPct = 0;
				progressLabel = '';
			}
			return;
		}

		async function runLocalForFile(f: File): Promise<JobResult[]> {
			if (activeTab === 'photo') {
				if (isFilePdf(f)) {
					return await convertPdfInBrowser(f);
				}
				return [await convertPhotoInBrowser(f)];
			}
			if (activeTab === 'video') {
				return [await convertVideoInBrowser(f)];
			}
			return [await convertAudioInBrowser(f)];
		}

		try {
			for (let i = 0; i < files.length; i++) {
				const f = files[i];
				statusMsg = `${useGpuServer ? 'Rig GPU' : 'Browser'} converting ${i + 1}/${files.length}: ${f.name}`;

				if (useGpuServer) {
					try {
						const job = await convertViaServerOrBridge(f, options);
						results = [job, ...results];
					} catch {
						statusMsg = `Rig GPU unreachable: falling back to the browser for ${f.name}...`;
						const localJobs = await runLocalForFile(f);
						results = [...localJobs.reverse(), ...results];
					}
				} else {
					const localJobs = await runLocalForFile(f);
					results = [...localJobs.reverse(), ...results];
				}
			}
			statusMsg = `done (${files.length} file${files.length > 1 ? 's' : ''}${fellBackFromOfflinePc ? ' · ran locally' : ''})`;
		} catch (err: any) {
			statusMsg = `error: ${err?.message || err}`;
		} finally {
			processing = false;
			progressPct = 0;
			progressLabel = '';
		}
	}

	// ---- Apply: export, then load that export back in as the input for further edits ----
	let editHistory = $state<File[]>([]);

	function stemOf(name: string): string {
		return name.replace(/\.[^./]+$/, '') || 'edited';
	}

	function extOf(name: string): string {
		const m = /\.([^./]+)$/.exec(name);
		return m ? m[1] : 'bin';
	}

	function swapCurrentFile(next: File) {
		const keepCosmo = cosmoSource;
		const q = [...filesQueue];
		q[selectedIdx] = next;
		filesQueue = q;
		selectFile(selectedIdx);
		cosmoSource = keepCosmo;
	}

	async function applyAndContinue() {
		const src = currentFile;
		if (!src || processing) return;
		const before = results.length;
		await runConversion([src]);
		const added = results.length - before;
		if (added !== 1) {
			if (added > 1) statusMsg = 'exported; Apply only reloads single-file results (not multi-page PDFs)';
			return;
		}
		try {
			const r = results[0];
			const blob = await (await fetch(r.downloadUrl)).blob();
			// Keep the original name so repeated applies don't pile up suffixes.
			const next = new File([blob], `${stemOf(src.name)}.${extOf(r.outputName)}`, {
				type: blob.type || src.type
			});
			editHistory = [...editHistory, src];
			swapCurrentFile(next);
			if (activeTab === 'photo') resetPhotoEdits();
			else if (activeTab === 'video') resetVideoEdits();
			else resetAudioEdits();
			statusMsg = `applied: editing ${next.name} (${formatBytes(next.size)})`;
		} catch (e: any) {
			statusMsg = `exported, but could not reload it: ${e?.message || e}`;
		}
	}

	function undoApply() {
		const prev = editHistory.at(-1);
		if (!prev || processing) return;
		editHistory = editHistory.slice(0, -1);
		swapCurrentFile(prev);
		statusMsg = `undid apply: back to ${prev.name}`;
	}

	function downloadAllResults() {
		results.forEach((r, idx) => {
			setTimeout(() => {
				const a = document.createElement('a');
				a.href = r.downloadUrl;
				a.download = r.outputName;
				a.click();
			}, idx * 140);
		});
	}

	function downloadTextBlob(content: string, filename: string) {
		const b = new Blob([content], { type: 'text/plain;charset=utf-8' });
		const u = URL.createObjectURL(b);
		const a = document.createElement('a');
		a.href = u;
		a.download = filename;
		a.click();
		setTimeout(() => URL.revokeObjectURL(u), 2000);
	}
</script>

{#snippet sliderReset(changed: boolean, reset: () => void, name: string)}
	{#if changed}
		<button
			type="button"
			class="slider-reset"
			title="Reset {name}"
			aria-label="Reset {name}"
			onclick={(e) => {
				e.preventDefault();
				reset();
			}}>↺</button
		>
	{/if}
{/snippet}

<svelte:head>
	<title>studio</title>
</svelte:head>

<SiteBar title="Studio">
			{#if statusMsg}
		<span class="msg">{statusMsg}</span>
	{/if}
	{#if pcGpuAllowed}
	<div class="engine-toggle" role="group" aria-label="Processing engine">
		<button
			type="button"
			class="engine-btn"
			class:active={engineMode === 'local'}
			onclick={() => setEngineMode('local')}
			title="Run everything 100% locally in your browser (Canvas, WebAudio, ffmpeg.wasm, Whisper, Tesseract)"
		>
			Local (Browser)
		</button>
		<button
			type="button"
			class="engine-btn"
			class:active={engineMode === 'gpu'}
			onclick={() => setEngineMode('gpu')}
			title={pcAvailable
				? `Run on the rig's RTX 4090, relayed by the laptop (${pcStatusDetail})`
				: "The laptop bridge is offline, so jobs can't reach the rig; they'll run in this browser"}
		>
			Rig GPU
		</button>
	</div>
	<button
		type="button"
		class="status"
		class:online={pcAvailable}
		class:offline={!pcAvailable}
		onclick={pollBackendStatus}
		title="{pcStatusDetail}. Click to check again."
	>
		<span class="dot"></span>
		<span>Rig: {pcAvailable ? 'Available' : 'Not available'}</span>
		<span class="pc-refresh" class:spin={checkingPc} aria-hidden="true">↻</span>
	</button>
	{/if}
</SiteBar>

<div class="wrap">
	<section class="intro">
		<p class="b-kicker">Photos · PDFs · video · audio</p>
		<p class="intro-sub">
			{pcGpuAllowed ? "Convert, trim, OCR and transcribe, in this browser or on the rig's RTX 4090 (the laptop relays those jobs, so it has to be on)." : 'Convert, trim, OCR and transcribe, right in this browser.'}
		</p>
			{#if cosmoOwner}
			<details class="api-doc">
				<summary>Use Studio from a script or AI agent</summary>
				<p>
					Send a file to <code>/studio/api</code> with an API token from Cosmo (Account, then API tokens). Convert,
					transcribe and OCR run on the rig's RTX 4090, relayed by the laptop (so it has to be on); TeX runs on the rig
					directly. Up to 100 MB per request.
				</p>
				<pre><code>curl -T clip.mov -H "Content-Type: application/octet-stream" -H "Authorization: Bearer pk_…" "{page.url.origin}/studio/api?op=convert&name=clip.mov&format=mp4"
curl -T lecture.m4a -H "Content-Type: application/octet-stream" -H "Authorization: Bearer pk_…" "{page.url.origin}/studio/api?op=transcribe&name=lecture.m4a&save=1"
curl -T scan.jpg -H "Content-Type: application/octet-stream" -H "Authorization: Bearer pk_…" "{page.url.origin}/studio/api?op=ocr&name=scan.jpg"
curl -T paper.zip -H "Content-Type: application/octet-stream" -H "Authorization: Bearer pk_…" "{page.url.origin}/studio/api?op=tex&name=paper.zip&main=paper.tex"</code></pre>
				<p>
					Each returns a <code>status_url</code>; poll it until <code>status</code> is <code>converted</code>. Text from
					transcribe and OCR is in <code>job.text</code>, the converted file at <code>job.download_url</code>.
					<code>&save=1</code> also puts the result in Drive (<code>&folder_id=</code> to pick a folder). Studio settings go in
					<code>&options=</code> as URL-encoded JSON. Links with the Studio permission work the same way with
					<code>?key=</code> instead of a token.
				</p>
			</details>
		{/if}
	</section>

	{#if pcGpuAllowed}
	<div class="pc-banner" class:online={pcAvailable} class:warn={engineMode === 'gpu' && !pcAvailable}>
		<span class="pc-banner-left">
			<span class="dot"></span>
			<strong>{pcAvailable ? 'Rig GPU available' : 'Rig GPU not available'}</strong>
			<span class="sep">·</span>
			<span class="muted">{pcStatusDetail}</span>
		</span>
		<span class="pc-banner-right">
			{#if engineMode === 'gpu' && !pcAvailable}
				<span class="warn-text">Laptop bridge offline: jobs will run in this browser</span>
				<button type="button" class="btn-xs" onclick={() => setEngineMode('local')}>
					switch to local
				</button>
			{:else if engineMode === 'local'}
				<span class="muted">Running in this browser</span>
			{:else}
				<span class="muted">Jobs run on the rig's RTX 4090 (sent through the laptop)</span>
			{/if}
		</span>
	</div>
	{/if}

	{#if processing && (progressPct > 0 || progressLabel)}
		<div class="progress-wrap" role="progressbar" aria-valuenow={progressPct} aria-valuemin={0} aria-valuemax={100}>
			<div class="progress-track">
				<div class="progress-fill" style="width: {Math.max(4, progressPct)}%;"></div>
			</div>
			<span class="progress-text">{progressLabel || statusMsg} ({progressPct}%)</span>
		</div>
	{/if}

	<!-- Mode Switcher & Dropbar -->
	<div class="mode-bar">
		<div class="tabs">
			<button type="button" class:active={activeTab === 'photo'} onclick={() => (activeTab = 'photo')}>
				Photo & PDF
			</button>
			<button type="button" class:active={activeTab === 'video'} onclick={() => (activeTab = 'video')}>
				Video
			</button>
			<button type="button" class:active={activeTab === 'audio'} onclick={() => (activeTab = 'audio')}>
				Audio
			</button>
		</div>

		<div class="quick-actions">
			<button type="button" class="btn" class:rec={isRecordingAudio} onclick={toggleAudioRecord}>
				{isRecordingAudio ? `Stop mic (${recSeconds}s)` : 'Record mic'}
			</button>
			<button type="button" class="btn" onclick={() => fileInputEl?.click()}>Select files</button>
			{#if editHistory.length}
				<button type="button" class="btn" disabled={processing} onclick={undoApply} title="Go back to the file before the last Apply">
					Undo apply
				</button>
			{/if}
			<button
				type="button"
				class="btn"
				disabled={processing || !currentFile}
				onclick={applyAndContinue}
				title="Export with these settings, then keep editing the exported file"
			>
				Apply
			</button>
			<button type="button" class="btn accent" disabled={processing || !currentFile} onclick={() => runConversion()}>
				{processing ? 'Working…' : `Convert${filesQueue.length > 1 ? ` (${filesQueue.length})` : ''}`}
			</button>
		</div>
	</div>

	<input
		type="file"
		multiple
		accept="image/*,video/*,audio/*,application/pdf,.pdf,.heic,.heif,.mkv,.flac,.opus,.webm"
		style="display:none"
		bind:this={fileInputEl}
		onchange={(e) => loadFiles((e.currentTarget as HTMLInputElement).files)}
	/>

	<div class="main-grid">
		<!-- Left Column: Dropzone + Live Preview + Queue -->
		<section class="panel preview-panel">
			<div class="panel-head">
				<span>input / preview</span>
				{#if currentFile}
					<span class="muted">
						{currentFile.name} · {formatBytes(currentFile.size)}
						{isPdfInput && pdfTotalPages ? ` · ${pdfTotalPages}p PDF` : ''}
						{mediaWidth ? ` · ${mediaWidth}×${mediaHeight}` : ''}
						{mediaDuration ? ` · ${formatTime(mediaDuration)}` : ''}
					</span>
				{/if}
			</div>

			<div
				class="dropzone"
				class:drag={dragActive}
				class:compact={!!currentFile}
				role="button"
				tabindex="0"
				ondragover={(e) => {
					e.preventDefault();
					dragActive = true;
				}}
				ondragleave={() => (dragActive = false)}
				ondrop={(e) => {
					e.preventDefault();
					dragActive = false;
					loadFiles(e.dataTransfer?.files || null);
				}}
				onclick={() => fileInputEl?.click()}
				onkeydown={(e) => e.key === 'Enter' && fileInputEl?.click()}
			>
				{currentFile
					? 'Drop, click, or paste (Ctrl+V) to replace files'
					: 'Drop a photo, PDF, video, or audio file · click to browse · or paste (Ctrl+V)'}
			</div>

			{#if currentFile && (previewUrl || pdfLoadingPreview)}
				<div class="stage">
					{#if activeTab === 'photo'}
						{#if pdfLoadingPreview && !previewUrl}
							<span class="muted">rendering pdf preview...</span>
						{:else if cropping && photoCropRect && previewUrl}
							<CropOverlay
								src={previewUrl}
								srcW={mediaWidth}
								srcH={mediaHeight}
								rect={photoCropRect}
								ratio={cropBoxRatio}
								onChange={(r) => (photoCropRect = r)}
							/>
							<div class="stage-bar">
								<span class="muted">drag the corners, edges or the box; arrow keys nudge</span>
								<button type="button" class="btn-xs" onclick={clearCrop}>clear crop</button>
								<button type="button" class="btn-xs on" onclick={() => (cropping = false)}>done</button>
							</div>
						{:else if exportPreviewUrl}
							<!-- The actual export (crop, rotation, filters, white fill for JPG/BMP/PDF/TIFF);
							     the checkerboard is whatever stays transparent. -->
							<img
								src={exportPreviewUrl}
								alt="export preview"
								class="stage-img checker"
								class:dim={exportPreviewBusy}
							/>
						{:else if previewUrl}
							<img
								src={previewUrl}
								alt="preview"
								class="stage-img checker"
								class:dim={exportPreviewBusy}
								style="filter: {cssFilterPreview}; transform: {cssTransformPreview};"
							/>
						{/if}
						{#if exportPreviewSize && !isPdfInput && !cropping}
							<div class="stage-bar">
								<span class="muted">
									export {exportPreviewSize.w}×{exportPreviewSize.h} ·
									{flattensAlpha(photoFormat)
										? `${photoFormat} has no transparency, so empty areas export white`
										: 'checkerboard = transparent in the export'}
								</span>
							</div>
						{/if}
						{#if isPdfInput && pdfTotalPages > 0}
							<div class="stage-bar">
								<span class="muted">
									pdf page {pdfPreviewPage} / {pdfTotalPages} ({pdfDpi} dpi)
								</span>
								{#if pdfTotalPages > 1}
									<button
										type="button"
										class="btn-xs"
										disabled={pdfPreviewPage <= 1 || pdfLoadingPreview}
										onclick={() => stepPdfPreviewPage(-1)}
									>
										◀ prev
									</button>
									<button
										type="button"
										class="btn-xs"
										disabled={pdfPreviewPage >= pdfTotalPages || pdfLoadingPreview}
										onclick={() => stepPdfPreviewPage(1)}
									>
										next ▶
									</button>
								{/if}
							</div>
						{/if}
					{:else if activeTab === 'video'}
						<!-- svelte-ignore a11y_media_has_caption -->
						<video
							bind:this={videoPreviewEl}
							src={previewUrl}
							controls
							class="stage-video"
							style="transform: {cssTransformPreview}; filter: {videoGrayscale ? 'grayscale(1)' : 'none'};"
							onloadedmetadata={(e) => {
								const v = e.currentTarget as HTMLVideoElement;
								mediaWidth = v.videoWidth;
								mediaHeight = v.videoHeight;
								mediaDuration = v.duration;
							}}
							ontimeupdate={(e) => {
								currentPlayTime = (e.currentTarget as HTMLVideoElement).currentTime;
							}}
						></video>
						<div class="stage-bar">
							<span class="muted">t={formatTime(currentPlayTime)}</span>
							<button type="button" class="btn-xs" onclick={() => setTrimFromPlayhead('start')}>[ set start</button>
							<button type="button" class="btn-xs" onclick={() => setTrimFromPlayhead('end')}>set end ]</button>
							<button type="button" class="btn-xs" onclick={grabVideoFrame}>frame -> png</button>
						</div>
					{:else if activeTab === 'audio'}
						<div class="audio-stage">
							<canvas bind:this={waveformCanvasEl} class="waveform"></canvas>
							<audio
								bind:this={audioPreviewEl}
								src={previewUrl}
								controls
								class="stage-audio"
								ontimeupdate={(e) => {
									currentPlayTime = (e.currentTarget as HTMLAudioElement).currentTime;
								}}
							></audio>
							<div class="stage-bar">
								<span class="muted">t={formatTime(currentPlayTime)}</span>
								<button type="button" class="btn-xs" onclick={() => setTrimFromPlayhead('start')}>[ set start</button>
								<button type="button" class="btn-xs" onclick={() => setTrimFromPlayhead('end')}>set end ]</button>
							</div>
						</div>
					{/if}
				</div>
			{/if}

			{#if filesQueue.length > 1}
				<div class="batch-strip">
					{#each filesQueue as f, idx}
						<button
							type="button"
							class="batch-pill"
							class:selected={idx === selectedIdx}
							onclick={() => selectFile(idx)}
						>
							{f.name}
						</button>
					{/each}
				</div>
			{/if}
		</section>

		<!-- Right Column: Dense Feature Matrix for Active Media Type -->
		<section class="panel controls-panel">
			{#if activeTab === 'photo'}
				<div class="panel-head">
					<span>{isPdfInput ? 'pdf → image / document parameters' : 'photo / pdf parameters'}</span>
					<button type="button" class="btn-link" onclick={resetPhotoAdjustments}>reset</button>
				</div>

				<div class="ctrl-grid">
					<label class="field">
						<span class="s-label">output format<InfoTip text={PHOTO_HELP.format} label="output format" /></span>
						<select bind:value={photoFormat}>
							<option value="png">png (lossless image)</option>
							<option value="jpg">jpg (photo)</option>
							<option value="webp">webp</option>
							<option value="avif">avif</option>
							<option value="pdf">pdf (document)</option>
							<option value="ico">ico (favicon)</option>
							<option value="bmp">bmp</option>
							<option value="tiff">tiff</option>
						</select>
					</label>

					<label class="field">
						<span class="q-label">
							<span class="s-label">quality ({photoQuality}%)<InfoTip text={PHOTO_HELP.quality} label="quality" />{@render sliderReset(photoQuality != 88, () => (photoQuality = 88), 'quality')}</span>
							{#if photoEstimate}
								<b class="q-est" class:dim={photoEstimating} title={photoEstimate.exact ? 'Exact output size' : 'Estimated from a downscaled sample'}>
									{formatEstimate(photoEstimate, currentFile?.size ?? 0)}
								</b>
							{:else if photoEstimating}
								<b class="q-est dim">estimating…</b>
							{/if}
						</span>
						<span class="q-slider">
							<input type="range" min="5" max="100" bind:value={photoQuality} />
							{#if photoEstimate || photoEstimating}
								<button
									type="button"
									class="btn-xs q-match"
									disabled={matchingSize || !currentFile}
									onclick={(e) => (e.preventDefault(), matchOriginalSize())}
									title="Set quality to the highest value that keeps the output no bigger than the original"
								>
									{matchingSize ? '…' : '±0%'}
								</button>
							{/if}
						</span>
					</label>

					{#if isPdfInput}
						<label class="field">
							<span class="s-label">pdf pages to convert<InfoTip text={PDF_HELP.pages} label="pdf pages" /></span>
							<select bind:value={pdfPageMode}>
								<option value="all">all pages ({pdfTotalPages || 'all'} images)</option>
								<option value="current">current page only (p.{pdfPreviewPage})</option>
								<option value="stitch">stitch vertically (1 tall image)</option>
								<option value="stitch-h">stitch side by side (1 wide image)</option>
								<option value="range">custom range (e.g. 1-3, 5)</option>
							</select>
						</label>

						<label class="field">
							<span class="s-label">pdf render dpi<InfoTip text={PDF_HELP.dpi} label="pdf render dpi" /></span>
							<select
								bind:value={pdfDpi}
								onchange={() => {
									if (currentFile && isFilePdf(currentFile)) {
										loadPdfPreview(currentFile, pdfPreviewPage);
									}
								}}
							>
								<option value={120}>120 dpi (compact)</option>
								<option value={150}>150 dpi (standard)</option>
								<option value={200}>200 dpi (sharp)</option>
								<option value={300}>300 dpi (print / ocr)</option>
							</select>
						</label>

						{#if pdfPageMode === 'range'}
							<label class="field" style="grid-column: 1 / -1;">
								<span class="s-label">page range (1..{pdfTotalPages || 'N'})<InfoTip text={PDF_HELP.range} label="page range" /></span>
								<input
									type="text"
									placeholder="e.g. 1-3, 5"
									bind:value={pdfPageRange}
								/>
							</label>
						{/if}
					{/if}

					{#if photoFormat === 'pdf'}
						<label class="field">
							<span class="s-label">pdf page size<InfoTip text={PDF_HELP.pageSize} label="pdf page size" /></span>
							<select bind:value={pdfPageLayout}>
								<option value="fit">fit to image (exact px)</option>
								<option value="letter">us letter (8.5 × 11 in)</option>
								<option value="a4">a4 (210 × 297 mm)</option>
							</select>
						</label>

						{#if filesQueue.length > 1}
							<div class="field" style="justify-content: flex-end;">
								<label class="chk" style="padding-bottom: 0.3rem;">
									<input type="checkbox" bind:checked={pdfMergeQueue} />
									<span>merge all {filesQueue.length} files into 1 pdf</span><InfoTip text={PDF_HELP.merge} label="merge into one PDF" />
								</label>
							</div>
						{/if}
					{/if}

					<label class="field">
						<span class="s-label">downscale %<InfoTip text={PHOTO_HELP.scale} label="downscale" /></span>
						<select bind:value={photoScalePct}>
							<option value={100}>100% (original)</option>
							<option value={75}>75%</option>
							<option value={50}>50%</option>
							<option value={33}>33%</option>
							<option value={25}>25%</option>
							<option value={10}>10%</option>
						</select>
					</label>

					<label class="field">
						<span class="s-label">max edge px<InfoTip text={PHOTO_HELP.maxEdge} label="max edge" /></span>
						<select bind:value={photoMaxDim}>
							<option value={0}>none</option>
							<option value={3840}>3840px (4k)</option>
							<option value={2560}>2560px (2k)</option>
							<option value={1920}>1920px (1080p)</option>
							<option value={1280}>1280px (720p)</option>
							<option value={800}>800px</option>
							<option value={512}>512px</option>
							<option value={256}>256px</option>
						</select>
					</label>

					<label class="field">
						<span class="s-label">width (px)<InfoTip text={PHOTO_HELP.width} label="width" /></span>
						<input
							type="number"
							min="0"
							value={photoCustomW}
							oninput={(e) => onCustomWChange(Number((e.currentTarget as HTMLInputElement).value))}
						/>
					</label>

					<label class="field">
						<span class="s-label">height (px)<InfoTip text={PHOTO_HELP.height} label="height" /></span>
						<input
							type="number"
							min="0"
							value={photoCustomH}
							oninput={(e) => onCustomHChange(Number((e.currentTarget as HTMLInputElement).value))}
						/>
					</label>

					<div class="field">
						<span class="s-label">aspect crop<InfoTip text={PHOTO_HELP.crop} label="aspect crop" /></span>
						<div class="crop-row">
						<select bind:value={photoCropAspect} onchange={onAspectChange} aria-label="aspect crop">
							<option value="free">free (no crop)</option>
							<option value="1:1">1:1 square</option>
							<option value="16:9">16:9 widescreen</option>
							<option value="9:16">9:16 vertical</option>
							<option value="4:3">4:3 standard</option>
							<option value="3:2">3:2 photo</option>
							<option value="a4">a4 / letter</option>
						</select>
						<button
							type="button"
							class="btn-xs"
							class:on={cropping || !!photoCropRect}
							disabled={!currentFile || isPdfInput || !mediaWidth}
							onclick={() => (cropping ? (cropping = false) : startCropping())}
							title="Drag a crop box over the image"
						>
							{cropping ? 'done' : photoCropRect ? '✂ edit' : '✂ draw'}
						</button>
						<InfoTip text={PHOTO_HELP.cropBox} label="crop box" />
						</div>
					</div>

					<div class="field">
						<span class="s-label">rotate / flip<InfoTip text={PHOTO_HELP.rotate} label="rotate and flip" /></span>
						<div class="btn-group">
							<button type="button" class="btn-xs" onclick={() => (photoRotateDeg = (photoRotateDeg + 270) % 360)}>-90°</button>
							<button type="button" class="btn-xs" onclick={() => (photoRotateDeg = (photoRotateDeg + 90) % 360)}>+90°</button>
							<button type="button" class="btn-xs" onclick={() => (photoRotateDeg = (photoRotateDeg + 180) % 360)}>180°</button>
							<button type="button" class="btn-xs" class:on={photoFlipH} onclick={() => (photoFlipH = !photoFlipH)}>flip H</button>
							<button type="button" class="btn-xs" class:on={photoFlipV} onclick={() => (photoFlipV = !photoFlipV)}>flip V</button>
						</div>
					</div>

					<label class="field">
						<span class="s-label">fine angle ({photoFineAngle}°)<InfoTip text={PHOTO_HELP.fineAngle} label="fine angle" />{@render sliderReset(photoFineAngle != 0, () => (photoFineAngle = 0), 'fine angle')}</span>
						<input type="range" min="-45" max="45" step="0.5" bind:value={photoFineAngle} />
					</label>

					<label class="field">
						<span class="s-label">brightness ({photoBrightness})<InfoTip text={PHOTO_HELP.brightness} label="brightness" />{@render sliderReset(photoBrightness != 1, () => (photoBrightness = 1), 'brightness')}</span>
						<input type="range" min="0.2" max="2.0" step="0.05" bind:value={photoBrightness} />
					</label>

					<label class="field">
						<span class="s-label">contrast ({photoContrast})<InfoTip text={PHOTO_HELP.contrast} label="contrast" />{@render sliderReset(photoContrast != 1, () => (photoContrast = 1), 'contrast')}</span>
						<input type="range" min="0.2" max="2.5" step="0.05" bind:value={photoContrast} />
					</label>

					<label class="field">
						<span class="s-label">saturation ({photoSaturation})<InfoTip text={PHOTO_HELP.saturation} label="saturation" />{@render sliderReset(photoSaturation != 1, () => (photoSaturation = 1), 'saturation')}</span>
						<input type="range" min="0.0" max="2.5" step="0.05" bind:value={photoSaturation} />
					</label>

					<label class="field">
						<span class="s-label">sharpness ({photoSharpness})<InfoTip text={PHOTO_HELP.sharpness} label="sharpness" />{@render sliderReset(photoSharpness != 1, () => (photoSharpness = 1), 'sharpness')}</span>
						<input type="range" min="0.0" max="3.0" step="0.1" bind:value={photoSharpness} />
					</label>

					<label class="field">
						<span class="s-label">blur ({photoBlurPx}px)<InfoTip text={PHOTO_HELP.blur} label="blur" />{@render sliderReset(photoBlurPx != 0, () => (photoBlurPx = 0), 'blur')}</span>
						<input type="range" min="0" max="20" step="0.5" bind:value={photoBlurPx} />
					</label>
				</div>

				<div class="toggles-row">
					<label class="chk"><input type="checkbox" bind:checked={photoLockAspect} /><span>lock aspect</span><InfoTip text={PHOTO_HELP.lockAspect} label="lock aspect" /></label>
					<label class="chk">
						<input type="checkbox" bind:checked={photoLockSize} /><span>lock size</span><InfoTip text={PHOTO_HELP.lockSize} label="lock size" />
					</label>
					<label class="chk"><input type="checkbox" bind:checked={photoStripExif} /><span>strip exif</span><InfoTip text={PHOTO_HELP.stripExif} label="strip exif" /></label>
					<label class="chk"><input type="checkbox" bind:checked={photoGrayscale} /><span>grayscale</span><InfoTip text={PHOTO_HELP.grayscale} label="grayscale" /></label>
					<label class="chk"><input type="checkbox" bind:checked={photoInvert} /><span>invert</span><InfoTip text={PHOTO_HELP.invert} label="invert" /></label>
					<label class="chk"><input type="checkbox" bind:checked={photoSepia} /><span>sepia</span><InfoTip text={PHOTO_HELP.sepia} label="sepia" /></label>
					<label class="chk"><input type="checkbox" bind:checked={photoAutocontrast} /><span>auto-level</span><InfoTip text={PHOTO_HELP.autoLevel} label="auto-level" /></label>
					<label class="chk"><input type="checkbox" bind:checked={photoDocScan} /><span>doc scan</span><InfoTip text={PHOTO_HELP.docScan} label="doc scan" /></label>
					<label class="chk"><input type="checkbox" bind:checked={photoTranscribe} /><span>ocr ({engineMode === 'gpu' && pcAvailable ? 'vlm latex' : 'browser tesseract'})</span><InfoTip text={PHOTO_HELP.ocr} label="OCR" /></label>
				</div>

				{#if photoTranscribe}
					<input
						type="text"
						class="input"
						placeholder="optional context/topic hint for vlm ocr..."
						bind:value={photoTranscribeHint}
					/>
				{/if}

			{:else if activeTab === 'video'}
				<div class="panel-head">
					<span>video parameters</span>
					<button
						type="button"
						class="btn-link"
						onclick={resetVideoSettings}
					>
						reset
					</button>
				</div>

				<div class="ctrl-grid">
					<label class="field">
						<span class="s-label">format / output<InfoTip text={VIDEO_HELP.format} label="video format" /></span>
						<select bind:value={videoFormat}>
							<option value="mp4">mp4 (video)</option>
							<option value="webm">webm (vp9)</option>
							<option value="mkv">mkv</option>
							<option value="mov">mov</option>
							<option value="gif">animated gif</option>
							<option value="mp3">extract audio -> mp3</option>
							<option value="wav">extract audio -> wav</option>
							<option value="m4a">extract audio -> m4a</option>
							<option value="flac">extract audio -> flac</option>
							<option value="opus">extract audio -> opus</option>
						</select>
					</label>

					<label class="field">
						<span class="s-label">codec<InfoTip text={VIDEO_HELP.codec} label="codec" /></span>
						<select bind:value={videoCodec}>
							<option value="h264">h.264 (universal)</option>
							<option value="h265">h.265 / hevc (smaller)</option>
							<option value="vp9">vp9</option>
						</select>
					</label>

					<label class="field">
						<span class="s-label">downscale resolution<InfoTip text={VIDEO_HELP.resolution} label="resolution" /></span>
						<select bind:value={videoResolution}>
							<option value="original">original</option>
							<option value="2160p">2160p (4k)</option>
							<option value="1440p">1440p (2k)</option>
							<option value="1080p">1080p (fhd)</option>
							<option value="720p">720p (hd)</option>
							<option value="480p">480p (sd)</option>
							<option value="360p">360p (compact)</option>
						</select>
					</label>

					<label class="field">
						<span class="s-label">frame rate (fps)<InfoTip text={VIDEO_HELP.fps} label="frame rate" /></span>
						<select bind:value={videoFps}>
							<option value={0}>original</option>
							<option value={60}>60 fps</option>
							<option value={30}>30 fps</option>
							<option value={24}>24 fps</option>
							<option value={15}>15 fps</option>
							<option value={10}>10 fps</option>
						</select>
					</label>

					<label class="field">
						<span class="s-label">crf quality ({videoCrf})<InfoTip text={VIDEO_HELP.crf} label="CRF quality" />{@render sliderReset(videoCrf != 23, () => (videoCrf = 23), 'crf quality')}</span>
						<input type="range" min="14" max="36" bind:value={videoCrf} />
					</label>

					<label class="field">
						<span class="s-label">target max mb (0=off)<InfoTip text={VIDEO_HELP.targetMb} label="target max MB" /></span>
						<input type="number" min="0" step="1" placeholder="e.g. 8 or 25" bind:value={videoTargetMb} />
					</label>

					<label class="field">
						<span class="s-label">trim start (s / hh:mm:ss)<InfoTip text={VIDEO_HELP.trimStart} label="trim start" /></span>
						<input type="text" placeholder="0.0" bind:value={videoTrimStart} />
					</label>

					<label class="field">
						<span class="s-label">trim end (s / hh:mm:ss)<InfoTip text={VIDEO_HELP.trimEnd} label="trim end" /></span>
						<input type="text" placeholder="end" bind:value={videoTrimEnd} />
					</label>

					<label class="field">
						<span class="s-label">speed ({videoSpeed}x)<InfoTip text={VIDEO_HELP.speed} label="speed" />{@render sliderReset(videoSpeed != 1, () => (videoSpeed = 1), 'speed')}</span>
						<input type="range" min="0.25" max="4.0" step="0.05" bind:value={videoSpeed} />
					</label>

					<label class="field">
						<span class="s-label">audio gain ({videoGainDb} dB)<InfoTip text={VIDEO_HELP.gain} label="audio gain" />{@render sliderReset(videoGainDb != 0, () => (videoGainDb = 0), 'audio gain')}</span>
						<input type="range" min="-20" max="20" step="1" bind:value={videoGainDb} />
					</label>

					<div class="field" style="grid-column: 1 / -1;">
						<span class="s-label">rotate / flip<InfoTip text={VIDEO_HELP.rotate} label="rotate and flip" /></span>
						<div class="btn-group">
							<button type="button" class="btn-xs" onclick={() => (videoRotateDeg = (videoRotateDeg + 270) % 360)}>-90°</button>
							<button type="button" class="btn-xs" onclick={() => (videoRotateDeg = (videoRotateDeg + 90) % 360)}>+90°</button>
							<button type="button" class="btn-xs" onclick={() => (videoRotateDeg = (videoRotateDeg + 180) % 360)}>180°</button>
							<button type="button" class="btn-xs" class:on={videoFlipH} onclick={() => (videoFlipH = !videoFlipH)}>flip H</button>
							<button type="button" class="btn-xs" class:on={videoFlipV} onclick={() => (videoFlipV = !videoFlipV)}>flip V</button>
						</div>
					</div>
				</div>

				<div class="toggles-row">
					<label class="chk"><input type="checkbox" bind:checked={videoMute} /><span>strip audio</span><InfoTip text={VIDEO_HELP.mute} label="strip audio" /></label>
					<label class="chk"><input type="checkbox" bind:checked={videoNormalize} /><span>loudnorm</span><InfoTip text={VIDEO_HELP.loudnorm} label="loudnorm" /></label>
					<label class="chk"><input type="checkbox" bind:checked={videoGrayscale} /><span>grayscale</span><InfoTip text={VIDEO_HELP.grayscale} label="grayscale" /></label>
					<label class="chk"><input type="checkbox" bind:checked={videoTranscribe} /><span>transcribe ({engineMode === 'gpu' && pcAvailable ? 'rig whisper' : 'browser whisper'})</span><InfoTip text={VIDEO_HELP.transcribe} label="transcribe" /></label>
					<label class="chk"><input type="checkbox" bind:checked={videoBurnSubs} /><span>burn-in subtitles</span><InfoTip text={VIDEO_HELP.burnSubs} label="burn-in subtitles" /></label>
				</div>

			{:else}
				<div class="panel-head">
					<span>audio parameters</span>
					<button
						type="button"
						class="btn-link"
						onclick={resetAudioSettings}
					>
						reset
					</button>
				</div>

				<div class="ctrl-grid">
					<label class="field">
						<span class="s-label">format<InfoTip text={AUDIO_HELP.format} label="audio format" /></span>
						<select bind:value={audioFormat}>
							<option value="mp3">mp3</option>
							<option value="wav">wav (pcm)</option>
							<option value="flac">flac (lossless)</option>
							<option value="m4a">m4a (aac)</option>
							<option value="ogg">ogg (vorbis)</option>
							<option value="opus">opus</option>
						</select>
					</label>

					<label class="field">
						<span class="s-label">bitrate<InfoTip text={AUDIO_HELP.bitrate} label="bitrate" /></span>
						<select bind:value={audioBitrate}>
							<option value="320k">320 kbps</option>
							<option value="256k">256 kbps</option>
							<option value="192k">192 kbps</option>
							<option value="128k">128 kbps</option>
							<option value="96k">96 kbps</option>
							<option value="64k">64 kbps (voice)</option>
						</select>
					</label>

					<label class="field">
						<span class="s-label">sample rate<InfoTip text={AUDIO_HELP.sampleRate} label="sample rate" /></span>
						<select bind:value={audioSampleRate}>
							<option value={0}>original</option>
							<option value={48000}>48000 Hz</option>
							<option value={44100}>44100 Hz</option>
							<option value={22050}>22050 Hz</option>
							<option value={16000}>16000 Hz (whisper)</option>
						</select>
					</label>

					<label class="field">
						<span class="s-label">channels<InfoTip text={AUDIO_HELP.channels} label="channels" /></span>
						<select bind:value={audioChannels}>
							<option value={0}>original</option>
							<option value={2}>stereo (2ch)</option>
							<option value={1}>mono (1ch)</option>
						</select>
					</label>

					<label class="field">
						<span class="s-label">trim start (s)<InfoTip text={AUDIO_HELP.trimStart} label="trim start" /></span>
						<input type="text" placeholder="0.0" bind:value={audioTrimStart} />
					</label>

					<label class="field">
						<span class="s-label">trim end (s)<InfoTip text={AUDIO_HELP.trimEnd} label="trim end" /></span>
						<input type="text" placeholder="end" bind:value={audioTrimEnd} />
					</label>

					<label class="field">
						<span class="s-label">speed / tempo ({audioSpeed}x)<InfoTip text={AUDIO_HELP.speed} label="speed" />{@render sliderReset(audioSpeed != 1, () => (audioSpeed = 1), 'speed')}</span>
						<input type="range" min="0.5" max="2.0" step="0.05" bind:value={audioSpeed} />
					</label>

					<label class="field">
						<span class="s-label">pitch ({audioPitchSemitones > 0 ? `+${audioPitchSemitones}` : audioPitchSemitones} st)<InfoTip text={AUDIO_HELP.pitch} label="pitch" />{@render sliderReset(audioPitchSemitones != 0, () => (audioPitchSemitones = 0), 'pitch')}</span>
						<input type="range" min="-12" max="12" step="1" bind:value={audioPitchSemitones} />
					</label>

					<label class="field">
						<span class="s-label">gain ({audioGainDb} dB)<InfoTip text={AUDIO_HELP.gain} label="gain" />{@render sliderReset(audioGainDb != 0, () => (audioGainDb = 0), 'gain')}</span>
						<input type="range" min="-20" max="20" step="1" bind:value={audioGainDb} />
					</label>

					<label class="field">
						<span class="s-label">fade in / out (s)<InfoTip text={AUDIO_HELP.fade} label="fades" /></span>
						<div class="row">
							<input type="number" min="0" max="30" step="0.5" placeholder="in" bind:value={audioFadeIn} />
							<input type="number" min="0" max="30" step="0.5" placeholder="out" bind:value={audioFadeOut} />
						</div>
					</label>
				</div>

				<div class="toggles-row">
					<label class="chk"><input type="checkbox" bind:checked={audioNormalize} /><span>normalize</span><InfoTip text={AUDIO_HELP.normalize} label="normalize" /></label>
					<label class="chk"><input type="checkbox" bind:checked={audioStripSilence} /><span>strip silence</span><InfoTip text={AUDIO_HELP.stripSilence} label="strip silence" /></label>
					<label class="chk"><input type="checkbox" bind:checked={audioVoiceClean} /><span>voice bandpass</span><InfoTip text={AUDIO_HELP.voiceClean} label="voice bandpass" /></label>
					<label class="chk"><input type="checkbox" bind:checked={audioReverse} /><span>reverse</span><InfoTip text={AUDIO_HELP.reverse} label="reverse" /></label>
					<label class="chk"><input type="checkbox" bind:checked={audioTranscribe} /><span>transcribe ({engineMode === 'gpu' && pcAvailable ? 'rig whisper' : 'browser whisper'})</span><InfoTip text={AUDIO_HELP.transcribe} label="transcribe" /></label>
					<label class="chk"><input type="checkbox" bind:checked={audioGuitarTab} /><span>guitar -> tab ({engineMode === 'gpu' && pcAvailable ? 'rig hpss' : 'browser'})</span><InfoTip text={AUDIO_HELP.guitarTab} label="guitar tab" /></label>
				</div>
			{/if}
		</section>
	</div>

	<!-- Transcription / OCR / Guitar Tab Output Panel -->
	{#if activeTranscript || activeGuitarTab}
		<section class="panel">
			<div class="panel-head">
				<span>transcription output</span>
				<div class="row">
					<button
						type="button"
						class="btn-xs"
						onclick={() => navigator.clipboard.writeText(activeTranscript || activeGuitarTab)}
					>
						copy
					</button>
					{#if activeTranscript}
						<button type="button" class="btn-xs" onclick={() => downloadTextBlob(activeTranscript, 'transcript.txt')}>
							.txt
						</button>
					{/if}
					{#if activeSrt}
						<button type="button" class="btn-xs" onclick={() => downloadTextBlob(activeSrt, 'subtitles.srt')}>
							.srt
						</button>
					{/if}
					{#if activeVtt}
						<button type="button" class="btn-xs" onclick={() => downloadTextBlob(activeVtt, 'subtitles.vtt')}>
							.vtt
						</button>
					{/if}
					{#if activeGuitarTab}
						<button type="button" class="btn-xs" onclick={() => downloadTextBlob(activeGuitarTab, 'guitar_tab.md')}>
							.md tab
						</button>
					{/if}
					{#if cosmoOwner}
						{@const txKey = textSaveKey}
						{#if txKey in cosmoSaved}
							<a class="btn-xs accent-link" href={cosmoFolderUrl(cosmoSaved[txKey])}>in cosmo ↗</a>
						{:else}
							<button
								type="button"
								class="btn-xs"
								disabled={cosmoSaving[txKey]}
								onclick={() =>
									activeGuitarTab
										? saveTextToCosmo(txKey, activeGuitarTab, 'md')
										: saveTextToCosmo(txKey, activeTranscript, 'txt')}
							>
								{cosmoSaving[txKey] ? 'saving…' : '→ cosmo'}
							</button>
						{/if}
						{#if activeTranscript && !activeGuitarTab}
							{#if notesSaved?.text === activeTranscript}
								<a class="btn-xs accent-link" href={`${appUrl('notes', '/')}?note=${encodeURIComponent(notesSaved.path)}`}>in notes ↗</a>
							{:else}
								<button type="button" class="btn-xs" class:on={notesFormOpen} aria-expanded={notesFormOpen} onclick={() => (notesFormOpen = !notesFormOpen)}>
									→ notes
								</button>
							{/if}
						{/if}
					{/if}
				</div>
			</div>
			{#if notesFormOpen && cosmoOwner && activeTranscript && !activeGuitarTab && notesSaved?.text !== activeTranscript}
				<SaveToNotes
					text={activeTranscript}
					sourceName={filesQueue[selectedIdx]?.name || 'transcript'}
					onSaved={(path) => {
						notesSaved = { text: activeTranscript, path };
						notesFormOpen = false;
					}}
					onCancel={() => (notesFormOpen = false)}
				/>
			{/if}
			<textarea class="transcript-box" readonly value={activeGuitarTab || activeTranscript}></textarea>
		</section>
	{/if}

	<!-- Output Queue -->
	<section class="panel">
		<div class="panel-head">
			<span>outputs ({results.length})</span>
			{#if results.length > 0}
				<div class="row">
					{#if results.length > 1}
						<button type="button" class="btn-xs accent-link" onclick={downloadAllResults}>
							save all ({results.length})
						</button>
					{/if}
					<button type="button" class="btn-link" onclick={() => (results = [])}>clear</button>
				</div>
			{/if}
		</div>

		{#if results.length === 0}
			<div class="empty">no converted files yet</div>
		{:else}
			<div class="table">
				{#each results as r (r.id)}
					<div class="trow">
						<a class="fname" href={r.downloadUrl} download={r.outputName} target="_blank">
							{r.outputName}
						</a>
						<span class="tag">{r.mediaType}</span>
						{#if r.dimensions}
							<span class="tag">{r.dimensions}</span>
						{/if}
						<span class="path">
							{formatBytes(r.origSize)} → {formatBytes(r.outSize)}
							{#if r.origSize > 0 && r.outSize > 0}
								({Math.round(((r.outSize - r.origSize) / r.origSize) * 100)}%)
							{/if}
						</span>
						<span class="meta">
							{r.engine}{r.elapsedSec ? ` · ${r.elapsedSec}s` : ''}
						</span>
						<a class="btn-xs accent-link" href={r.downloadUrl} download={r.outputName} target="_blank">
							save
						</a>
						{#if cosmoOwner}
							{#if r.id in cosmoSaved}
								<a class="btn-xs accent-link" href={cosmoFolderUrl(cosmoSaved[r.id])}>in cosmo ↗</a>
							{:else}
								<button
									type="button"
									class="btn-xs"
									disabled={cosmoSaving[r.id]}
									onclick={() => saveResultToCosmo(r)}
									title={cosmoSource ? `Save next to ${cosmoSource.name} in Cosmo` : 'Save to the Studio folder in Cosmo'}
								>
									{cosmoSaving[r.id] ? 'saving…' : '→ cosmo'}
								</button>
							{/if}
						{/if}
					</div>
				{/each}
			</div>
		{/if}
	</section>
</div>

<style>
	.wrap {
		max-width: 68rem;
		margin: 1.25rem auto 3rem auto;
		padding: 0 1rem;
		font-family: var(--ui-font);
		font-size: 0.82rem;
		color: var(--mp-text);
		display: flex;
		flex-direction: column;
		gap: 0.75rem;
	}
	.q-label {
		display: flex;
		justify-content: space-between;
		gap: 0.5rem;
	}
	.q-est {
		font-weight: 600;
		color: var(--mp-text);
		white-space: nowrap;
		transition: opacity 0.15s;
	}
	.s-label {
		display: inline-flex;
		align-items: center;
		gap: 0.3rem;
		min-height: 1.15rem;
	}
	.slider-reset {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		width: 1.15rem;
		height: 1.15rem;
		padding: 0;
		border: 1px solid var(--mp-border);
		border-radius: 999px;
		background: var(--mp-bg);
		color: var(--mp-text-muted);
		font-size: 0.72rem;
		line-height: 1;
		cursor: pointer;
	}
	.slider-reset:hover {
		border-color: var(--mp-accent);
		color: var(--mp-accent);
	}
	.crop-row {
		display: flex;
		align-items: center;
		gap: 0.35rem;
	}
	.crop-row select {
		flex: 1;
		min-width: 0;
	}
	.q-slider {
		display: flex;
		align-items: center;
		gap: 0.45rem;
	}
	.q-slider input[type='range'] {
		flex: 1;
		min-width: 0;
	}
	.q-match {
		flex-shrink: 0;
		font-variant-numeric: tabular-nums;
	}
	.q-est.dim {
		opacity: 0.5;
	}
	.sep {
		color: var(--mp-text-faint);
	}
	.msg {
		color: var(--mp-green);
		font-weight: 500;
	}

	.engine-toggle {
		display: inline-flex;
		align-items: center;
		background: var(--mp-bg-elevated);
		border: 1px solid var(--mp-border-strong);
		border-radius: var(--r-sm);
		padding: 2px;
		gap: 2px;
	}
	.engine-btn {
		background: transparent;
		border: none;
		border-radius: 6px;
		padding: 0.2rem 0.55rem;
		font-family: var(--ui-font);
		font-size: 0.73rem;
		color: var(--mp-text-muted);
		cursor: pointer;
		transition: background 0.14s ease, color 0.14s ease;
	}
	.engine-btn:hover {
		color: var(--mp-text);
	}
	.engine-btn.active {
		background: var(--mp-bg-subtle);
		color: var(--mp-green);
		font-weight: 700;
	}

	.status {
		display: inline-flex;
		align-items: center;
		gap: 0.35rem;
		color: var(--mp-text-muted);
		background: var(--mp-bg-elevated);
		border: 1px solid var(--mp-border);
		padding: 0.2rem 0.55rem;
		border-radius: var(--r-sm);
		font-family: var(--ui-font);
		font-size: 0.74rem;
		cursor: pointer;
	}
	.status:hover {
		border-color: var(--mp-border-strong);
	}
	.status.online {
		color: var(--mp-text);
		border-color: var(--mp-green);
	}
	.status.offline {
		color: var(--mp-text-muted);
		border-color: var(--mp-border-strong);
	}
	.pc-refresh {
		font-size: 0.72rem;
		color: var(--mp-text-faint);
		display: inline-block;
	}
	.pc-refresh.spin {
		animation: spin 0.7s linear infinite;
	}
	@keyframes spin {
		to {
			transform: rotate(360deg);
		}
	}
	.dot {
		width: 7px;
		height: 7px;
		border-radius: 50%;
		background: var(--mp-red);
		flex-shrink: 0;
	}
	.status.online .dot,
	.pc-banner.online .dot {
		background: var(--mp-green);
	}

	.pc-banner {
		display: flex;
		align-items: center;
		justify-content: space-between;
		flex-wrap: wrap;
		gap: 0.45rem;
		padding: 0.4rem 0.65rem;
		background: var(--mp-bg-elevated);
		border: 1px solid var(--mp-border);
		border-radius: var(--r-sm);
		font-size: 0.74rem;
	}
	.pc-banner.warn {
		border-color: var(--mp-orange);
	}
	.pc-banner-left,
	.pc-banner-right {
		display: flex;
		align-items: center;
		gap: 0.4rem;
		flex-wrap: wrap;
	}
	.warn-text {
		color: var(--mp-orange);
		font-weight: 600;
	}

	.progress-wrap {
		display: flex;
		align-items: center;
		gap: 0.65rem;
		padding: 0.35rem 0.65rem;
		background: var(--mp-bg-elevated);
		border: 1px solid var(--mp-border-strong);
		border-radius: var(--r-sm);
	}
	.progress-track {
		flex: 1;
		height: 7px;
		background: var(--mp-bg);
		border-radius: var(--r-sm);
		overflow: hidden;
	}
	.progress-fill {
		height: 100%;
		background: var(--mp-green);
		transition: width 0.15s ease;
	}
	.progress-text {
		font-size: 0.72rem;
		color: var(--mp-text-muted);
		white-space: nowrap;
	}

	.mode-bar {
		display: flex;
		justify-content: space-between;
		align-items: center;
		flex-wrap: wrap;
		gap: 0.5rem;
	}

	.tabs {
		display: flex;
		gap: 0.35rem;
	}
	.tabs button {
		background: var(--mp-bg-elevated);
		color: var(--mp-text-muted);
		border: 1px solid var(--mp-border);
		border-radius: var(--r-sm);
		padding: 0.35rem 0.85rem;
		font-family: var(--ui-font);
		font-size: 0.8rem;
		cursor: pointer;
		transition: background 0.14s ease, color 0.14s ease, border-color 0.14s ease;
	}
	.tabs button:hover {
		color: var(--mp-text);
		border-color: var(--mp-border-strong);
	}
	.tabs button.active {
		background: var(--mp-bg-subtle);
		color: var(--mp-green);
		border-color: var(--mp-green);
		font-weight: 600;
	}

	.quick-actions {
		display: flex;
		gap: 0.45rem;
	}

	.main-grid {
		display: grid;
		grid-template-columns: 1fr 1.15fr;
		gap: 0.75rem;
	}
	@media (max-width: 820px) {
		.main-grid {
			grid-template-columns: 1fr;
		}
	}

	.panel {
		background: var(--mp-bg-elevated);
		border: 1px solid var(--mp-border);
		border-radius: var(--r-sm);
		padding: 0.75rem;
		display: flex;
		flex-direction: column;
		gap: 0.6rem;
	}

	.panel-head {
		display: flex;
		flex-wrap: wrap;
		gap: 0.4rem;
		justify-content: space-between;
		align-items: center;
		font-weight: 600;
		color: var(--mp-text-muted);
		font-size: 0.75rem;
		text-transform: uppercase;
		letter-spacing: 0.04em;
	}

	.dropzone {
		border: 1px dashed var(--mp-border-strong);
		background: var(--mp-bg);
		border-radius: var(--r-sm);
		padding: 1.6rem 0.75rem;
		text-align: center;
		color: var(--mp-text-muted);
		cursor: pointer;
		transition: border-color 0.14s ease, color 0.14s ease, background 0.14s ease;
	}
	.dropzone.compact {
		padding: 0.55rem;
		font-size: 0.76rem;
	}
	.dropzone:hover,
	.dropzone.drag {
		border-color: var(--mp-green);
		color: var(--mp-green);
		background: var(--mp-bg-subtle);
	}

	/* Sizes itself to the content: no fixed box, just a cap so tall images still fit on screen. */
	.stage {
		background: var(--mp-bg);
		border: 1px solid var(--mp-border);
		border-radius: var(--r-sm);
		padding: 0.5rem;
		display: flex;
		flex-direction: column;
		align-items: center;
		justify-content: center;
		min-height: 6rem;
		overflow: hidden;
		gap: 0.45rem;
	}
	.stage-img,
	.stage-video {
		display: block;
		max-width: 100%;
		max-height: min(75vh, 900px);
		height: auto;
		object-fit: contain;
		transition:
			transform 0.15s ease,
			opacity 0.15s ease;
	}
	.stage-img.dim {
		opacity: 0.6;
	}
	/* Grey/white checkerboard behind the export area only, so transparency is visible. */
	.checker {
		background-color: #fff;
		background-image:
			linear-gradient(45deg, #d4d4d4 25%, transparent 25%),
			linear-gradient(-45deg, #d4d4d4 25%, transparent 25%),
			linear-gradient(45deg, transparent 75%, #d4d4d4 75%),
			linear-gradient(-45deg, transparent 75%, #d4d4d4 75%);
		background-size: 16px 16px;
		background-position:
			0 0,
			0 8px,
			8px -8px,
			-8px 0;
		box-shadow: 0 0 0 1px var(--mp-border-strong);
	}
	.audio-stage {
		width: 100%;
		display: flex;
		flex-direction: column;
		gap: 0.45rem;
	}
	.waveform {
		width: 100%;
		height: 72px;
		border-radius: 6px;
		border: 1px solid var(--mp-border);
	}
	.stage-audio {
		width: 100%;
		height: 34px;
	}
	.stage-bar {
		width: 100%;
		display: flex;
		align-items: center;
		justify-content: flex-end;
		gap: 0.4rem;
		flex-wrap: wrap;
	}
	.stage-bar .muted {
		margin-right: auto;
	}

	.batch-strip {
		display: flex;
		gap: 0.35rem;
		overflow-x: auto;
		padding-bottom: 0.2rem;
	}
	.batch-pill {
		background: var(--mp-bg);
		color: var(--mp-text-muted);
		border: 1px solid var(--mp-border);
		border-radius: 6px;
		padding: 0.2rem 0.5rem;
		font-family: var(--ui-font);
		font-size: 0.73rem;
		white-space: nowrap;
		cursor: pointer;
	}
	.batch-pill.selected {
		border-color: var(--mp-green);
		color: var(--mp-green);
	}

	.ctrl-grid {
		display: grid;
		grid-template-columns: 1fr 1fr;
		gap: 0.5rem 0.65rem;
	}
	@media (max-width: 520px) {
		.ctrl-grid {
			grid-template-columns: 1fr;
		}
	}

	.field {
		display: flex;
		flex-direction: column;
		gap: 0.2rem;
		font-size: 0.74rem;
		color: var(--mp-text-muted);
	}

	select,
	input[type='text'],
	input[type='number'],
	.input,
	.api-doc {
		margin-top: 0.6rem;
		font-size: 0.8rem;
		line-height: 1.5;
		color: var(--mp-text-muted);
	}
	.api-doc summary {
		cursor: pointer;
		color: var(--mp-text);
	}
	.api-doc p {
		margin: 0.45rem 0;
	}
	.api-doc code {
		font-family: var(--mono-font);
		font-size: 0.74rem;
		word-break: break-all;
	}
	.api-doc pre {
		margin: 0.4rem 0;
		padding: 0.55rem 0.65rem;
		border-radius: var(--r-sm);
		background: var(--mp-bg);
		border: 1px solid var(--mp-border);
		white-space: pre-wrap;
		word-break: break-all;
	}
	.transcript-box {
		background: var(--mp-bg);
		color: var(--mp-text);
		border: 1px solid var(--mp-border);
		border-radius: var(--r-sm);
		padding: 0.3rem 0.5rem;
		font-family: var(--mono-font);
		font-size: 0.78rem;
		width: 100%;
		box-sizing: border-box;
	}
	select:focus,
	input[type='text']:focus,
	input[type='number']:focus,
	.input:focus,
	.transcript-box:focus {
		outline: none;
		border-color: var(--mp-cyan);
	}

	input[type='range'] {
		width: 100%;
		accent-color: var(--mp-green);
	}

	.toggles-row {
		display: flex;
		flex-wrap: wrap;
		gap: 0.45rem 0.85rem;
		padding-top: 0.25rem;
		border-top: 1px solid var(--mp-border);
	}

	.chk {
		display: inline-flex;
		align-items: center;
		gap: 0.3rem;
		font-size: 0.75rem;
		color: var(--mp-text-body);
		cursor: pointer;
	}
	.chk input {
		accent-color: var(--mp-green);
	}

	.btn-group,
	.row {
		display: flex;
		gap: 0.35rem;
		align-items: center;
	}

	.btn {
		background: var(--mp-bg-subtle);
		color: var(--mp-text);
		border: 1px solid var(--mp-border-strong);
		border-radius: var(--r-sm);
		padding: 0.35rem 0.7rem;
		font-family: var(--ui-font);
		font-size: 0.78rem;
		cursor: pointer;
		transition: background 0.14s ease, border-color 0.14s ease, color 0.14s ease;
	}
	.btn:hover {
		border-color: var(--mp-text-muted);
		background: var(--mp-bg-hover);
	}
	.btn.accent {
		background: var(--mp-btn-bg);
		color: var(--mp-btn-fg);
		border-color: var(--mp-btn-bg);
		font-weight: 600;
	}
	.btn.accent:hover {
		background: var(--mp-btn-hover);
		color: var(--mp-btn-hover-fg);
		border-color: var(--mp-btn-hover);
	}
	.btn.rec {
		border-color: var(--mp-red);
		color: var(--mp-red);
	}
	.btn:disabled {
		opacity: 0.5;
		cursor: not-allowed;
	}

	.btn-xs {
		white-space: nowrap;
		background: var(--mp-bg);
		color: var(--mp-text-body);
		border: 1px solid var(--mp-border);
		border-radius: 6px;
		padding: 0.2rem 0.45rem;
		font-family: var(--ui-font);
		font-size: 0.72rem;
		cursor: pointer;
		text-decoration: none;
		transition: border-color 0.14s ease, color 0.14s ease, background 0.14s ease;
	}
	.btn-xs:hover,
	.btn-xs.on {
		border-color: var(--mp-green);
		color: var(--mp-green);
	}
	.btn-xs.accent-link {
		background: var(--mp-bg-subtle);
		border-color: var(--mp-green);
		color: var(--mp-green);
	}

	.btn-link {
		background: none;
		border: none;
		color: var(--mp-text-muted);
		font-family: var(--ui-font);
		font-size: 0.74rem;
		cursor: pointer;
		padding: 0;
	}
	.btn-link:hover {
		color: var(--mp-text);
	}

	.transcript-box {
		min-height: 110px;
		resize: vertical;
		white-space: pre-wrap;
	}

	.muted {
		color: var(--mp-text-muted);
		font-weight: 400;
		text-transform: none;
	}

	.empty {
		color: var(--mp-text-faint);
		font-size: 0.78rem;
	}

	.table {
		display: flex;
		flex-direction: column;
	}
	.trow {
		display: flex;
		align-items: center;
		gap: 0.55rem;
		padding: 0.38rem 0;
		border-top: 1px solid var(--mp-border);
		flex-wrap: wrap;
	}
	.fname {
		color: var(--mp-text);
		text-decoration: none;
		font-weight: 500;
	}
	.fname:hover {
		color: var(--mp-cyan);
	}
	.tag {
		font-size: 0.7rem;
		padding: 0.05rem 0.38rem;
		border-radius: 6px;
		background: var(--mp-bg-subtle);
		color: var(--mp-text-muted);
	}
	.path {
		color: var(--mp-green);
		font-size: 0.74rem;
	}
	.meta {
		margin-left: auto;
		color: var(--mp-text-muted);
		font-size: 0.73rem;
	}

	/* ---------------- Bloom ---------------- */
	.wrap {
		max-width: 74rem;
		margin: 0 auto 4rem;
		padding: 0 var(--gutter);
		font-size: 0.9rem;
		gap: 1rem;
	}
	.intro {
		padding: 1rem 0 0.25rem;
	}
	.intro-sub {
		margin: 0.35rem 0 0;
		max-width: 44rem;
		color: var(--body);
		font-size: 0.95rem;
		line-height: 1.5;
	}
	.engine-toggle,
	.tabs {
		padding: 0.25rem;
		gap: 0.2rem;
		border: none;
		border-radius: 999px;
		background: var(--card);
	}
	.engine-btn,
	.tabs button {
		border: none;
		border-radius: 999px;
		padding: 0.4rem 0.9rem;
		background: transparent;
		color: var(--body);
		font-size: 0.85rem;
	}
	.engine-btn.active,
	.tabs button.active {
		background: var(--grad);
		color: #fff;
		border: none;
	}
	:global([data-theme='dark']) .engine-btn.active,
	:global([data-theme='dark']) .tabs button.active {
		color: #1a1320;
	}
	.status {
		border: none;
		border-radius: 999px;
		padding: 0.4rem 0.8rem;
		background: var(--card);
	}
	.pc-banner {
		border: none;
		border-radius: 18px;
		background: var(--card);
	}
	.panel {
		border: none;
		border-radius: 24px;
		background: var(--card);
		padding: 1.1rem 1.2rem;
		gap: 0.8rem;
	}
	.panel-head {
		font-size: 0.72rem;
		letter-spacing: 0.14em;
		color: var(--soft);
	}
	.dropzone {
		border: 2px dashed color-mix(in srgb, var(--hot-2) 35%, transparent);
		background: var(--t2);
		border-radius: 18px;
		padding: 2.4rem 1rem;
		font-size: 0.95rem;
		color: var(--body);
	}
	.dropzone:hover,
	.dropzone.drag {
		border-color: var(--hot);
		color: var(--ink);
		background: var(--t1);
	}
	.btn {
		border: none;
		border-radius: 999px;
		padding: 0.55rem 1.05rem;
		background: var(--card);
		font-size: 0.85rem;
		font-weight: 600;
	}
	.btn:hover {
		background: var(--t2);
	}
	.btn.accent {
		background: var(--grad);
		color: #fff;
		border: none;
	}
	:global([data-theme='dark']) .btn.accent {
		color: #1a1320;
	}
	.btn.accent:hover {
		background: var(--grad);
		filter: brightness(1.06);
	}
	.btn.rec {
		background: var(--t1);
	}
	select,
	input[type='text'],
	input[type='number'],
	.input {
		font-family: var(--sans);
		font-size: 0.85rem;
		border-radius: 10px;
		padding: 0.45rem 0.6rem;
		background: var(--card-solid);
	}
	input[type='range'],
	.chk input {
		accent-color: var(--hot);
	}
	.progress-fill {
		background: var(--grad);
	}
</style>
