/**
 * rotate.ts: canvas geometry for Studio's rotate + fine-angle controls.
 * Rotation never crops: by default the canvas grows to the rotated image's bounding
 * box; with lockSize the canvas keeps its size and the image is scaled down to fit.
 * Quarter turns (rotateDeg) swap width/height either way.
 */

export interface RotationLayout {
	canvasW: number;
	canvasH: number;
	/** Extra scale applied to the image when drawing (1 unless lockSize shrinks it to fit). */
	scale: number;
	/** Total rotation in degrees, normalized to [0, 360). */
	totalDeg: number;
}

const norm = (deg: number) => ((deg % 360) + 360) % 360;

/** |cos| / |sin| with float noise removed, so 90°/180° give exact 0 and 1. */
function absTrig(deg: number): { c: number; s: number } {
	const r = (norm(deg) * Math.PI) / 180;
	const snap = (v: number) => (Math.abs(v) < 1e-9 ? 0 : Math.abs(v) > 1 - 1e-9 ? 1 : Math.abs(v));
	return { c: snap(Math.cos(r)), s: snap(Math.sin(r)) };
}

export function rotationLayout(
	outW: number,
	outH: number,
	rotateDeg: number,
	fineDeg: number,
	lockSize = false
): RotationLayout {
	const quarter = norm(Math.round(rotateDeg / 90) * 90);
	const swap = quarter === 90 || quarter === 270;
	const baseW = swap ? outH : outW;
	const baseH = swap ? outW : outH;
	const totalDeg = norm(quarter + fineDeg);
	const { c, s } = absTrig(fineDeg);
	const boxW = baseW * c + baseH * s;
	const boxH = baseW * s + baseH * c;
	if (lockSize) {
		return { canvasW: baseW, canvasH: baseH, scale: Math.min(1, baseW / boxW, baseH / boxH), totalDeg };
	}
	return { canvasW: Math.max(1, Math.round(boxW)), canvasH: Math.max(1, Math.round(boxH)), scale: 1, totalDeg };
}
