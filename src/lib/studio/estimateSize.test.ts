import test from 'node:test';
import assert from 'node:assert/strict';
import { encoderMimeFor, extrapolateTiles, findQualityForSize, formatEstimate, planTiles } from './estimateSize.ts';

test('planTiles encodes small outputs whole and tiles large ones across the frame', () => {
	assert.deepEqual(planTiles(1920, 1080), { tiles: [{ x: 0, y: 0, w: 1920, h: 1080 }], exact: true });
	const big = planTiles(4032, 3024);
	assert.equal(big.exact, false);
	assert.equal(big.tiles.length, 16);
	for (const t of big.tiles) {
		assert.equal(t.w, 256);
		assert.equal(t.h, 256);
		assert.ok(t.x >= 0 && t.y >= 0 && t.x + t.w <= 4032 && t.y + t.h <= 3024);
	}
	// Spread out: first tile near the top-left quadrant, last near the bottom-right.
	assert.ok(big.tiles[0].x < 1008 && big.tiles[0].y < 756);
	assert.ok(big.tiles[15].x > 3024 - 256 && big.tiles[15].y > 2268 - 256);
	// Very wide panorama: rows limited by height.
	const pano = planTiles(12000, 400);
	assert.equal(pano.exact, false);
	assert.equal(pano.tiles.length, 4);
	assert.ok(pano.tiles.every((t) => t.h === 256 && t.y + t.h <= 400));
});

test('extrapolateTiles scales payload by area and keeps a single header', () => {
	// 4 tiles of 1,000 px each, 600 B header + 400 B payload; full image is 10x the tile area.
	assert.equal(extrapolateTiles([1000, 1000, 1000, 1000], 4000, 40000, 600), 16600);
	assert.equal(extrapolateTiles([500], 100, 100, 600), 600);
});

test('encoderMimeFor covers the lossy targets only', () => {
	assert.equal(encoderMimeFor('jpg'), 'image/jpeg');
	assert.equal(encoderMimeFor('pdf'), 'image/jpeg');
	assert.equal(encoderMimeFor('webp'), 'image/webp');
	assert.equal(encoderMimeFor('png'), null);
	assert.equal(encoderMimeFor('bmp'), null);
});

test('formatEstimate shows size, approximation and change vs the original', () => {
	assert.equal(formatEstimate({ bytes: 512, exact: true }), '512 B');
	assert.equal(formatEstimate({ bytes: 300 * 1024, exact: true }, 1024 * 1024), '300 KB (−71%)');
	assert.equal(formatEstimate({ bytes: 3 * 1024 * 1024, exact: false }, 2 * 1024 * 1024), '≈ 3.0 MB (+50%)');
	assert.equal(formatEstimate({ bytes: 1000, exact: true }, 1000), '1000 B (±0%)');
});

test('findQualityForSize finds the highest quality that stays within the target', async () => {
	// Size rises steeply with quality, like a real encoder.
	const size = (q: number) => Math.round(1000 * Math.exp(q / 20));
	let calls = 0;
	const sizeAt = async (q: number) => (calls++, size(q));
	const m = await findQualityForSize(sizeAt, 50_000, 5, 100);
	assert.ok(m && m.fits);
	assert.ok(size(m!.quality) <= 50_000 && size(m!.quality + 1) > 50_000, `got q${m!.quality}`);
	assert.equal(m!.bytes, size(m!.quality));
	assert.ok(calls <= 9, `took ${calls} encodes`);

	// Already smaller at max quality: keep max.
	assert.deepEqual(await findQualityForSize(async () => 10, 100, 5, 100), { quality: 100, bytes: 10, fits: true });
	// Too big even at min: report it.
	assert.deepEqual(await findQualityForSize(async () => 500, 100, 5, 100), { quality: 5, bytes: 500, fits: false });
	// Estimator unavailable (e.g. no AVIF encoder).
	assert.equal(await findQualityForSize(async () => null, 100), null);
});
