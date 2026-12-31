/** Folder id -> "Lectures/EECS 498", from drive_folders. */
export async function folderPaths(db: Database): Promise<Map<string, string>> {
	const rows = (await db.prepare('SELECT id, parent_id, name FROM drive_folders WHERE trashed_at = 0').all<{ id: string; parent_id: string; name: string }>()).results;
	const byId = new Map(rows.map((r) => [r.id, r]));
	const out = new Map<string, string>();
	const pathOf = (id: string, depth = 0): string => {
		if (!id || depth > 50) return '';
		if (out.has(id)) return out.get(id)!;
		const f = byId.get(id);
		const p = f ? [pathOf(f.parent_id, depth + 1), f.name].filter(Boolean).join('/') : '';
		out.set(id, p);
		return p;
	};
	for (const r of rows) pathOf(r.id);
	return out;
}

/** A folder and every one below it. UNION (not UNION ALL) stops at a loop. */
export async function withSubfolders(db: Database, ownerId: string, id: string): Promise<string[]> {
	const res = await db
		.prepare(
			`WITH RECURSIVE t(id) AS (
			   SELECT ?1 UNION SELECT f.id FROM drive_folders f JOIN t ON f.parent_id = t.id WHERE f.owner_id = ?2
			 ) SELECT id FROM t`
		)
		.bind(id, ownerId)
		.all<{ id: string }>();
	return res.results.map((r) => r.id);
}
