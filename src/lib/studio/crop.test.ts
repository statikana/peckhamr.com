import test from 'node:test';
import assert from 'node:assert/strict';
import { cropRectToPixels, dragCropRect, fitToRatio, initialCropRect, normRatio, type CropRect } from './crop.ts';

const near = (a: number, b: number, eps = 1e-9) => Math.abs(a - b) < eps;
const inside = (r: CropRect) => r.x >= -1e-9 && r.y >= -1e-9 && r.x + r.w <= 1 + 1e-9 && r.y + r.h <= 1 + 1e-9;

test('initial rect is a centered pixel-square (or the given ratio) inside the image', () => {
	const sq = initialCropRect(1600, 1200, null);
	const px = cropRectToPixels(sq, 1600, 1200);
	assert.ok(Math.abs(px.w - px.h) <= 1, `square in pixels, got ${px.w}x${px.h}`);
	assert.ok(near(sq.x + sq.w / 2, 0.5) && near(sq.y + sq.h / 2, 0.5));
	const wide = initialCropRect(1000, 1000, 16 / 9);
	assert.ok(near(wide.w / wide.h, 16 / 9) && inside(wide));
});

test('free-form edges and corners move only their sides and respect bounds', () => {
	const s: CropRect = { x: 0.2, y: 0.2, w: 0.4, h: 0.4 };
	const sameRect = (a: CropRect, b: CropRect) => near(a.x, b.x) && near(a.y, b.y) && near(a.w, b.w) && near(a.h, b.h);
	assert.ok(sameRect(dragCropRect(s, 'e', 0.1, 0.5, null), { x: 0.2, y: 0.2, w: 0.5, h: 0.4 }));
	const nw = dragCropRect(s, 'nw', -0.5, -0.1, null);
	assert.ok(near(nw.x, 0) && near(nw.y, 0.1) && near(nw.x + nw.w, 0.6) && near(nw.y + nw.h, 0.6));
	// Can't invert past the opposite edge.
	const squashed = dragCropRect(s, 'w', 0.9, 0, null);
	assert.ok(near(squashed.w, 0.02));
	// Move stays inside.
	assert.ok(sameRect(dragCropRect(s, 'move', 0.9, -0.9, null), { x: 0.6, y: 0, w: 0.4, h: 0.4 }));
});

test('ratio-locked drags keep the ratio, stay inside, and anchor the opposite side', () => {
	const r = normRatio(1, 1600, 1200); // pixel square on a 4:3 image
	const s = initialCropRect(1600, 1200, 1);
	for (const [handle, dx, dy] of [['se', 0.3, 0.05], ['nw', -0.4, -0.4], ['e', 0.5, 0], ['n', 0, -0.6], ['sw', -0.1, 0.4]] as const) {
		const out = dragCropRect(s, handle, dx, dy, r);
		assert.ok(near(out.w / out.h, r, 1e-9), `${handle} keeps ratio`);
		assert.ok(inside(out), `${handle} stays inside: ${JSON.stringify(out)}`);
	}
	const se = dragCropRect(s, 'se', 0.05, 0.05, r);
	assert.ok(near(se.x, s.x) && near(se.y, s.y), 'se anchors the top-left corner');
	const e = dragCropRect(s, 'e', 0.05, 0, r);
	assert.ok(near(e.x, s.x) && near(e.y + e.h / 2, s.y + s.h / 2), 'e anchors the left edge center');
});

test('fitToRatio reshapes around the center and stays inside', () => {
	const out = fitToRatio({ x: 0.7, y: 0.1, w: 0.3, h: 0.8 }, 2);
	assert.ok(near(out.w / out.h, 2) && inside(out));
});

test('cropRectToPixels rounds into the image', () => {
	assert.deepEqual(cropRectToPixels({ x: 0.25, y: 0.5, w: 0.5, h: 0.5 }, 1600, 1200), { x: 400, y: 600, w: 800, h: 600 });
	assert.deepEqual(cropRectToPixels({ x: 0.999, y: 0, w: 0.5, h: 1 }, 100, 100), { x: 100 - 1, y: 0, w: 1, h: 100 });
});
