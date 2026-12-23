import fs from 'node:fs';
import path from 'node:path';

const MAGIC_DIR = path.resolve(import.meta.dirname, '..');
const TABLE_DIR = path.join(MAGIC_DIR, 'table');

/**
 * Every source file of the game table, for tests that keep card rules out of the UI. `status.ts` is
 * left out: it names keywords on purpose, to label the badges the board view model has worked out.
 */
export const TABLE_UI_FILES: readonly string[] = fs
	.readdirSync(TABLE_DIR)
	.filter((f) => /\.(ts|svelte)$/.test(f) && !f.endsWith('.test.ts') && f !== 'status.ts')
	.map((f) => path.join(TABLE_DIR, f));

/** Script and markup of a UI file: styles, inline transforms, Escape keys and CSS.escape aren't card keywords. */
export function uiCode(file: string): string {
	return fs
		.readFileSync(file, 'utf8')
		.replace(/<style>[\s\S]*<\/style>/, '')
		.replace(/style:transform|\bCSS\.escape\b|\.key === 'Escape'/g, '');
}

export function tableFile(name: string): string {
	return path.join(TABLE_DIR, name);
}
