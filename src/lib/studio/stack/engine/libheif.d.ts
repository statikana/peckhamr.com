/** The part of libheif-js that's used here. It comes without types. */
declare module 'libheif-js/libheif-wasm/libheif-bundle.mjs' {
	interface HeifImage {
		get_width(): number;
		get_height(): number;
		/** Gives null when it can't be read. */
		display(into: { data: Uint8ClampedArray; width: number; height: number }, done: (into: unknown) => void): void;
		free?(): void;
	}
	const load: () => { HeifDecoder: new () => { decode(bytes: Uint8Array): HeifImage[] } };
	export default load;
}
