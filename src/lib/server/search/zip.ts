/**
 * Reading the files inside a zip (enough for .pptx and .docx: their slides and text are XML in a
 * zip). Stored and deflated entries; no encryption, no zip64. Throws on anything it can't read.
 */
import { inflateRawSync } from 'node:zlib';

/** Entry name -> its bytes, read when asked. */
export function readZip(buf: Uint8Array): Map<string, () => Buffer> {
	const b = Buffer.from(buf.buffer, buf.byteOffset, buf.byteLength);
	// The end of central directory record: within the last 64 KiB + 22 bytes.
	let end = -1;
	for (let i = b.length - 22; i >= Math.max(0, b.length - 65_557); i--) {
		if (b.readUInt32LE(i) === 0x06054b50) {
			end = i;
			break;
		}
	}
	if (end < 0) throw new Error('not a zip file');
	const count = b.readUInt16LE(end + 10);
	let at = b.readUInt32LE(end + 16);
	const out = new Map<string, () => Buffer>();
	for (let n = 0; n < count; n++) {
		if (b.readUInt32LE(at) !== 0x02014b50) throw new Error('broken zip directory');
		const method = b.readUInt16LE(at + 10);
		const size = b.readUInt32LE(at + 20);
		const nameLen = b.readUInt16LE(at + 28);
		const extraLen = b.readUInt16LE(at + 30);
		const commentLen = b.readUInt16LE(at + 32);
		const local = b.readUInt32LE(at + 42);
		const name = b.toString('utf8', at + 46, at + 46 + nameLen);
		at += 46 + nameLen + extraLen + commentLen;
		out.set(name, () => {
			if (b.readUInt32LE(local) !== 0x04034b50) throw new Error(`broken zip entry ${name}`);
			const start = local + 30 + b.readUInt16LE(local + 26) + b.readUInt16LE(local + 28);
			const raw = b.subarray(start, start + size);
			if (method === 0) return Buffer.from(raw);
			if (method === 8) return inflateRawSync(raw, { maxOutputLength: 64 * 1024 * 1024 });
			throw new Error(`zip entry ${name} uses method ${method}`);
		});
	}
	return out;
}
