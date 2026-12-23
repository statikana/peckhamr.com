/**
 * How much more Cosmo can hold: the free space on its disk, minus a reserve that always stays free
 * (5% of the disk, at least 2 GB). One rule for share-link uploads, the owner's own uploads and
 * copies from the rig.
 */
const GB = 1024 ** 3;

export interface HasCapacity {
	capacity?(): Promise<{ total: number; free: number }>;
}

export async function driveRoom(bucket: HasCapacity): Promise<number> {
	// Only in-memory test buckets have no disk behind them.
	if (!bucket.capacity) return Number.MAX_SAFE_INTEGER;
	const { total, free } = await bucket.capacity();
	return Math.max(0, free - Math.max(2 * GB, total * 0.05));
}
