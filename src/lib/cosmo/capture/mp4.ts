/**
 * A recording as a plain MP4. Browsers record in fragments: a header that knows nothing yet, then
 * pieces of a second or so, each with its own list of what's in it. That's why a crash loses only
 * seconds, but players show such a file without an end and can't jump around in it. Here the lists
 * go into one header at the start, and the sound behind it, untouched.
 *
 * The same pieces always give the same file, so sending it can stop and go on another day.
 */
type Bytes = Uint8Array<ArrayBuffer>;
export interface Flat {
	head: Bytes;
	/** The sound, as parts of what came in: nothing is copied. */
	media: Bytes[];
	seconds: number;
}

interface Box {
	type: string;
	at: number;
	from: number;
	to: number;
}

/** The boxes between two places. Stops at one that isn't whole: the last piece before a crash. */
function boxes(d: DataView, from: number, to: number): Box[] {
	const out: Box[] = [];
	while (to - from >= 8) {
		let size = d.getUint32(from);
		let head = 8;
		if (size === 1 && to - from >= 16) [size, head] = [Number(d.getBigUint64(from + 8)), 16];
		if (size < head || from + size > to) break;
		const type = String.fromCharCode(d.getUint8(from + 4), d.getUint8(from + 5), d.getUint8(from + 6), d.getUint8(from + 7));
		out.push({ type, at: from, from: from + head, to: from + size });
		from += size;
	}
	return out;
}
/** Down a path of boxes, the first of each. */
function find(d: DataView, all: Box[], path: string): Box | undefined {
	const [first, ...rest] = path.split('/');
	const box = all.find((b) => b.type === first);
	return box && rest.length ? find(d, boxes(d, box.from, box.to), rest.join('/')) : box;
}

/** Null: not a recording in fragments with one track of sound. It goes to Cosmo as it is, then. */
export function flatten(bytes: Bytes): Flat | null {
	const d = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
	const top = boxes(d, 0, bytes.length);
	const moov = top.find((b) => b.type === 'moov');
	if (!moov) return null;
	const parts = boxes(d, moov.from, moov.to);
	const mdia = find(d, parts, 'trak/mdia');
	const trex = find(d, parts, 'mvex/trex');
	if (!mdia || !trex || parts.filter((b) => b.type === 'trak').length !== 1) return null;
	const inMdia = boxes(d, mdia.from, mdia.to);
	const mdhd = find(d, inMdia, 'mdhd');
	const stsd = find(d, inMdia, 'minf/stbl/stsd');
	const hdlr = find(d, inMdia, 'hdlr');
	if (!mdhd || !stsd || !hdlr || d.getUint32(hdlr.from + 8) !== 0x736f756e /* soun */) return null;
	const timescale = d.getUint32(mdhd.from + (d.getUint8(mdhd.from) === 1 ? 20 : 12));
	if (!timescale) return null;

	const sizes: number[] = [];
	const times: number[] = [];
	const chunks: Array<{ media: Bytes; samples: number }> = [];
	for (const moof of top) {
		if (moof.type !== 'moof') continue;
		for (const traf of boxes(d, moof.from, moof.to)) {
			if (traf.type !== 'traf') continue;
			const inTraf = boxes(d, traf.from, traf.to);
			const tfhd = inTraf.find((b) => b.type === 'tfhd');
			if (!tfhd) continue;
			// What holds for every sample here that doesn't say otherwise, first for all of the recording.
			let [time, size] = [d.getUint32(trex.from + 12), d.getUint32(trex.from + 16)];
			const flags = d.getUint32(tfhd.from) & 0xffffff;
			let p = tfhd.from + 8;
			let base = moof.at;
			if (flags & 0x1) [base, p] = [Number(d.getBigUint64(p)), p + 8];
			if (flags & 0x2) p += 4;
			if (flags & 0x8) [time, p] = [d.getUint32(p), p + 4];
			if (flags & 0x10) size = d.getUint32(p);
			let next = base;
			for (const trun of inTraf) {
				if (trun.type !== 'trun') continue;
				const has = d.getUint32(trun.from) & 0xffffff;
				const count = d.getUint32(trun.from + 4);
				let q = trun.from + 8;
				if (has & 0x1) [next, q] = [base + d.getInt32(q), q + 4];
				if (has & 0x4) q += 4;
				const from = next;
				let samples = 0;
				for (let i = 0; i < count; i++) {
					let [t, s] = [time, size];
					if (has & 0x100) [t, q] = [d.getUint32(q), q + 4];
					if (has & 0x200) [s, q] = [d.getUint32(q), q + 4];
					if (has & 0x400) q += 4;
					if (has & 0x800) q += 4;
					if (!s || next + s > bytes.length) break; // the rest of it never got here
					times.push(t);
					sizes.push(s);
					next += s;
					samples++;
				}
				if (samples) chunks.push({ media: bytes.subarray(from, next), samples });
			}
		}
	}
	const length = times.reduce((a, b) => a + b, 0);
	const media = chunks.map((c) => c.media);
	const size = media.reduce((a, m) => a + m.length, 0);
	if (!length || length >= 2 ** 32 || size >= 2 ** 31) return null;

	const table = { stsd: bytes.subarray(stsd.at, stsd.to), sizes, times, chunks, timescale, length };
	const kind = box('ftyp', text('M4A '), u32(512), text('M4A mp42isomiso2'));
	// The header says where the sound is, which depends on how long the header is.
	const before = kind.length + header(table, 0).length + 8;
	return { head: join(kind, header(table, before), u32(size + 8), text('mdat')), media, seconds: length / timescale };
}

const join = (...parts: Bytes[]): Bytes => {
	const out = new Uint8Array(parts.reduce((a, p) => a + p.length, 0));
	let at = 0;
	for (const p of parts) (out.set(p, at), (at += p.length));
	return out;
};
const text = (s: string): Bytes => Uint8Array.from(s, (c) => c.charCodeAt(0));
/** A list of hours of samples is too long to be passed as arguments. */
function list(n: number[]): Bytes {
	const d = new DataView(new ArrayBuffer(n.length * 4));
	n.forEach((v, i) => d.setUint32(i * 4, v));
	return new Uint8Array(d.buffer);
}
const u32 = (...n: number[]) => list(n);
const box = (type: string, ...parts: Bytes[]) => {
	const inside = join(...parts);
	return join(u32(inside.length + 8), text(type), inside);
};
const MATRIX = [0x10000, 0, 0, 0, 0x10000, 0, 0, 0, 0x40000000];

function header(t: { stsd: Bytes; sizes: number[]; times: number[]; chunks: Array<{ media: Bytes; samples: number }>; timescale: number; length: number }, start: number): Bytes {
	const ms = Math.round((t.length / t.timescale) * 1000);
	// Runs of the same length, chunks with the same number of samples: one line each.
	const stts: number[] = [];
	for (const time of t.times) {
		if (stts.at(-1) === time) stts[stts.length - 2]++;
		else stts.push(1, time);
	}
	const stsc: number[] = [];
	const stco: number[] = [];
	t.chunks.forEach((c, i) => {
		if (stsc.at(-2) !== c.samples) stsc.push(i + 1, c.samples, 1);
		stco.push(start);
		start += c.media.length;
	});
	return box(
		'moov',
		box('mvhd', u32(0, 0, 0, 1000, ms, 0x10000, 0x1000000, 0, 0, ...MATRIX, 0, 0, 0, 0, 0, 0, 2)),
		box(
			'trak',
			box('tkhd', u32(7, 0, 0, 1, 0, ms, 0, 0, 0, 0x1000000, ...MATRIX, 0, 0)),
			box(
				'mdia',
				box('mdhd', u32(0, 0, 0, t.timescale, t.length, 0x55c40000 /* no language */)),
				box('hdlr', u32(0, 0), text('soun'), u32(0, 0, 0), text('Sound\0')),
				box(
					'minf',
					box('smhd', u32(0, 0)),
					box('dinf', box('dref', u32(0, 1), box('url ', u32(1)))),
					box('stbl', t.stsd, box('stts', u32(0, stts.length / 2), list(stts)), box('stsc', u32(0, stsc.length / 3), list(stsc)), box('stsz', u32(0, 0, t.sizes.length), list(t.sizes)), box('stco', u32(0, stco.length), list(stco)))
				)
			)
		)
	);
}
