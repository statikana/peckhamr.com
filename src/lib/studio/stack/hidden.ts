/**
 * What a picture file says about itself besides the picture: where it was taken, when, and with what. It's
 * taken out without touching the picture, so nothing gets worse. How to turn it upright and its colors stay.
 */
const text = (b: Uint8Array, from: number, to: number) => String.fromCharCode(...b.subarray(from, to));
const starts = (b: Uint8Array, at: number, with_: string) => text(b, at, at + with_.length) === with_;
const big = (b: Uint8Array, at: number) => new DataView(b.buffer, b.byteOffset).getUint32(at);
function joined(parts: Uint8Array[]): Uint8Array<ArrayBuffer> {
	const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
	let at = 0;
	for (const p of parts) (out.set(p, at), (at += p.length));
	return out;
}

/** The camera's notes: which there are, and how to turn the picture. Broken ones count as none. */
function notes(b: Uint8Array): { has: string[]; turn: number } {
	const found = { has: [] as string[], turn: 1 };
	try {
		const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
		const little = v.getUint16(0) === 0x4949;
		if (v.getUint16(2, little) !== 42) return found;
		const tags = (at: number) => {
			const all = new Map<number, number>();
			for (let i = 0, n = v.getUint16(at, little); i < n; i++) all.set(v.getUint16(at + 2 + i * 12, little), at + 2 + i * 12 + 8);
			return all;
		};
		const main = tags(v.getUint32(4, little));
		const inner = (tag: number) => (main.has(tag) ? tags(v.getUint32(main.get(tag)!, little)) : new Map<number, number>());
		if (main.has(0x112)) found.turn = v.getUint16(main.get(0x112)!, little);
		if (inner(0x8825).has(2)) found.has.push('the place');
		if (main.has(0x110) || main.has(0x10f)) found.has.push('the camera');
		if (main.has(0x132) || inner(0x8769).has(0x9003)) found.has.push('the time');
	} catch {
		// Cut off, or not what it says it is.
	}
	return found;
}

/** The pieces of a file, and what each is. Null when it isn't one of the three that can be taken apart. */
interface Piece {
	bytes: Uint8Array;
	/** Not needed to show the picture. */
	about: boolean;
	/** The camera's notes in it. */
	exif?: Uint8Array;
}
function pieces(b: Uint8Array): { kind: 'jpg' | 'png' | 'webp'; all: Piece[] } | null {
	const all: Piece[] = [];
	if (b[0] === 0xff && b[1] === 0xd8) {
		let at = 2;
		while (at + 4 <= b.length && b[at] === 0xff) {
			const mark = b[at + 1];
			if (mark === 0xd9) break;
			let end = at + 2 + ((b[at + 2] << 8) | b[at + 3]);
			// After "start of scan" comes the picture, up to the next mark that isn't part of it.
			if (mark === 0xda) while (end < b.length && !(b[end] === 0xff && b[end + 1] !== 0 && !(b[end + 1] >= 0xd0 && b[end + 1] <= 0xd7))) end++;
			const exif = mark === 0xe1 && starts(b, at + 4, 'Exif\0\0');
			// Kept: how it was made (JFIF), its colors (ICC), and Adobe's, which says how to read them.
			const needed = mark < 0xe0 || (mark > 0xef && mark !== 0xfe) || mark === 0xe0 || mark === 0xee || (mark === 0xe2 && starts(b, at + 4, 'ICC_PROFILE'));
			all.push({ bytes: b.subarray(at, end), about: !needed, ...(exif ? { exif: b.subarray(at + 10, end) } : {}) });
			at = end;
		}
		// What follows the end isn't the picture: phones put a short video or a second one there.
		if (at + 2 < b.length) all.push({ bytes: b.subarray(at + 2), about: true });
		return { kind: 'jpg', all };
	}
	if (b[0] === 0x89 && starts(b, 1, 'PNG')) {
		for (let at = 8; at + 12 <= b.length; ) {
			const [name, end] = [text(b, at + 4, at + 8), at + 12 + big(b, at)];
			all.push({ bytes: b.subarray(at, end), about: /^(tEXt|zTXt|iTXt|eXIf|tIME)$/.test(name), ...(name === 'eXIf' ? { exif: b.subarray(at + 8, end - 4) } : {}) });
			at = end;
			if (name === 'IEND') break;
		}
		return { kind: 'png', all };
	}
	if (starts(b, 0, 'RIFF') && starts(b, 8, 'WEBP')) {
		const v = new DataView(b.buffer, b.byteOffset);
		for (let at = 12; at + 8 <= b.length; ) {
			const [name, size] = [text(b, at, at + 4), v.getUint32(at + 4, true)];
			const end = at + 8 + size + (size & 1);
			all.push({ bytes: b.subarray(at, end), about: name === 'EXIF' || name === 'XMP ', ...(name === 'EXIF' ? { exif: b.subarray(at + (starts(b, at + 8, 'Exif') ? 14 : 8), end) } : {}) });
			at = end;
		}
		return { kind: 'webp', all };
	}
	return null;
}

/** What's in there, in words: "the place", "the camera", "the time". The start of a file is enough. */
export const hiddenIn = (b: Uint8Array): string[] => [...new Set((pieces(b)?.all ?? []).flatMap((p) => (p.exif ? notes(p.exif).has : [])))];

/** The same picture without it, or null for a file this can't take apart. */
export function withoutHidden(b: Uint8Array): Uint8Array<ArrayBuffer> | null {
	const file = pieces(b);
	if (!file) return null;
	const keep = file.all.filter((p) => !p.about).map((p) => p.bytes);
	if (file.kind === 'png') return joined([b.subarray(0, 8), ...keep]);
	if (file.kind === 'jpg') {
		const turn = file.all.reduce((n, p) => (p.exif ? notes(p.exif).turn : n), 1);
		// Without this the picture would lie on its side.
		const upright = turn > 1 && turn < 9 ? [new Uint8Array([0xff, 0xe1, 0, 34, 69, 120, 105, 102, 0, 0, 77, 77, 0, 42, 0, 0, 0, 8, 0, 1, 1, 18, 0, 3, 0, 0, 0, 1, 0, turn, 0, 0, 0, 0, 0, 0])] : [];
		return joined([b.subarray(0, 2), ...upright, ...keep, new Uint8Array([0xff, 0xd9])]);
	}
	const out = joined([b.subarray(0, 12), ...keep]);
	new DataView(out.buffer).setUint32(4, out.length - 8, true);
	// The first piece says which others there are.
	if (starts(out, 12, 'VP8X')) out[20] &= ~0x0c;
	return out;
}
