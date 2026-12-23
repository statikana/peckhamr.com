/**
 * A zip file as a stream, uncompressed, so a folder of any size downloads without being built on
 * disk or in memory first. Zip64 where a file, the archive or the count needs it.
 */
import { createReadStream } from 'node:fs';
import { crc32 } from 'node:zlib';

export interface ZipItem {
	/** Path inside the zip, '/' separated. A trailing '/' makes a folder. */
	name: string;
	mtime: number;
	/** Bytes on disk, or `data` for something generated. Neither for folders. */
	file?: { path: string; size: number };
	data?: Buffer;
}

const MAX32 = 0xffffffff;

function dosTime(ms: number): number {
	const d = new Date(ms);
	const year = Math.min(2107, Math.max(1980, d.getFullYear()));
	const date = ((year - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate();
	const time = (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1);
	return date * 65536 + time;
}

function zip64Extra(...values: number[]): Buffer {
	const b = Buffer.alloc(4 + values.length * 8);
	b.writeUInt16LE(1, 0);
	b.writeUInt16LE(values.length * 8, 2);
	values.forEach((v, i) => b.writeBigUInt64LE(BigInt(v), 4 + i * 8));
	return b;
}

export async function* zipStream(items: AsyncIterable<ZipItem> | Iterable<ZipItem>): AsyncGenerator<Buffer> {
	const central: Buffer[] = [];
	let offset = 0;
	let count = 0;
	for await (const item of items) {
		const start = offset;
		const name = Buffer.from(item.name, 'utf8');
		const when = dosTime(item.mtime);
		// Sizes and CRC follow the data (bit 3); names are UTF-8 (bit 11).
		const flags = 0x0808;
		const big = (item.file?.size ?? 0) >= MAX32 - 1;
		const localExtra = big ? zip64Extra(0, 0) : Buffer.alloc(0);
		const local = Buffer.alloc(30);
		local.writeUInt32LE(0x04034b50, 0);
		local.writeUInt16LE(big ? 45 : 20, 4);
		local.writeUInt16LE(flags, 6);
		local.writeUInt32LE(when, 10);
		local.writeUInt32LE(big ? MAX32 : 0, 18);
		local.writeUInt32LE(big ? MAX32 : 0, 22);
		local.writeUInt16LE(name.length, 26);
		local.writeUInt16LE(localExtra.length, 28);
		const head = Buffer.concat([local, name, localExtra]);
		yield head;
		offset += head.length;

		let crc = 0;
		let size = 0;
		if (item.data) {
			crc = crc32(item.data);
			size = item.data.length;
			yield item.data;
		} else if (item.file && item.file.size > 0) {
			// Never past the size we planned for, even if the file is still growing.
			for await (const chunk of createReadStream(item.file.path, { end: item.file.size - 1, highWaterMark: 1 << 20 })) {
				crc = crc32(chunk as Buffer, crc);
				size += (chunk as Buffer).length;
				yield chunk as Buffer;
			}
		}
		offset += size;

		const desc = Buffer.alloc(big ? 24 : 16);
		desc.writeUInt32LE(0x08074b50, 0);
		desc.writeUInt32LE(crc, 4);
		if (big) {
			desc.writeBigUInt64LE(BigInt(size), 8);
			desc.writeBigUInt64LE(BigInt(size), 16);
		} else {
			desc.writeUInt32LE(size, 8);
			desc.writeUInt32LE(size, 12);
		}
		yield desc;
		offset += desc.length;

		const far = start >= MAX32;
		const extra = big || far ? zip64Extra(...(big ? [size, size] : []), ...(far ? [start] : [])) : Buffer.alloc(0);
		const c = Buffer.alloc(46);
		c.writeUInt32LE(0x02014b50, 0);
		c.writeUInt16LE((3 << 8) | 45, 4);
		c.writeUInt16LE(big || far ? 45 : 20, 6);
		c.writeUInt16LE(flags, 8);
		c.writeUInt32LE(when, 12);
		c.writeUInt32LE(crc, 16);
		c.writeUInt32LE(big ? MAX32 : size, 20);
		c.writeUInt32LE(big ? MAX32 : size, 24);
		c.writeUInt16LE(name.length, 28);
		c.writeUInt16LE(extra.length, 30);
		c.writeUInt32LE(((item.name.endsWith('/') ? 0o40755 : 0o100644) * 65536) >>> 0, 38);
		c.writeUInt32LE(far ? MAX32 : start, 42);
		central.push(c, name, extra);
		count++;
	}

	const dir = Buffer.concat(central);
	yield dir;
	const dirStart = offset;
	const tail: Buffer[] = [];
	if (count >= 0xffff || dirStart >= MAX32 || dir.length >= MAX32) {
		const e = Buffer.alloc(56);
		e.writeUInt32LE(0x06064b50, 0);
		e.writeBigUInt64LE(44n, 4);
		e.writeUInt16LE(45, 12);
		e.writeUInt16LE(45, 14);
		e.writeBigUInt64LE(BigInt(count), 24);
		e.writeBigUInt64LE(BigInt(count), 32);
		e.writeBigUInt64LE(BigInt(dir.length), 40);
		e.writeBigUInt64LE(BigInt(dirStart), 48);
		const loc = Buffer.alloc(20);
		loc.writeUInt32LE(0x07064b50, 0);
		loc.writeBigUInt64LE(BigInt(dirStart + dir.length), 8);
		loc.writeUInt32LE(1, 16);
		tail.push(e, loc);
	}
	const end = Buffer.alloc(22);
	end.writeUInt32LE(0x06054b50, 0);
	end.writeUInt16LE(Math.min(count, 0xffff), 8);
	end.writeUInt16LE(Math.min(count, 0xffff), 10);
	end.writeUInt32LE(Math.min(dir.length, MAX32), 12);
	end.writeUInt32LE(Math.min(dirStart, MAX32), 16);
	tail.push(end);
	yield Buffer.concat(tail);
}
