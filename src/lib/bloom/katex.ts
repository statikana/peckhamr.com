/** Math, typeset by KaTeX. Loaded the first time a page has some. */
type Lib = typeof import('katex');
export type Katex = Pick<Lib, 'render' | 'renderToString'>;

let loading: Promise<Katex> | null = null;
export const loadKatex = (): Promise<Katex> =>
	(loading ??= Promise.all([import('katex'), import('katex/dist/katex.min.css')]).then(
		([k]) => k.default as Katex,
		(err) => {
			loading = null; // the connection dropped: another time
			throw err;
		}
	));
