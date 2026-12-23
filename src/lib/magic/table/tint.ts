import type { ManaColor } from '../types.ts';

const HUES: Record<string, string> = {
	W: '#c9b98a',
	U: '#4f86c9',
	B: '#6d5a83',
	R: '#c95f58',
	G: '#4f9468',
	C: '#857b92'
};

/** Card frame colour, used where there's no art to show. */
export function cardTint(colors: readonly ManaColor[], isLand = false): string {
	if (colors.length === 0) return isLand ? 'linear-gradient(150deg, #8a7564, #5d5148)' : 'linear-gradient(150deg, #857b92, #5b5268)';
	if (colors.length === 1) return `linear-gradient(150deg, ${HUES[colors[0]]}, color-mix(in srgb, ${HUES[colors[0]]} 60%, #2a1c3a))`;
	return `linear-gradient(120deg, ${colors.map((c) => HUES[c]).join(', ')})`;
}
