import test from 'node:test';
import assert from 'node:assert/strict';
import { encodeBmp24, encodeTiffRgb, wrapPngAsIco } from './rawFormats.ts';

test('pure binary BMP, TIFF, and ICO encoders produce valid headers', () => {
	const rgba = new Uint8ClampedArray([255, 0, 0, 255, 0, 255, 0, 255, 0, 0, 255, 255, 255, 255, 255, 255]);
	const bmp = encodeBmp24(rgba, 2, 2);
	assert.equal(bmp[0], 0x42);
	assert.equal(bmp[1], 0x4d);
	assert.equal(bmp.byteLength, 54 + 8 * 2);

	const tiff = encodeTiffRgb(rgba, 2, 2);
	assert.equal(tiff[0], 0x49);
	assert.equal(tiff[1], 0x49);
	assert.equal(tiff[2], 42);

	const fakePng = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
	const ico = wrapPngAsIco(fakePng, 64, 64);
	assert.equal(ico[2], 1);
	assert.equal(ico[4], 1);
	assert.equal(ico[6], 64);
	assert.equal(ico.byteLength, 22 + fakePng.byteLength);
});
