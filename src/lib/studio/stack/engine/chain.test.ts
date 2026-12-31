import test from 'node:test';
import assert from 'node:assert/strict';
import { CannotDo, number, pictureAction, type Picture, type PictureAction } from '../action.ts';
import { saveAs } from '../formats.ts';
import { keysOf, newStep, type Step } from '../stack.ts';
import { Chain, type Order, type Stand } from './chain.ts';

const px = (...values: number[]): Picture => ({ data: new Uint8ClampedArray(values.flatMap((v) => [v, v, v, 255])), w: values.length, h: 1, fullW: values.length, fullH: 1 });
const values = (s: Stand) => [...s.picture.data].filter((_, i) => i % 4 === 0);

/** Actions that count how often they ran. */
function setUp() {
	const ran: string[] = [];
	const say = (what: string) => ran.push(what);
	const base = { group: 'Shape' as const, icon: '', words: '', says: () => '' };
	const add = pictureAction({
		...base, id: 'add', name: 'Add', area: true,
		values: { by: number('By', 1, { min: 0, max: 100 }) },
		run(p, v) {
			say(`add ${v.by}`);
			for (let i = 0; i < p.data.length; i += 4) for (let c = 0; c < 3; c++) p.data[i + c] += v.by;
			return p;
		}
	});
	const never = pictureAction({
		...base, id: 'never', name: 'Never', values: {},
		run(p) {
			p.data.fill(0);
			throw new CannotDo('No');
		}
	});
	const jpeg = pictureAction({ ...base, id: 'jpeg', name: 'JPEG', values: {}, quiet: true, saves: () => saveAs('jpg', { quality: 20 }), run: (p) => p });
	const look = pictureAction({ ...base, id: 'look', name: 'Look', values: {}, quiet: true, run: (p) => p });
	const actions = new Map<string, PictureAction>([add, never, jpeg, look].map((a) => [a.id, a]));
	const chain = new Chain(
		actions,
		async () => (say('open'), px(10, 20, 30, 40)),
		// Reading a JPEG back gives rounded pixels here.
		async (s) => {
			say('jpeg');
			return { ...s, due: false, picture: { ...s.picture, data: s.picture.data.map((v, i) => (i % 4 === 3 ? 255 : Math.round(v / 10) * 10)) } };
		}
	);
	const order = (steps: Step[]): Order => ({ source: 'a', steps, keys: keysOf('a', steps), keep: () => true });
	const step = (id: string, v = {}) => newStep(actions.get(id)!, v);
	return { chain, order, step, ran };
}

test('only what comes after a change is done again, and what is kept stays as it was', async () => {
	const { chain, order, step, ran } = setUp();
	const [one, two, three] = [step('add', { by: 1 }), step('add', { by: 2 }), step('add', { by: 3 })];
	assert.deepEqual(values(await chain.after(order([one, two, three]), 2)), [16, 26, 36, 46]);
	assert.deepEqual(ran.splice(0), ['open', 'add 1', 'add 2', 'add 3']);
	assert.deepEqual(values(await chain.after(order([one, two, { ...three, values: { by: 4 } }]), 2)), [17, 27, 37, 47]);
	assert.deepEqual(ran.splice(0), ['add 4']);
	assert.deepEqual(values(await chain.after(order([one, two, three]), 0)), [11, 21, 31, 41]);
	assert.deepEqual(values(await chain.after(order([one, two, three]), -1)), [10, 20, 30, 40]);
	assert.deepEqual(ran, []);
});

test('a step that is off is passed over, and one that fails says why and changes nothing', async () => {
	const { chain, order, step, ran } = setUp();
	const steps = [step('add', { by: 1 }), { ...step('add', { by: 50 }), on: false }, step('never'), step('add', { by: 2 })];
	const failed = await chain.after(order(steps), 2);
	assert.equal(failed.problem, 'No');
	assert.deepEqual(values(failed), [11, 21, 31, 41]);
	const end = await chain.after(order(steps), 3);
	assert.equal(end.problem, '');
	assert.deepEqual(values(end), [13, 23, 33, 43]);
	assert.deepEqual(ran, ['open', 'add 1', 'add 2']);
});

test('nothing is lost when a step fails and what went into it was not kept', async () => {
	const { chain, order, step } = setUp();
	const steps = [step('add', { by: 1 }), step('never')];
	assert.deepEqual(values(await chain.after({ ...order(steps), keep: () => false }, 1)), [11, 21, 31, 41]);
});

test('a convert happens where it stands, but only once something comes after it', async () => {
	const { chain, order, step, ran } = setUp();
	const steps = [step('add', { by: 4 }), step('jpeg'), step('look')];
	const last = await chain.after(order(steps), 2);
	assert.equal(last.due, true);
	assert.equal(last.save?.to, 'jpg');
	assert.deepEqual(ran.splice(0), ['open', 'add 4']);
	const more = [...steps, step('add', { by: 1 })];
	const end = await chain.after(order(more), 3);
	assert.deepEqual(values(end), [11, 21, 31, 41]);
	assert.equal(end.save?.to, 'jpg');
	assert.equal(end.due, false);
	assert.deepEqual(ran.splice(0), ['jpeg', 'add 1']);
});

test('a step can be limited to a part', async () => {
	const { chain, order, step } = setUp();
	const area = { shape: 'box' as const, x: 0, y: 0, w: 0.5, h: 1, soft: 0, outside: false };
	const inside = await chain.after(order([{ ...step('add', { by: 100 }), area }]), 0);
	assert.deepEqual(values(inside).slice(2), [30, 40]);
	assert.ok(values(inside)[0] > 10);
	const outside = await chain.after(order([{ ...step('add', { by: 100 }), area: { ...area, outside: true } }]), 0);
	assert.deepEqual(values(outside).slice(2), [130, 140]);
});

test('what does not fit is let go, the oldest first', async () => {
	const { chain, order, step, ran } = setUp();
	const steps = [step('add', { by: 1 }), step('add', { by: 2 })];
	await chain.after(order(steps), 1);
	ran.length = 0;
	chain.trim(2 * 16);
	await chain.after(order(steps), 1);
	await chain.after(order(steps), 0);
	assert.deepEqual(ran, []);
	await chain.after(order(steps), -1);
	assert.deepEqual(ran, ['open']);
});
