import type { Units } from '../../../lib/recipes/measure.ts';
import { ownerPage } from '../../../lib/server/auth/ownerPage.ts';
import { keptFrom, keptRecipe, keptRecipes } from '../../../lib/server/recipes/kept.ts';
import type { PageServerLoad } from './$types';

/** ?id= a kept one, ?from= a link to get (?again=1: though it's kept), ?text= pasted, on this device only. Else the list. */
export const load: PageServerLoad = async ({ url, request, cookies, setHeaders }) => {
	const get = (name: string) => url.searchParams.get(name) ?? '';
	const units = cookies.get('recipe_units');
	const shared = { units: (units === 'cups' || units === 'grams' ? units : 'written') as Units, from: get('from'), text: get('text'), again: !!get('again') };
	return ownerPage(request, setHeaders, url.pathname + url.search, async () => {
		if (shared.text) return { ...shared, kept: null, list: null, gone: false };
		const id = get('id') || (shared.from && !shared.again && (await keptFrom(shared.from))) || '';
		const kept = id ? await keptRecipe(id) : null;
		return { ...shared, kept, gone: !!get('id') && !kept, list: kept || (shared.from && !get('id')) ? null : await keptRecipes() };
	});
};
