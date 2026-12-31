/**
 * OKLab: colors as eyes compare them, so the same distance looks equally different everywhere. L is how
 * light (0 to 1), a and b the color: how far from gray, and which way (Ottosson, 2020).
 */
const LINEAR = Float32Array.from({ length: 256 }, (_, i) => (i <= 10 ? i / 3294.6 : ((i / 255 + 0.055) / 1.055) ** 2.4));
/** Cube roots from a table: working out each would take most of the time. */
const STEPS = 4096;
const ROOT = Float32Array.from({ length: STEPS + 2 }, (_, i) => Math.cbrt(i / STEPS));
function root(x: number): number {
	const at = x * STEPS;
	// Close to black the curve is too steep for the table.
	if (at < 24) return Math.cbrt(x);
	const i = at | 0;
	return ROOT[i] + (ROOT[i + 1] - ROOT[i]) * (at - i);
}
/** Writes L, a and b at `to`. No new object: this runs for every pixel. */
export function toLab(r: number, g: number, b: number, out: Float32Array | Float64Array, to = 0): void {
	const x = LINEAR[r];
	const y = LINEAR[g];
	const z = LINEAR[b];
	const l = root(0.4122214708 * x + 0.5363325363 * y + 0.0514459929 * z);
	const m = root(0.2119034982 * x + 0.6806995451 * y + 0.1073969566 * z);
	const s = root(0.0883024619 * x + 0.2817188376 * y + 0.6299787005 * z);
	out[to] = 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s;
	out[to + 1] = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s;
	out[to + 2] = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s;
}
const CURVE = Uint8ClampedArray.from({ length: STEPS + 1 }, (_, i) => Math.round(255 * (i / STEPS <= 0.0031308 ? (12.92 * i) / STEPS : 1.055 * (i / STEPS) ** (1 / 2.4) - 0.055)));
const byte = (v: number) => CURVE[v <= 0 ? 0 : v >= 1 ? STEPS : (v * STEPS + 0.5) | 0];
/** Back to red, green and blue. What no screen can show is cut off. */
export function fromLab(L: number, a: number, b: number, out: Uint8ClampedArray, to: number): void {
	let l = L + 0.3963377774 * a + 0.2158037573 * b;
	let m = L - 0.1055613458 * a - 0.0638541728 * b;
	let s = L - 0.0894841775 * a - 1.291485548 * b;
	l *= l * l;
	m *= m * m;
	s *= s * s;
	out[to] = byte(4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s);
	out[to + 1] = byte(-1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s);
	out[to + 2] = byte(-0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s);
}
