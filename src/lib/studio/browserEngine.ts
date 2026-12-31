/** Reading and listening in the browser itself: Tesseract for words in pictures, Whisper for what's said. */
import { loadTesseract, loadTransformers } from './engines.ts';
import type { Cue } from './stack/media/cues.ts';

export type ProgressCallback = (pct: number, label: string) => void;

export async function runBrowserPhotoOcr(
	source: HTMLCanvasElement | Blob | string,
	onProgress?: ProgressCallback
): Promise<string> {
	onProgress?.(10, 'loading the reader (4 MB, once)...');
	const start = await loadTesseract();
	const worker = await start((m) => {
		if (typeof m.progress === 'number') onProgress?.(Math.round(m.progress * 100), `browser ocr: ${m.status || 'recognizing'}...`);
	});
	const res = await worker.recognize(source).finally(() => void worker.terminate());
	return String(res?.data?.text || '').trim();
}

let whisper: any = null;
async function loadWhisper(say?: ProgressCallback) {
	const transformers: any = await loadTransformers();
	// `navigator.gpu` exists on browsers that then hand back no adapter (Linux Chrome without the
	// flag, headless); picking WebGPU there poisons the session, so it has to be a real one.
	const { gpu } = navigator as unknown as { gpu?: { requestAdapter(): Promise<unknown> } };
	const start = (device: 'webgpu' | 'wasm') =>
		transformers.pipeline('automatic-speech-recognition', 'onnx-community/whisper-tiny.en', {
			dtype: 'q8',
			device,
			progress_callback: (ev: { progress?: number }) => typeof ev.progress === 'number' && say?.(ev.progress, 'getting the listener (40 MB, once)')
		});
	if (await gpu?.requestAdapter().catch(() => null)) return start('webgpu').catch(() => start('wasm'));
	return start('wasm');
}

/** What's said, with when. It wants one channel at 16,000 samples a second. */
export async function hear(sound: Float32Array, say?: ProgressCallback): Promise<{ text: string; cues: Cue[] }> {
	whisper ??= await loadWhisper(say);
	say?.(0, 'listening');
	const heard: { text?: string; chunks?: Array<{ timestamp?: [number, number | null]; text?: string }> } = await whisper(sound, { chunk_length_s: 30, stride_length_s: 5, return_timestamps: true });
	const cues = (heard.chunks ?? []).filter((c) => c.text?.trim()).map((c, i) => {
		const from = Number(c.timestamp?.[0] ?? i * 3);
		return { from, to: Math.max(from + 0.2, Number(c.timestamp?.[1] ?? from + 3)), text: c.text!.trim() };
	});
	return { text: String(heard.text || cues.map((c) => c.text).join(' ')).trim(), cues };
}
