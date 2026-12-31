/** What the server says while it gets a recipe: how far it is, then the recipe and how it was found, or why there is none. */
import type { Recipe } from './recipe.ts';

/** data: in the page for search engines. text: under the page's headings. model: found by the rig's AI. */
export type By = 'data' | 'text' | 'model';
export type Stage = 'page' | 'archive' | 'model';

export interface Reading {
	recipe: Recipe;
	by: By;
	/** The day of the Internet Archive's copy, if it came from there. */
	copy?: string;
}
export type News = { stage: Stage } | { reading: Reading } | { error: string; paste?: boolean } | { waiting: true };

export const STAGES: Record<Stage, string> = {
	page: 'Getting the page…',
	archive: 'Looking for a copy in the Internet Archive…',
	model: 'The rig’s AI is looking for the recipe…'
};

export function foundBy({ by, copy }: Reading, pasted: boolean): string {
	const where = pasted ? 'the text you pasted' : copy ? `the Internet Archive’s copy of ${copy}` : 'the page';
	if (by === 'data') return `From ${where}, as the site gives it to search engines.`;
	if (by === 'text') return `From ${where}, by its headings. Check that nothing is missing.`;
	return `Found in ${where} by the rig’s AI. Every line is from the text, but check that none is missing.`;
}
