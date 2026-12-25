import assert from 'node:assert/strict';
import { test } from 'node:test';
import { POST } from '../../../routes/notes/api/+server.ts';
import { replaceServices } from '../platform/services.ts';
import { openSqlite } from '../platform/sqlite.ts';
import { isRunner, isSearcher, resolveAuth, RUNNER_SCOPE, SEARCH_SCOPE } from './auth.ts';
import { addOwnerToken } from './testToken.ts';

test('a token for one thing opens that and nothing else', async () => {
	const site = openSqlite(':memory:', { migrate: ['auth', 'drive'] });
	const index = openSqlite(':memory:', { migrate: ['index'] });
	replaceServices({ site, index, files: {} as FileStore, env: { OLLAMA_URL: 'http://127.0.0.1:1' } });
	const [all, jobs, search] = [await addOwnerToken(site, 'pk_all_00000000'), await addOwnerToken(site, 'pk_jobs_0000000', RUNNER_SCOPE), await addOwnerToken(site, 'pk_search_00000', SEARCH_SCOPE)];
	const as = (key: string, body?: unknown) =>
		new Request('https://peckhamr.com/notes/api', { method: 'POST', headers: { 'X-Auth-Key': key, ...(body ? { 'Content-Type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined });

	const may = async (key: string) => [!!(await resolveAuth(as(key)))?.isOwner, await isRunner(as(key)), await isSearcher(as(key))];
	assert.deepEqual(await may(all), [true, false, false]);
	assert.deepEqual(await may(jobs), [false, true, false]);
	assert.deepEqual(await may(search), [false, false, true]);

	const call = async (key: string, body: Record<string, unknown>) => (await (POST as unknown as (e: { request: Request }) => Promise<Response>)({ request: as(key, body) })).status;
	const look = { action: 'passages', question: 'photons' };
	assert.deepEqual([await call(all, look), await call(search, look), await call(jobs, look), await call('pk_nobody_00000', look)], [200, 200, 401, 401]);
	for (const action of ['ask', 'delete_upload', 'recording_batch', '']) assert.equal(await call(search, { action, question: 'photons' }), 401, action);
	site.close();
	index.close();
});
