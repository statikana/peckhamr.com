// Self-hosted Bloom fonts (OFL-1.1), served from our origin so they can be preloaded.
import serifUrl from '@fontsource/instrument-serif/files/instrument-serif-latin-400-normal.woff2?url';
import serifItalicUrl from '@fontsource/instrument-serif/files/instrument-serif-latin-400-italic.woff2?url';
import monoUrl from '@fontsource-variable/jetbrains-mono/files/jetbrains-mono-latin-wght-normal.woff2?url';
import monoItalicUrl from '@fontsource-variable/jetbrains-mono/files/jetbrains-mono-latin-wght-italic.woff2?url';
import sansUrl from '@fontsource-variable/inter-tight/files/inter-tight-latin-wght-normal.woff2?url';

/** The mono font only comes when a page has code on it. */
export const PRELOAD_FONTS = [serifUrl, serifItalicUrl, sansUrl];

// font-display: optional + preload: the files arrive in parallel with the page and
// are almost always ready for first paint; if one is late, that page view keeps
// the fallback instead of swapping mid-read (no layout shift).
const LATIN =
	'U+0000-00FF,U+0131,U+0152-0153,U+02BB-02BC,U+02C6,U+02DA,U+02DC,U+0304,U+0308,U+0329,U+2000-206F,U+20AC,U+2122,U+2191,U+2193,U+2212,U+2215,U+FEFF,U+FFFD';

export const FONT_FACES_HTML = `<style>
@font-face{font-family:'Instrument Serif';font-style:normal;font-weight:400;font-display:optional;src:url(${serifUrl}) format('woff2');unicode-range:${LATIN}}
@font-face{font-family:'Instrument Serif';font-style:italic;font-weight:400;font-display:optional;src:url(${serifItalicUrl}) format('woff2');unicode-range:${LATIN}}
@font-face{font-family:'Inter Tight';font-style:normal;font-weight:100 900;font-display:optional;src:url(${sansUrl}) format('woff2-variations');unicode-range:${LATIN}}
@font-face{font-family:'JetBrains Mono';font-style:normal;font-weight:100 800;font-display:swap;src:url(${monoUrl}) format('woff2-variations');unicode-range:${LATIN}}
@font-face{font-family:'JetBrains Mono';font-style:italic;font-weight:100 800;font-display:swap;src:url(${monoItalicUrl}) format('woff2-variations');unicode-range:${LATIN}}
</style>`;
