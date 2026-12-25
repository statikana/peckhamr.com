import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { RigEntry } from '../rig/fs.ts';
import { isSnapshot, SNAPSHOTS, versionName, versionsOf } from './versions.ts';

const file = (size: number, mtime: number): RigEntry => ({ name: 'plan.md', type: 'file', size, mtime, mode: 0 });
/** Snapshots by name, each with what it holds of the file. */
const rig = (snaps: Record<string, RigEntry | null>) => ({
	list: async (path: string) => {
		assert.equal(path, SNAPSHOTS);
		return { entries: Object.keys(snaps).map((name) => ({ ...file(0, 0), name, type: 'dir' as const })), truncated: false };
	},
	info: async (path: string) => {
		const [, name, rel] = /^\/srv\/cosmo-snapshots\/([^/]+)\/(.+)$/.exec(path)!;
		assert.equal(rel, 'Homelab/plan.md');
		if (!snaps[name]) throw new Error('not there');
		return { real: path, entry: snaps[name] };
	}
});

test('each version once, newest first, without the one that is there now', async () => {
	const versions = await versionsOf(
		'Homelab/plan.md',
		{ size: 30, mtime: 3000.4 },
		rig({
			'@cosmo.20261222T0000': null,
			'@cosmo.20261223T0000': file(10, 1000),
			'@cosmo.20261224T0000': file(10, 1000),
			'@cosmo.20261224T0100': file(20, 2000),
			'@cosmo.20261224T0200': file(30, 3000),
			'@peckhamr-files.before-plain-folders': file(99, 99)
		})
	);
	assert.deepEqual(versions, [
		{ snapshot: '@cosmo.20261224T0100', mtime: 2000, size: 20 },
		{ snapshot: '@cosmo.20261224T0000', mtime: 1000, size: 10 }
	]);
});

test('only names of snapshots are taken, and a version keeps its ending', () => {
	assert.ok(isSnapshot('@cosmo.20261225T0300'));
	for (const bad of ['..', '@cosmo.20261225T0300/../..', '@cosmo.x', '@peckhamr-files.20261225T0300', '']) assert.ok(!isSnapshot(bad), bad);
	assert.match(versionName('plan.v2.md', Date.UTC(2026, 11, 24, 12)), /^plan\.v2 \([A-Z][a-z]{2} \d+, \d+\.\d\d [AP]M\)\.md$/);
	assert.match(versionName('Makefile', 0), /^Makefile \(.+\)$/);
});
