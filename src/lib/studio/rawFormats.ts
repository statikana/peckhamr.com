/** Writing the picture formats that need no compression: BMP and TIFF, and the few bytes around a PNG that make an ICO. */

export function encodeBmp24(rgba: Uint8ClampedArray, width: number, height: number): Uint8Array {
	const rowStride = Math.ceil((width * 3) / 4) * 4;
	const pixelArraySize = rowStride * height;
	const fileSize = 54 + pixelArraySize;
	const buf = new ArrayBuffer(fileSize);
	const view = new DataView(buf);
	const out = new Uint8Array(buf);

	// BITMAPFILEHEADER
	view.setUint8(0, 0x42); // 'B'
	view.setUint8(1, 0x4d); // 'M'
	view.setUint32(2, fileSize, true);
	view.setUint32(10, 54, true);

	// BITMAPINFOHEADER
	view.setUint32(14, 40, true);
	view.setInt32(18, width, true);
	view.setInt32(22, height, true); // bottom-up
	view.setUint16(26, 1, true);
	view.setUint16(28, 24, true);
	view.setUint32(34, pixelArraySize, true);

	for (let y = 0; y < height; y++) {
		const srcRow = (height - 1 - y) * width * 4;
		let dst = 54 + y * rowStride;
		for (let x = 0; x < width; x++) {
			const s = srcRow + x * 4;
			out[dst++] = rgba[s + 2]; // B
			out[dst++] = rgba[s + 1]; // G
			out[dst++] = rgba[s]; // R
		}
	}
	return out;
}

export function encodeTiffRgb(rgba: Uint8ClampedArray, width: number, height: number): Uint8Array {
	const pixelBytes = width * height * 3;
	const headerSize = 8;
	const numEntries = 10;
	const ifdOffset = headerSize;
	const ifdSize = 2 + numEntries * 12 + 4;
	const bpsOffset = ifdOffset + ifdSize; // 6 bytes for [8, 8, 8]
	const stripOffset = bpsOffset + 6;
	const totalSize = stripOffset + pixelBytes;

	const buf = new ArrayBuffer(totalSize);
	const view = new DataView(buf);
	const out = new Uint8Array(buf);

	// Little-endian TIFF header
	view.setUint8(0, 0x49); // 'I'
	view.setUint8(1, 0x49); // 'I'
	view.setUint16(2, 42, true);
	view.setUint32(4, ifdOffset, true);

	let off = ifdOffset;
	view.setUint16(off, numEntries, true);
	off += 2;

	const writeEntry = (tag: number, type: number, count: number, value: number) => {
		view.setUint16(off, tag, true);
		view.setUint16(off + 2, type, true);
		view.setUint32(off + 4, count, true);
		if (type === 3 && count === 1) {
			view.setUint16(off + 8, value, true);
		} else {
			view.setUint32(off + 8, value, true);
		}
		off += 12;
	};

	writeEntry(256, 4, 1, width); // ImageWidth
	writeEntry(257, 4, 1, height); // ImageLength
	writeEntry(258, 3, 3, bpsOffset); // BitsPerSample -> [8, 8, 8]
	writeEntry(259, 3, 1, 1); // Compression = None
	writeEntry(262, 3, 1, 2); // Photometric = RGB
	writeEntry(273, 4, 1, stripOffset); // StripOffsets
	writeEntry(277, 3, 1, 3); // SamplesPerPixel = 3
	writeEntry(278, 4, 1, height); // RowsPerStrip
	writeEntry(279, 4, 1, pixelBytes); // StripByteCounts
	writeEntry(284, 3, 1, 1); // PlanarConfiguration = Chunky
	view.setUint32(off, 0, true); // Next IFD = 0

	// BitsPerSample values
	view.setUint16(bpsOffset, 8, true);
	view.setUint16(bpsOffset + 2, 8, true);
	view.setUint16(bpsOffset + 4, 8, true);

	let dst = stripOffset;
	for (let i = 0; i < rgba.length; i += 4) {
		out[dst++] = rgba[i];
		out[dst++] = rgba[i + 1];
		out[dst++] = rgba[i + 2];
	}
	return out;
}

export function wrapPngAsIco(pngBytes: Uint8Array, width: number, height: number): Uint8Array {
	const headerLen = 6 + 16;
	const out = new Uint8Array(headerLen + pngBytes.byteLength);
	const view = new DataView(out.buffer);
	// ICONDIR
	view.setUint16(0, 0, true); // reserved
	view.setUint16(2, 1, true); // type = 1 (ICO)
	view.setUint16(4, 1, true); // count = 1
	// ICONDIRENTRY
	view.setUint8(6, width >= 256 ? 0 : width);
	view.setUint8(7, height >= 256 ? 0 : height);
	view.setUint8(8, 0); // palette
	view.setUint8(9, 0); // reserved
	view.setUint16(10, 1, true); // color planes
	view.setUint16(12, 32, true); // bpp
	view.setUint32(14, pngBytes.byteLength, true);
	view.setUint32(18, headerLen, true);
	out.set(pngBytes, headerLen);
	return out;
}
