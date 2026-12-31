/**
 * The big libraries behind Studio's browser versions. They come with the site (npm, served from
 * here), never from a CDN, and each is loaded the first time it's needed. Only the Whisper model
 * itself comes from elsewhere (Hugging Face): it's data, not a program.
 */
const only = <T>(load: () => Promise<T>): (() => Promise<T>) => (import.meta.env?.SSR ? () => Promise.reject(new Error('Only in a browser')) : load);

export const loadPdfJs = only(async () => {
	const [lib, worker] = await Promise.all([import('pdfjs-dist'), import('pdfjs-dist/build/pdf.worker.min.mjs?url')]);
	lib.GlobalWorkerOptions.workerSrc = worker.default;
	return lib;
});

/** 31 MB, once. It's compiled here and handed to a new worker for each run (stack/media/ffmpeg.ts). */
export const loadFfmpeg = only(async () => {
	const { default: wasm } = await import('@ffmpeg/core/wasm?url');
	const res = await fetch(wasm);
	if (!res.ok) throw new Error('The converter couldn’t be had. Is there a connection?');
	return WebAssembly.compileStreaming(res);
});

/** Reads English in pictures. It looks for the language in a folder by a fixed name: static/ocr. */
export const loadTesseract = only(async () => {
	const [lib, worker, core] = await Promise.all([
		import('tesseract.js'),
		import('tesseract.js/dist/worker.min.js?url'),
		import('tesseract.js-core/tesseract-core-simd-lstm.wasm.js?url')
	]);
	const at = (path: string) => new URL(path, location.href).href;
	return (onProgress: (m: { status?: string; progress?: number }) => void) =>
		(lib.default ?? lib).createWorker('eng', 1, { langPath: at('/ocr'), workerPath: at(worker.default), corePath: at(core.default), workerBlobURL: false, logger: onProgress });
});

export const loadTransformers = only(async () => {
	const [lib, mjs, wasm] = await Promise.all([
		import('@huggingface/transformers'),
		import('../../../node_modules/@huggingface/transformers/dist/ort-wasm-simd-threaded.jsep.mjs?url'),
		import('../../../node_modules/@huggingface/transformers/dist/ort-wasm-simd-threaded.jsep.wasm?url')
	]);
	const at = (path: string) => new URL(path, location.href).href;
	lib.env.allowLocalModels = false;
	(lib.env.backends.onnx as { wasm?: { wasmPaths?: unknown; proxy?: boolean } }).wasm!.wasmPaths = { mjs: at(mjs.default), wasm: at(wasm.default) };
	return lib;
});
