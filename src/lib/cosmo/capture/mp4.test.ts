import assert from 'node:assert/strict';
import { test } from 'node:test';
import { flatten } from './mp4.ts';

const be = (...n: number[]) => n.flatMap((v) => [v >>> 24, (v >>> 16) & 255, (v >>> 8) & 255, v & 255]);
const str = (s: string) => [...s].map((c) => c.charCodeAt(0));
const box = (type: string, ...inside: number[][]) => [...be(inside.flat().length + 8), ...str(type), ...inside.flat()];

/** What a browser writes first: how the sound is coded, and nothing about how much there is. */
const start = (handler = 'soun', traks = 1) => [
	...box('ftyp', str('iso5'), be(0)),
	...box(
		'moov',
		box('mvhd', be(...Array(25).fill(0))),
		...Array.from({ length: traks }, () => box('trak', box('mdia', box('mdhd', be(0, 0, 0, 48000, 0, 0)), box('hdlr', be(0, 0), str(handler), be(0, 0, 0)), box('minf', box('stbl', box('stsd', be(0, 1), str('the codec')), box('stts', be(0, 0))))))),
		box('mvex', box('trex', be(0, 1, 1, 1024, 0, 0)))
	)
];
/** Chromium: each sample says how long and how big it is. */
const chromium = (samples: string[], ticks: number) => {
	const make = (offset: number) => box('moof', box('mfhd', be(0, 1)), box('traf', box('tfhd', be(0x020002, 1, 1)), box('tfdt', be(0, 0)), box('trun', be(0x301, samples.length, offset), samples.flatMap((s) => be(ticks, s.length)))));
	return [...make(make(0).length + 8), ...box('mdat', str(samples.join('')))];
};
/** Safari: lengths by default, sizes in the list, and boxes for streaming in between. */
const safari = (samples: string[]) => {
	const make = (offset: number) => box('moof', box('traf', box('tfhd', be(0x020020, 1, 0)), box('trun', be(0x205, samples.length, offset, 0), samples.flatMap((s) => be(s.length)))));
	return [...box('styp', str('msdh')), ...box('sidx', be(1, 2, 3)), ...make(make(0).length + 8), ...box('mdat', str(samples.join('')))];
};

/** Reads a plain MP4 the way a player does: every sample from where the tables say it is. */
function play(file: Uint8Array) {
	const d = new DataView(file.buffer);
	const at = new Map<string, number>();
	const walk = (from: number, to: number) => {
		while (from < to) {
			const type = String.fromCharCode(...file.subarray(from + 4, from + 8));
			at.set(type, from + 8);
			if (['moov', 'trak', 'mdia', 'minf', 'stbl'].includes(type)) walk(from + 8, from + d.getUint32(from));
			from += d.getUint32(from);
		}
		assert.equal(from, to, 'boxes end where they say');
	};
	walk(0, file.length);
	const table = (type: string, first: number, count: number) => Array.from({ length: count }, (_, i) => d.getUint32(at.get(type)! + first + i * 4));
	const [, , count] = table('stsz', 0, 3);
	const sizes = table('stsz', 12, count);
	const offsets = table('stco', 8, table('stco', 4, 1)[0]);
	const runs = table('stsc', 8, table('stsc', 4, 1)[0] * 3);
	const samples: string[] = [];
	offsets.forEach((offset, chunk) => {
		let n = 0;
		for (let i = 0; i < runs.length; i += 3) if (runs[i] <= chunk + 1) n = runs[i + 1];
		for (; n; n--) {
			const size = sizes[samples.length];
			samples.push(String.fromCharCode(...file.subarray(offset, offset + size)));
			offset += size;
		}
	});
	const lengths = table('stts', 8, table('stts', 4, 1)[0] * 2);
	return { samples, lengths, seconds: table('mvhd', 16, 1)[0] / 1000, timescale: table('mdhd', 12, 1)[0], ticks: table('mdhd', 16, 1)[0], codec: String.fromCharCode(...file.subarray(at.get('stsd')! + 8, at.get('stsd')! + 17)) };
}
const whole = (bytes: number[]) => {
	const flat = flatten(Uint8Array.from(bytes));
	assert.ok(flat);
	return { ...play(Uint8Array.from([...flat.head, ...flat.media.flatMap((m) => [...m])])), said: flat.seconds };
};

test('pieces become one file with an end, every sample where the header says', () => {
	const r = whole([...start(), ...chromium(['one', 'three'], 960), ...chromium(['x', 'yy'], 960), ...chromium(['last'], 480)]);
	assert.deepEqual(r.samples, ['one', 'three', 'x', 'yy', 'last']);
	assert.deepEqual([r.lengths, r.timescale, r.ticks, r.codec], [[4, 960, 1, 480], 48000, 4320, 'the codec']);
	assert.deepEqual([r.seconds, r.said], [0.09, 0.09]);
});

test('lengths that hold for all of it, and boxes that say nothing about the sound', () => {
	const r = whole([...start(), ...safari(['ab', 'c']), ...safari(['def'])]);
	assert.deepEqual([r.samples, r.lengths, r.said], [['ab', 'c', 'def'], [3, 1024], 0.064]);
});

test('cut off anywhere, what came before is there', () => {
	const first = [...start(), ...chromium(['one', 'two'], 960)];
	const all = [...first, ...chromium(['four', 'five'], 960)];
	for (let end = first.length; end <= all.length; end++) {
		const { samples } = whole(all.slice(0, end));
		assert.deepEqual(samples.slice(0, 2), ['one', 'two'], `after ${end}`);
		assert.ok(samples.slice(2).every((s, i) => s === ['four', 'five'][i]), `half a sample after ${end}`);
	}
	assert.equal(flatten(Uint8Array.from(start())), null, 'nothing was said yet');
});

test('anything else is left alone', () => {
	const { head, media } = flatten(Uint8Array.from([...start(), ...chromium(['one'], 960)]))!;
	for (const [why, bytes] of Object.entries({
		'a plain one already': [...head, ...media[0]],
		'a video': [...start('vide'), ...chromium(['one'], 960)],
		'two tracks': [...start('soun', 2), ...chromium(['one'], 960)],
		WebM: [0x1a, 0x45, 0xdf, 0xa3, 0, 0, 0, 0, 0, 0],
		nothing: []
	}))
		assert.equal(flatten(Uint8Array.from(bytes)), null, why);
});
