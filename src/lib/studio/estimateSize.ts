/**
 * estimateSize.ts: live output-size estimate for lossy image quality sliders.
 * Outputs up to EXACT_MAX_PIXELS are encoded for real (exact). Larger ones encode a
 * grid of full-resolution tiles and scale by area: downscaling instead would smooth away
 * the fine detail that dominates a photo's size and badly underestimate it.
 */

/** Above this many output pixels, estimate from tiles instead of a full encode. */
export const EXACT_MAX_PIXELS = 4_000_000;

/** Extra bytes the PDF wrapper adds around the JPEG stream (objects, xref, trailer). */
export const PDF_OVERHEAD_BYTES = 700;

export interface Tile {
	x: number;
	y: number;
	w: number;
	h: number;
}

export interface TilePlan {
	tiles: Tile[];
	exact: boolean;
}

/**
 * Regions of the `w`x`h` output to encode. One full-frame tile when small enough;
 * otherwise a `grid`x`grid` spread of `size`-px tiles (multiples of 16 keep JPEG blocks aligned).
 */
export function planTiles(w: number, h: number, size = 256, grid = 4, maxPixels = EXACT_MAX_PIXELS): TilePlan {
	if (w * h <= maxPixels) return { tiles: [{ x: 0, y: 0, w, h }], exact: true };
	const tw = Math.min(size, w);
	const th = Math.min(size, h);
	const cols = Math.max(1, Math.min(grid, Math.floor(w / tw)));
	const rows = Math.max(1, Math.min(grid, Math.floor(h / th)));
	const tiles: Tile[] = [];
	for (let r = 0; r < rows; r++) {
		for (let c = 0; c < cols; c++) {
			const x = Math.round(((c + 0.5) * w) / cols - tw / 2);
			const y = Math.round(((r + 0.5) * h) / rows - th / 2);
			tiles.push({ x: Math.max(0, Math.min(w - tw, x)), y: Math.max(0, Math.min(h - th, y)), w: tw, h: th });
		}
	}
	return { tiles, exact: false };
}

/** Scales the tiles' payload (minus per-file header) up to the full area, then adds one header back. */
export function extrapolateTiles(tileBytes: number[], tileArea: number, fullArea: number, headerBytes: number): number {
	const payload = tileBytes.reduce((sum, b) => sum + Math.max(0, b - headerBytes), 0);
	return Math.round((payload * fullArea) / Math.max(1, tileArea) + headerBytes);
}

export function encoderMimeFor(target: string): string | null {
	if (target === 'jpg' || target === 'jpeg' || target === 'pdf') return 'image/jpeg';
	if (target === 'webp') return 'image/webp';
	if (target === 'avif') return 'image/avif';
	return null;
}

export interface SizeEstimate {
	bytes: number;
	exact: boolean;
}

function encode(canvas: HTMLCanvasElement, mime: string, q: number): Promise<Blob | null> {
	return new Promise((r) => canvas.toBlob(r, mime, q));
}

/**
 * Size of `source` (srcW x srcH) encoded the way the converter would at output size `outW` x `outH`.
 * Opaque formats are flattened onto white first, matching the real conversion.
 */
export async function estimateEncodedSize(
	source: CanvasImageSource,
	srcW: number,
	srcH: number,
	outW: number,
	outH: number,
	target: string,
	qualityPct: number
): Promise<SizeEstimate | null> {
	const mime = encoderMimeFor(target);
	if (!mime || outW < 1 || outH < 1 || srcW < 1 || srcH < 1) return null;
	const q = Math.max(0.01, Math.min(1, qualityPct / 100));
	const sx = srcW / outW;
	const sy = srcH / outH;
	const plan = planTiles(outW, outH);
	const canvas = document.createElement('canvas');
	const ctx = canvas.getContext('2d');
	if (!ctx) return null;

	const sizes: number[] = [];
	let area = 0;
	for (const t of plan.tiles) {
		canvas.width = t.w;
		canvas.height = t.h;
		if (mime === 'image/jpeg') {
			ctx.fillStyle = '#fff';
			ctx.fillRect(0, 0, t.w, t.h);
		}
		ctx.imageSmoothingQuality = 'high';
		ctx.drawImage(source, t.x * sx, t.y * sy, t.w * sx, t.h * sy, 0, 0, t.w, t.h);
		const blob = await encode(canvas, mime, q);
		// Unsupported encoders fall back to PNG; that size would be meaningless here.
		if (!blob || blob.type !== mime) return null;
		sizes.push(blob.size);
		area += t.w * t.h;
	}

	let bytes = sizes[0];
	if (!plan.exact) {
		// Per-file header (quant/Huffman tables, RIFF) measured on a tiny blank image.
		canvas.width = 16;
		canvas.height = 16;
		ctx.fillStyle = '#fff';
		ctx.fillRect(0, 0, 16, 16);
		const header = (await encode(canvas, mime, q))?.size ?? 0;
		bytes = extrapolateTiles(sizes, area, outW * outH, header);
	}
	if (target === 'pdf') bytes += PDF_OVERHEAD_BYTES;
	return { bytes, exact: plan.exact };
}

export function formatEstimate(est: SizeEstimate, originalBytes = 0): string {
	const b = est.bytes;
	const size =
		b < 1024 ? `${b} B` : b < 1024 ** 2 ? `${(b / 1024).toFixed(0)} KB` : `${(b / 1024 ** 2).toFixed(1)} MB`;
	const prefix = est.exact ? '' : '≈ ';
	if (originalBytes > 0) {
		const pct = Math.round((b / originalBytes - 1) * 100);
		return `${prefix}${size} (${pct > 0 ? '+' : pct < 0 ? '−' : '±'}${Math.abs(pct)}%)`;
	}
	return `${prefix}${size}`;
}

export interface QualityMatch {
	quality: number;
	bytes: number;
	/** False when even the lowest quality is still larger than the target. */
	fits: boolean;
}

/**
 * Highest integer quality in [min, max] whose encoded size is at most `targetBytes`
 * (e.g. the original file's size, for "+0%"). Binary search, so ~7 calls to `sizeAt`.
 * Size grows with quality, but encoders aren't perfectly monotonic, so the answer is the
 * best one found by the search rather than a strict guarantee.
 */
export async function findQualityForSize(
	sizeAt: (quality: number) => Promise<number | null>,
	targetBytes: number,
	min = 5,
	max = 100
): Promise<QualityMatch | null> {
	const top = await sizeAt(max);
	if (top === null) return null;
	if (top <= targetBytes) return { quality: max, bytes: top, fits: true };
	const bottom = await sizeAt(min);
	if (bottom === null) return null;
	if (bottom > targetBytes) return { quality: min, bytes: bottom, fits: false };
	let lo = min; // known to fit
	let loBytes = bottom;
	let hi = max; // known too big
	while (hi - lo > 1) {
		const mid = Math.floor((lo + hi) / 2);
		const b = await sizeAt(mid);
		if (b === null) return null;
		if (b <= targetBytes) {
			lo = mid;
			loBytes = b;
		} else {
			hi = mid;
		}
	}
	return { quality: lo, bytes: loBytes, fits: true };
}
