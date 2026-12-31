/**
 * A stack: what's done to a file, in order. Plain JSON, so it can be kept, sent as a link and undone.
 * It never has the picture in it. One that comes from outside goes through `readSteps`: a link can be
 * written by anyone.
 */
import { cleanValues, startValues, type Action, type Values } from './action.ts';

/** The part of a picture an action is limited to, in fractions of it, so it holds at every size. */
export interface Area {
	shape: 'box' | 'oval';
	x: number;
	y: number;
	w: number;
	h: number;
	/** How far its edge fades, as a fraction of its shorter half. */
	soft: number;
	/** Everything but this part. */
	outside: boolean;
}
export interface Step {
	/** Only to tell the cards apart: it isn't kept or sent. */
	id: string;
	do: string;
	values: Values;
	on: boolean;
	area?: Area;
}
export interface Stack {
	v: 1;
	steps: Array<Omit<Step, 'id'>>;
}

const MOST_STEPS = 60;
const newId = () => Math.random().toString(36).slice(2, 10);

export const newStep = (action: Action, values: Values = {}): Step => ({ id: newId(), do: action.id, values: { ...startValues(action), ...values }, on: true });
export const copyOf = (step: Step): Step => ({ ...structuredClone(step), id: newId() });

export const START_AREA: Area = { shape: 'oval', x: 0.25, y: 0.25, w: 0.5, h: 0.5, soft: 0.3, outside: false };
function cleanArea(raw: unknown): Area | undefined {
	if (!raw || typeof raw !== 'object') return;
	const r = raw as Partial<Record<keyof Area, unknown>>;
	const part = (v: unknown, min: number, max: number, or: number) => (typeof v === 'number' && Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : or);
	const w = part(r.w, 0.01, 1, START_AREA.w);
	const h = part(r.h, 0.01, 1, START_AREA.h);
	return { shape: r.shape === 'box' ? 'box' : 'oval', x: part(r.x, 0, 1 - w, 0), y: part(r.y, 0, 1 - h, 0), w, h, soft: part(r.soft, 0, 1, START_AREA.soft), outside: r.outside === true };
}

export const plain = (steps: Step[]): Stack => ({ v: 1, steps: steps.map(({ id, ...step }) => step) });

/** The steps in something from outside. What isn't known here is left out; null when it's no stack at all. */
export function readSteps(raw: unknown, actions: Map<string, Action>): Step[] | null {
	const stack = raw as Partial<Stack> | null;
	if (!stack || typeof stack !== 'object' || stack.v !== 1 || !Array.isArray(stack.steps)) return null;
	const steps: Step[] = [];
	for (const s of stack.steps.slice(0, MOST_STEPS) as unknown[]) {
		if (!s || typeof s !== 'object') continue;
		const { do: name, values, on, area } = s as Partial<Step>;
		const action = typeof name === 'string' ? actions.get(name) : undefined;
		if (!action) continue;
		const step: Step = { id: newId(), do: action.id, values: cleanValues(action, values), on: on !== false };
		const part = (action as { area?: true }).area ? cleanArea(area) : undefined;
		steps.push(part ? { ...step, area: part } : step);
	}
	return steps;
}

/**
 * A name for the picture after each step, the same whenever it was made by the same steps from the same
 * file. What's kept goes by it, and the page knows by it whether what it shows is up to date.
 */
export function keysOf(source: string, steps: Step[]): string[] {
	let key = source;
	return steps.map((s) => (key = s.on ? hash(key + JSON.stringify([s.do, s.values, s.area ?? 0])) : key));
}
/** cyrb53: 53 bits, plenty for telling a few hundred pictures apart. */
function hash(text: string): string {
	let a = 0xdeadbeef;
	let b = 0x41c6ce57;
	for (let i = 0; i < text.length; i++) {
		const c = text.charCodeAt(i);
		a = Math.imul(a ^ c, 2654435761);
		b = Math.imul(b ^ c, 1597334677);
	}
	a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909);
	b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
	return (4294967296 * (2097151 & b) + (a >>> 0)).toString(36);
}
