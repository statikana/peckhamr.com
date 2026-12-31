/** Subtitles: read from SRT or VTT, written as either, and as what ffmpeg draws on a video. */
import { whenIs, type Piece } from './time.ts';

export interface Cue {
	from: number;
	to: number;
	text: string;
}
/** More than a long film has. */
const MOST = 5000;

const time = (t: string) => t.replace(',', '.').split(':').reduce((n, p) => n * 60 + Number(p), 0);
/** Takes what it can use. Styles, notes and places on the screen are left out. */
export function readCues(text: string): Cue[] {
	const cues: Cue[] = [];
	for (const block of text.replace(/\r\n?/g, '\n').split(/\n[ \t]*\n/)) {
		const lines = block.split('\n');
		const at = lines.findIndex((l) => l.includes('-->'));
		const [, from, to] = /((?:\d+:)?\d+:\d+[.,]\d+)\s*-->\s*((?:\d+:)?\d+:\d+[.,]\d+)/.exec(lines[at] ?? '') ?? [];
		const said = lines.slice(at + 1).join('\n').replace(/<[^>]*>|\{\\[^}]*\}/g, '').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').trim();
		if (from && said && time(to) > time(from)) cues.push({ from: time(from), to: time(to), text: said });
		if (cues.length >= MOST) break;
	}
	return cues.sort((a, b) => a.from - b.from);
}

function stamp(s: number, dot: string): string {
	const ms = Math.round(Math.max(0, s) * 1000);
	const two = (n: number) => String(Math.floor(n)).padStart(2, '0');
	return `${two(ms / 3600_000)}:${two((ms / 60_000) % 60)}:${two((ms / 1000) % 60)}${dot}${String(ms % 1000).padStart(3, '0')}`;
}
export const toSrt = (cues: Cue[]) => cues.map((c, i) => `${i + 1}\n${stamp(c.from, ',')} --> ${stamp(c.to, ',')}\n${c.text}\n`).join('\n');
export const toVtt = (cues: Cue[]) => `WEBVTT\n\n${cues.map((c) => `${stamp(c.from, '.')} --> ${stamp(c.to, '.')}\n${c.text}\n`).join('\n')}`;

/** Words heard in the file itself, at the times they have after its cuts and speeds. */
export const moved = (cues: Cue[], pieces: Piece[]): Cue[] => cues.flatMap((c) => whenIs(pieces, c.from, c.to).map(([from, to]) => ({ from, to, text: c.text }))).sort((a, b) => a.from - b.from);

export const FONT = 'Inter';
/** How tall the letters are, as a part of the picture's shorter side. */
export const SIZES = { small: 0.045, medium: 0.06, large: 0.08 };
export type Size = keyof typeof SIZES;
/** For ffmpeg's `ass`: white with a dark edge. */
export function toAss(cues: Cue[], w: number, h: number, size: Size, top: boolean): string {
	const high = Math.min(w, h) * SIZES[size];
	const at = (s: number) => stamp(s, '.').slice(1, -1);
	// Its own signs for "do something" have no way to be written, so they're swapped for ones that look the same.
	const plain = (t: string) => t.replace(/\\/g, '⧵').replace(/\{/g, '(').replace(/\}/g, ')').replace(/\n/g, '\\N');
	return `[Script Info]
ScriptType: v4.00+
PlayResX: ${w}
PlayResY: ${h}
ScaledBorderAndShadow: yes

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, OutlineColour, Bold, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
Style: s,${FONT},${(high * 1.21).toFixed(1)},&H00FFFFFF,&H00000000,0,1,${(high * 0.09).toFixed(1)},0,${top ? 8 : 2},${Math.round(w * 0.06)},${Math.round(w * 0.06)},${Math.round(h * 0.05)},1

[Events]
Format: Layer, Start, End, Style, Text
${cues.map((c) => `Dialogue: 0,${at(c.from)},${at(c.to)},s,${plain(c.text)}`).join('\n')}
`;
}
