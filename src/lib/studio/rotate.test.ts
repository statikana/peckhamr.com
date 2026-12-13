import test from 'node:test';
import assert from 'node:assert/strict';
import { rotationLayout } from './rotate.ts';

test('no rotation leaves the canvas alone', () => {
	assert.deepEqual(rotationLayout(1600, 1200, 0, 0), { canvasW: 1600, canvasH: 1200, scale: 1, totalDeg: 0 });
	assert.deepEqual(rotationLayout(1600, 1200, 0, 0, true), { canvasW: 1600, canvasH: 1200, scale: 1, totalDeg: 0 });
});

test('quarter turns swap dimensions exactly, with or without lock size', () => {
	assert.deepEqual(rotationLayout(1600, 1200, 90, 0), { canvasW: 1200, canvasH: 1600, scale: 1, totalDeg: 90 });
	assert.deepEqual(rotationLayout(1600, 1200, 180, 0), { canvasW: 1600, canvasH: 1200, scale: 1, totalDeg: 180 });
	assert.deepEqual(rotationLayout(1600, 1200, -90, 0, true), { canvasW: 1200, canvasH: 1600, scale: 1, totalDeg: 270 });
});

test('fine angles grow the canvas to the bounding box so no corner is cropped', () => {
	const r = rotationLayout(1600, 1200, 0, 15);
	const rad = (15 * Math.PI) / 180;
	assert.equal(r.canvasW, Math.round(1600 * Math.cos(rad) + 1200 * Math.sin(rad))); // 1856
	assert.equal(r.canvasH, Math.round(1600 * Math.sin(rad) + 1200 * Math.cos(rad))); // 1573
	assert.equal(r.scale, 1);
	// Negative angles give the same box.
	const n = rotationLayout(1600, 1200, 0, -15);
	assert.equal(n.canvasW, r.canvasW);
	assert.equal(n.canvasH, r.canvasH);
	assert.equal(n.totalDeg, 345);
	// Fine angle on top of a quarter turn uses the swapped base.
	const q = rotationLayout(1600, 1200, 90, 15);
	assert.equal(q.canvasW, Math.round(1200 * Math.cos(rad) + 1600 * Math.sin(rad)));
	assert.equal(q.totalDeg, 105);
});

test('lock size keeps the pixel size and shrinks the image to fit inside it', () => {
	const r = rotationLayout(1600, 1200, 0, 15, true);
	assert.equal(r.canvasW, 1600);
	assert.equal(r.canvasH, 1200);
	const rad = (15 * Math.PI) / 180;
	const boxW = 1600 * Math.cos(rad) + 1200 * Math.sin(rad);
	const boxH = 1600 * Math.sin(rad) + 1200 * Math.cos(rad);
	assert.ok(Math.abs(r.scale - Math.min(1600 / boxW, 1200 / boxH)) < 1e-12);
	// The scaled rotated image fits within the canvas.
	assert.ok(boxW * r.scale <= 1600 + 1e-9 && boxH * r.scale <= 1200 + 1e-9);
});
