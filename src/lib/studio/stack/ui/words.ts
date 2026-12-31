/** Numbers the way they're shown. */
export const pixels = (w: number, h: number) => `${w} × ${h}`;

export function bytes(n: number): string {
	if (n < 1024) return `${n} bytes`;
	const [v, unit] = n < 1024 ** 2 ? [n / 1024, 'KB'] : [n / 1024 ** 2, 'MB'];
	return `${v < 10 ? v.toFixed(2) : v < 100 ? v.toFixed(1) : Math.round(v)} ${unit}`;
}
/** How much smaller, or larger: "62% smaller". */
export function change(from: number, to: number): string {
	const part = Math.round((1 - to / from) * 100);
	return !from || !part ? '' : part > 0 ? `${part}% smaller` : to / from >= 2 ? `${Number((to / from).toFixed(1))} times as large` : `${-part}% larger`;
}

export const stem = (name: string) => name.replace(/\.[^./]+$/, '');
