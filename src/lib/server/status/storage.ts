/**
 * What fills the rig's disks (/status/storage). Measured on the rig as root, a few times a day
 * (~/nixos/modules/rig/rig_storage.py: btrfs blocks counted once, so compression and snapshots come
 * out right); the forecasts come from the readings kept here (history.ts).
 */
import { readFile } from 'node:fs/promises';
import { env, services } from '../platform/services.ts';
import { forecast } from './history.ts';
import { readLaptopCopy, type LaptopCopy } from './laptopCopy.ts';

export interface StorageArea {
	label: string;
	path?: string;
	bytes: number;
	inside: Array<{ name: string; bytes: number }>;
}
export interface StoragePart {
	name: string;
	label: string;
	fs: string;
	size: number;
	mount: string | null;
	/** The other half of a file system over two partitions. */
	part_of?: string;
	total?: number;
	used?: number;
	free?: number;
	areas?: StorageArea[];
}
export interface StorageReport {
	at: number;
	took_s: number;
	disks: Array<{ name: string; model: string; size: number; parts: StoragePart[] }>;
	snapshots: Array<{ label: string; count: number; kept: string; bytes: number }>;
	biggest: Array<{ path: string; bytes: number }>;
	leftovers: Array<{ path: string; why: string; bytes: number }>;
	/** Older versions of the system that can still be started. */
	generations: number;
}
export interface DiskTrend {
	perDay: number;
	daysLeft: number | null;
}

/** Where the readings watch each of rig_storage.py's file systems (rig_status.py: RIG_STATUS_DISKS). */
const WATCHED: Record<string, string> = { '/': '/', '/srv/hdd': '/var/lib/peckhamr/files' };

export async function readStorage(now = Date.now()): Promise<{ report: StorageReport | null; trends: Record<string, DiskTrend | null>; laptop: LaptopCopy | null }> {
	const file = env('RIG_STORAGE_FILE') || '/run/rig-status/storage.json';
	const report = await readFile(file, 'utf8').then((s) => JSON.parse(s) as StorageReport, () => null);
	const db = services().site;
	const trends: Record<string, DiskTrend | null> = {};
	for (const part of report?.disks.flatMap((d) => d.parts) ?? []) {
		const watched = part.mount && WATCHED[part.mount];
		if (!watched) continue;
		trends[part.mount!] = await forecast(db, watched, part.free ?? 0, now);
	}
	return { report, trends, laptop: await readLaptopCopy(db) };
}
