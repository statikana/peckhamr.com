import type { PermanentView } from '../ui/boardViewModel.ts';

/** Height of a battlefield card relative to its width. */
export const CARD_RATIO = 1.08;

export interface FitInput {
	count: number;
	width: number;
	height: number;
	gap: number;
	max: number;
	min: number;
	maxRows?: number;
}

export interface FitResult {
	size: number;
	rows: number;
	/** Pixels each card slides under its neighbour when even the smallest size doesn't fit. */
	overlap: number;
}

/** Largest card width at which `count` cards fit the box, using a second row only if it helps. */
export function fitCards({ count, width, height, gap, max, min, maxRows = 2 }: FitInput): FitResult {
	const n = Math.max(1, count);
	let best = { size: 0, rows: 1 };
	for (let rows = 1; rows <= Math.min(maxRows, n); rows++) {
		const perRow = Math.ceil(n / rows);
		const byWidth = (width - gap * (perRow - 1)) / perRow;
		const byHeight = (height - gap * (rows - 1)) / rows / CARD_RATIO;
		const size = Math.min(max, byWidth, byHeight);
		if (size > best.size + 0.5) best = { size, rows };
	}
	const heightCap = (height - gap * (best.rows - 1)) / best.rows / CARD_RATIO;
	const size = Math.floor(Math.max(Math.min(min, Math.max(heightCap, 24)), best.size));
	const perRow = Math.ceil(n / best.rows);
	const needed = perRow * size + gap * (perRow - 1);
	const overlap = perRow > 1 && needed > width ? Math.ceil((needed - width) / (perRow - 1)) : 0;
	return { size, rows: best.rows, overlap: Math.min(overlap, Math.floor(size * 0.8)) };
}

export interface PermanentGroup {
	key: string;
	views: PermanentView[];
}

export interface BoardRows {
	/** Creatures, planeswalkers and battles: the row nearest the middle. */
	front: PermanentGroup[];
	lands: PermanentGroup[];
	/** Everything else. */
	support: PermanentGroup[];
}

/** Anything that sets one permanent apart from another with the same name. */
function groupKey(v: PermanentView): string | null {
	if (
		v.attachments.length > 0 ||
		v.countersList.length > 0 ||
		v.chosenDescriptor ||
		v.perm.phasedOut ||
		v.isFrozen ||
		v.isStolen ||
		v.linkedExileCount > 0 ||
		v.displayCard.isFaceDown ||
		v.perm.damageMarked
	) {
		return null;
	}
	return [
		v.displayCard.name,
		v.perm.tapped ? 't' : 'u',
		v.isSummoningSickVisual ? 's' : '',
		v.isCreature ? `${v.power}/${v.toughness}` : ''
	].join('|');
}

/**
 * Lays a player's permanents out in rows. Identical lands stack, as do large numbers of identical
 * creatures. `apart` lists permanents that must stay separate, such as chosen attackers.
 */
export function arrangeBoard(views: readonly PermanentView[], apart: ReadonlySet<string> = new Set()): BoardRows {
	const rows: BoardRows = { front: [], lands: [], support: [] };
	const byName = new Map<string, number>();
	for (const v of views) byName.set(v.displayCard.name, (byName.get(v.displayCard.name) ?? 0) + 1);

	for (const v of views) {
		if (v.host) continue; // drawn with the permanent it's attached to
		const isFront = v.isCreature || v.isPlaneswalker || v.isBattle;
		const row = isFront ? rows.front : v.types.includes('Land') ? rows.lands : rows.support;
		const stackable = !apart.has(v.instanceId) && (!isFront || (byName.get(v.displayCard.name) ?? 0) >= 5);
		const key = stackable ? groupKey(v) : null;
		const existing = key ? row.find((g) => g.key === key) : undefined;
		if (existing) existing.views.push(v);
		else row.push({ key: key ?? v.instanceId, views: [v] });
	}
	return rows;
}

export interface FanSlot {
	x: number;
	y: number;
	angle: number;
}

/** Hand fan: offsets from the centre of the hand for each card. */
export function fanHand(count: number, width: number, cardWidth: number, flat = false): FanSlot[] {
	if (count === 0) return [];
	const step = count === 1 ? 0 : Math.min(cardWidth * 0.78, (width - cardWidth * (flat ? 1 : 1.4)) / (count - 1));
	const mid = (count - 1) / 2;
	const tilt = flat ? 0 : Math.min(3.2, 22 / count);
	return Array.from({ length: count }, (_, i) => {
		const d = i - mid;
		return { x: d * step, y: flat ? 0 : d * d * tilt * 0.55, angle: d * tilt };
	});
}
