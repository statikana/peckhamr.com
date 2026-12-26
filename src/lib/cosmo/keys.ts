/** Client-side shapes and wording for Cosmo access keys (see lib/server/cosmo/keys.ts). */

import { publicOrigin } from '../doors.ts';

export type Scope = 'none' | 'own' | 'all';

export interface KeyRow {
	token: string;
	target_type: 'folder' | 'file';
	target_id: string;
	target_name: string;
	target_ok: boolean;
	label: string;
	can_view: Scope;
	can_add: number;
	can_edit: Scope;
	can_delete: Scope;
	can_convert: number;
	can_tex: number;
	max_files: number;
	max_file_bytes: number;
	expires_at: number;
	files_used: number;
	bytes_uploaded: number;
	download_count: number;
	in_progress: number;
	remaining: number | null;
	status: 'active' | 'expired' | 'full';
	created_at: number;
}

export interface KeyTarget {
	type: 'folder' | 'file';
	/** Folder id ('' = My Drive) or file id. */
	id: string;
	name: string;
}

export type Preset = 'view' | 'upload' | 'upload_view' | 'collab' | 'tex_api' | 'studio_api';

/** Which quick setups a dialog offers: file links (Cosmo), tool keys (Studio / TeX API), or both. */
export type PresetGroup = 'files' | 'tools';

export interface PermState {
	view: Scope;
	add: boolean;
	edit: Scope;
	del: Scope;
	convert: boolean;
	tex: boolean;
}

const NO_FILES = { view: 'none', add: false, edit: 'none', del: 'none' } as const;

export const PRESETS: Record<Preset, { label: string; hint: string; group: PresetGroup; perms: PermState }> = {
	view: { label: 'View', hint: 'See and download', group: 'files', perms: { view: 'all', add: false, edit: 'none', del: 'none', convert: false, tex: false } },
	upload: { label: 'Upload', hint: 'Send files, fix their own', group: 'files', perms: { view: 'none', add: true, edit: 'own', del: 'own', convert: false, tex: false } },
	upload_view: { label: 'Upload + see own', hint: 'Send files and see what was sent', group: 'files', perms: { view: 'own', add: true, edit: 'own', del: 'own', convert: false, tex: false } },
	collab: { label: 'Full access', hint: 'View, add, edit and delete anything', group: 'files', perms: { view: 'all', add: true, edit: 'all', del: 'all', convert: false, tex: false } },
	tex_api: { label: 'TeX API', hint: 'Compile .tex / .zip to PDF on the rig', group: 'tools', perms: { ...NO_FILES, convert: false, tex: true } },
	studio_api: { label: 'Studio API', hint: 'Convert, transcribe, OCR, and TeX', group: 'tools', perms: { ...NO_FILES, convert: true, tex: true } }
};

export function matchPreset(p: PermState, type: 'folder' | 'file'): Preset | null {
	for (const [name, def] of Object.entries(PRESETS) as Array<[Preset, (typeof PRESETS)[Preset]]>) {
		if (type === 'file' && def.perms.add) continue;
		const d = def.perms;
		if (d.view === p.view && d.add === p.add && d.edit === p.edit && d.del === p.del && d.convert === p.convert && d.tex === p.tex) return name;
	}
	return null;
}

export function keyUrl(token: string): string {
	return `${publicOrigin()}/cosmo/k/${token}`;
}

export function fmtSize(bytes: number): string {
	const mb = bytes / (1024 * 1024);
	return mb >= 1024 ? `${+(mb / 1024).toFixed(1)} GB` : `${Math.round(mb)} MB`;
}

function scopeWord(s: Scope, verb: string): string {
	return s === 'all' ? `${verb} all` : `${verb} own`;
}

/** "View all · Add 3 of 5, ≤ 100 MB · Edit own · Delete own" */
export function permSummary(
	k: Pick<KeyRow, 'can_view' | 'can_add' | 'can_edit' | 'can_delete' | 'max_files' | 'max_file_bytes' | 'files_used'> & { can_convert?: number; can_tex?: number }
): string {
	const parts: string[] = [];
	if (k.can_view !== 'none') parts.push(scopeWord(k.can_view, 'View'));
	if (k.can_add) {
		const count = k.max_files ? `${k.files_used} of ${k.max_files}` : `${k.files_used} added`;
		parts.push(`Add (${count}, ≤ ${fmtSize(k.max_file_bytes)})`);
	}
	if (k.can_edit !== 'none') parts.push(scopeWord(k.can_edit, 'Edit'));
	if (k.can_delete !== 'none') parts.push(scopeWord(k.can_delete, 'Delete'));
	if (k.can_convert) parts.push('Studio');
	if (k.can_tex) parts.push('TeX');
	return parts.join(' · ');
}

/** Short tag for a list row. */
export function keyKind(k: Pick<KeyRow, 'can_view' | 'can_add' | 'can_edit' | 'can_delete'> & { can_convert?: number; can_tex?: number }): 'VIEW' | 'IN' | 'KEY' {
	const tools = !!k.can_convert || !!k.can_tex;
	if (k.can_add && k.can_view === 'none' && !tools) return 'IN';
	if (k.can_view !== 'none' && !k.can_add && k.can_edit === 'none' && k.can_delete === 'none' && !tools) return 'VIEW';
	return 'KEY';
}

/** Tool keys (Studio / TeX API) versus links for files in Cosmo, for grouping on /keys. */
export function isToolKey(k: Pick<KeyRow, 'can_view' | 'can_add' | 'can_edit' | 'can_delete'> & { can_convert?: number; can_tex?: number }): boolean {
	const files = k.can_view !== 'none' || !!k.can_add || k.can_edit !== 'none' || k.can_delete !== 'none';
	return !files && (!!k.can_convert || !!k.can_tex);
}
