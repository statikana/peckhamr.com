import test from 'node:test';
import assert from 'node:assert/strict';
import { Follower, howFar, recordingAt, SETTLED, STARTED, stateOf, withPlace, type Place } from './playback.ts';

const at = (position: number, length = 0, when = 0): Place => ({ position, length, at: when });

test('a look is no start, and the last minute or 3% is the end', () => {
	const hour = 3600;
	assert.deepEqual([29, 30, hour - 61, hour - 60, hour].map((p) => stateOf(at(p, hour))), ['new', 'started', 'started', 'finished', 'finished']);
	assert.deepEqual([90, 97].map((p) => stateOf(at(p, 100))), ['started', 'finished'], 'of a short one 3%');
	assert.deepEqual([20, 5000].map((p) => stateOf(at(p, 0))), ['new', 'started'], 'nobody knows how long it is');
	assert.equal(stateOf(at(20, 20)), 'new', 'too short to go on with');
});

test('how far, in words', () => {
	assert.equal(howFar(at(23 * 60 + 50, 78 * 60 + 20)), '23 of 78 min');
	assert.equal(howFar(at(31, 78 * 60)), '1 of 78 min');
	assert.equal(howFar(at(95, 200)), '1:35 of 3:20');
	assert.equal(howFar(at(95)), '1:35 in');
	assert.equal(howFar(at(1400)), '23 min in');
});

test('what a place is kept under', () => {
	assert.deepEqual(recordingAt('/cosmo/api?action=download&id=fil_1&v=3'), { key: 'fil_1', mine: true });
	assert.deepEqual(recordingAt('/cosmo/api/key?token=t&file=fil_2'), { key: 'fil_2', mine: false });
	assert.deepEqual(recordingAt('/cosmo/rig/api?op=file&v=9&path=%2Fmnt%2Fa%20b.mp4'), { key: '/mnt/a b.mp4', mine: false });
	for (const src of ['/cosmo/api/key?token=t', '/cosmo/rig/api?op=list&path=a.mp4', '/cosmo/api?action=zip&id=x', '/cosmo/api', 'blob:x']) assert.equal(recordingAt(src), null, src);
});

test('the oldest places in a browser make room', () => {
	let all: Record<string, Place> = {};
	for (let i = 0; i < 5; i++) all = withPlace(all, `f${i}`, at(100, 0, i), 3);
	all = withPlace(all, 'f2', at(200, 0, 9), 3);
	assert.deepEqual(Object.keys(all), ['f2', 'f4', 'f3']);
});

/** Plays from where it is for so many seconds, four steps a second, like a browser. */
function player(length = 4000) {
	const kept: Place[] = [];
	const f = new Follower((p) => kept.push(p));
	let [now, position] = [1_000_000, 0];
	return {
		f,
		kept,
		play(seconds: number, rate = 1) {
			for (let i = 0; i < seconds * 4; i++) f.played((position += 0.25 * rate), length, (now += 250));
		},
		jump: (to: number) => f.moved((position = to)),
		wait: (ms: number) => (now += ms),
		leave: () => f.keep(),
		end: () => f.ended(),
		here: () => f.here(now),
		where: () => kept.map((k) => Math.round(k.position))
	};
}

test('a new one counts after half a minute from one spot, then every 12 seconds and on pause', () => {
	const p = player();
	p.f.owed = STARTED;
	p.play(20);
	p.jump(1000);
	p.play(20);
	p.jump(2000);
	p.play(20);
	p.leave();
	assert.deepEqual(p.where(), [], 'only had a look');
	p.jump(100);
	p.play(40);
	assert.deepEqual(p.where(), [130]);
	p.play(5);
	p.leave();
	p.leave();
	assert.deepEqual(p.where(), [130, 142, 145]);
});

test('what stands still says nothing', () => {
	const p = player();
	p.f.owed = 0;
	p.jump(500);
	p.wait(3_600_000);
	p.jump(900);
	p.leave();
	assert.deepEqual(p.where(), []);
	p.play(1);
	p.jump(300);
	assert.deepEqual(p.where(), [901], 'where it was playing, not where it was moved to');
	p.leave();
	assert.deepEqual(p.where(), [901]);
});

test('what’s kept late says when it was played', () => {
	const p = player();
	p.f.owed = 0;
	p.play(13);
	p.play(2);
	const [first] = p.kept;
	p.wait(3_600_000); // the laptop is shut
	p.leave();
	assert.equal(p.kept[1].at - first.at, (p.kept[1].position - first.position) * 1000);
});

test('nothing is kept before it’s known what is there, and then what was played counts', () => {
	const p = player();
	p.play(50);
	p.leave();
	assert.deepEqual(p.where(), []);
	p.f.owed = STARTED;
	p.play(1);
	p.leave();
	assert.deepEqual(p.where(), [50, 51]);
});

test('opened at a minute, two minutes from one spot make it the place, or saying so', () => {
	const p = player();
	p.f.owed = SETTLED;
	p.jump(3000);
	p.play(100);
	p.jump(3085); // 15 seconds back is still here
	p.play(10);
	p.jump(1000);
	p.play(115);
	p.leave();
	assert.deepEqual(p.where(), []);
	p.play(6);
	p.leave();
	assert.deepEqual(p.where().at(-1), 1121);

	const q = player();
	q.f.owed = SETTLED;
	q.jump(3000);
	q.here();
	assert.deepEqual(q.where(), [3000]);
	q.play(2);
	q.leave();
	assert.deepEqual(q.where(), [3000, 3002]);
});

test('finished stays finished until it’s really played again', () => {
	const p = player();
	p.f.owed = 0;
	p.jump(3930);
	p.play(12);
	p.leave();
	assert.equal(stateOf(p.kept.at(-1)!), 'finished');
	p.play(5);
	p.end();
	p.jump(0);
	p.play(100);
	p.leave();
	assert.equal(stateOf(p.kept.at(-1)!), 'finished');
	p.play(30);
	assert.equal(stateOf(p.kept.at(-1)!), 'started');
});

test('a recording that doesn’t know its length knows it at the end', () => {
	const p = player(Infinity);
	p.f.owed = 0;
	p.play(60);
	p.leave();
	assert.deepEqual([p.kept.at(-1)!.length, stateOf(p.kept.at(-1)!)], [0, 'started']);
	p.end();
	assert.deepEqual([p.kept.at(-1)!.length, stateOf(p.kept.at(-1)!)], [60, 'finished']);

	const q = player(Infinity);
	q.f.owed = 0;
	q.f.length = 600;
	q.play(40);
	q.leave();
	assert.equal(q.kept.at(-1)!.length, 600, 'and next time it’s still known');
});

test('a locked phone plays on while the page sleeps', () => {
	const p = player();
	p.f.owed = SETTLED;
	p.jump(3000);
	p.play(1);
	p.f.played(3600, 4000, 1_600_000);
	assert.deepEqual(p.where(), [3600]);
});
