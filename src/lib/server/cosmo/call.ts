/** What every action of Cosmo's API gets, and the few things they share. The route checks who is asking. */
import type { CosmoTree } from '../node/cosmoTree.ts';
import { KeyError } from '../driveKeys.ts';
import { jsonResponse } from '../http.ts';

export interface Call {
	db: Database;
	files: FileStore;
	tree: CosmoTree;
	ownerId: string;
	now: number;
	url: URL;
	request: Request;
	/** The JSON of a POST; empty for anything else. */
	body: Record<string, any>;
}

export type Action = (call: Call) => Promise<Response>;

export const ok = (data: Record<string, unknown> = {}) => jsonResponse({ ok: true, ...data });
export const no = (error: string, status = 400) => jsonResponse({ ok: false, error }, status);

/** Answers a KeyError (a refusal with a reason) with its message; anything else is a real failure. */
export async function refusals(work: () => Promise<Response>): Promise<Response> {
	try {
		return await work();
	} catch (err) {
		if (err instanceof KeyError) return no(err.message, err.status);
		throw err;
	}
}

export function cleanName(raw: string, fallback = 'Untitled'): string {
	const clean = raw
		.replace(/[\x00-\x1f/\\]/g, ' ')
		.replace(/\s+/g, ' ')
		.trim()
		.slice(0, 180);
	return clean || fallback;
}

export const isFolder = (body: Call['body']) => body.target_type === 'folder';
