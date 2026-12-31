/** Several files as one ZIP. They're only put together: pictures are as small as they get already. */
const TABLE = Uint32Array.from({ length: 256 }, (_, i) => {
	let c = i;
	for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
	return c;
});
function check(b: Uint8Array): number {
	let c = 0xffffffff;
	for (let i = 0; i < b.length; i++) c = TABLE[(c ^ b[i]) & 255] ^ (c >>> 8);
	return (c ^ 0xffffffff) >>> 0;
}

/** Two files of the same name can't lie next to each other: "photo 2.jpg". */
export function apart(names: string[]): string[] {
	const seen = new Set<string>();
	return names.map((name) => {
		const [, stem, end] = /^(.*?)(\.[^.]*)?$/s.exec(name)!;
		let it = name;
		for (let n = 2; seen.has(it.toLowerCase()); n++) it = `${stem} ${n}${end ?? ''}`;
		seen.add(it.toLowerCase());
		return it;
	});
}

export async function zip(files: Array<{ name: string; blob: Blob }>): Promise<Blob> {
	if (files.length > 65_535 || files.reduce((n, f) => n + f.blob.size, 0) > 4e9) throw new Error('That’s more than fits in one ZIP');
	const names = apart(files.map((f) => f.name));
	const [parts, list]: [BlobPart[], Uint8Array<ArrayBuffer>[]] = [[], []];
	let at = 0;
	for (const [i, { blob }] of files.entries()) {
		const name = new TextEncoder().encode(names[i]);
		// What both places say about it: version 2.0, a name in UTF-8, nothing packed, 1 January 1980.
		const about = new DataView(new ArrayBuffer(26));
		[20, 0x800, 0, 0, 0x21].forEach((v, n) => about.setUint16(n * 2, v, true));
		about.setUint32(10, check(new Uint8Array(await blob.arrayBuffer())), true);
		about.setUint32(14, blob.size, true);
		about.setUint32(18, blob.size, true);
		about.setUint16(22, name.length, true);
		const here = new Uint8Array([0x50, 0x4b, 3, 4, ...new Uint8Array(about.buffer), ...name]);
		const entry = new Uint8Array(46 + name.length);
		entry.set([0x50, 0x4b, 1, 2, 20, 0, ...new Uint8Array(about.buffer)]);
		new DataView(entry.buffer).setUint32(42, at, true);
		entry.set(name, 46);
		parts.push(here, blob);
		list.push(entry);
		at += here.length + blob.size;
	}
	const end = new DataView(new ArrayBuffer(22));
	end.setUint32(0, 0x504b0506);
	end.setUint16(8, files.length, true);
	end.setUint16(10, files.length, true);
	end.setUint32(12, list.reduce((n, e) => n + e.length, 0), true);
	end.setUint32(16, at, true);
	return new Blob([...parts, ...list, end.buffer], { type: 'application/zip' });
}
