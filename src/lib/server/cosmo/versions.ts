/**
 * Earlier versions of a file in Cosmo, out of its folder's snapshots: every hour for a day, every day
 * for a month (~/nixos/modules/rig/site/cosmo.nix). They're read like the rig's own disks, by the
 * rig-files process and only where requireRigAccess lets the owner in (routes/cosmo/rig/api).
 * A file is looked up where it is now, so one that was moved or renamed starts over.
 */
import type { RigSource } from '../rig/copy.ts';

/** Where the rig-files process sees them (nixos: files.nix). */
export const SNAPSHOTS = '/srv/cosmo-snapshots';
const NAME = /^@cosmo\.(\d{4})(\d\d)(\d\d)T(\d\d)(\d\d)$/;

export interface Version {
	/** The newest snapshot that has it. */
	snapshot: string;
	/** When it was written. */
	mtime: number;
	size: number;
}

/** "@cosmo.20261225T0300", nothing else: it becomes part of a path. */
export const isSnapshot = (name: string) => NAME.test(name);

export const pathIn = (snapshot: string, rel: string) => `${SNAPSHOTS}/${snapshot}/${rel}`;

/** What the file held before, newest first, without what it holds now. */
export async function versionsOf(rel: string, now: { size: number; mtime: number }, rig: Pick<RigSource, 'list' | 'info'>): Promise<Version[]> {
	const names = (await rig.list(SNAPSHOTS)).entries.map((e) => e.name).filter(isSnapshot).sort();
	const found = await Promise.all(
		names.map(async (snapshot) => {
			const at = await rig.info(pathIn(snapshot, rel)).catch(() => null); // not there yet, or not readable
			return at?.entry.type === 'file' ? { snapshot, mtime: Math.round(at.entry.mtime), size: at.entry.size } : null;
		})
	);
	const versions = new Map<string, Version>();
	for (const v of found) if (v) versions.set(`${v.size}:${v.mtime}`, v); // later snapshots of the same one win
	versions.delete(`${now.size}:${Math.round(now.mtime)}`);
	return [...versions.values()].sort((a, b) => b.mtime - a.mtime);
}

/** "plan.md" as it was -> "plan (Dec 24, 11.05 PM).md": colons aren't allowed in names everywhere. */
export function versionName(name: string, mtime: number): string {
	const when = new Date(mtime).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }).replace(':', '.').replace(/ /g, ' ');
	const dot = name.lastIndexOf('.');
	return dot > 0 ? `${name.slice(0, dot)} (${when})${name.slice(dot)}` : `${name} (${when})`;
}
