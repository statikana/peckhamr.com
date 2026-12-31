import assert from 'node:assert/strict';
import { addOwnerToken } from '../../auth/testToken.ts';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { GET, POST, PUT } from '../../../../routes/cosmo/api/+server.ts';
import { POST as STUDIO } from '../../../../routes/studio/api/+server.ts';
import { sha256Hex } from '../../platform/crypto.ts';
import { claimJob, completeJob } from '../../runner/queue.ts';
import { fileSource, replacePassages } from '../../search/store.ts';
import { readZip } from '../../search/zip.ts';
import { ensureOwnerSeed, OWNER_USER_ID } from '../../auth/auth.ts';
import { keepFileText } from '../rows.ts';
import { CosmoStore, CosmoTree } from '../tree.ts';
import { replaceServices, services } from '../../platform/services.ts';
import { openSqlite } from '../../platform/sqlite.ts';

const KEY = 'pk_owner_key_for_tests';
const auth = { 'X-Auth-Key': KEY };

async function cosmo(t: { after(fn: () => void): void }) {
	const dir = mkdtempSync(join(tmpdir(), 'cosmo-api-'));
	const root = join(dir, 'cosmo');
	const site = openSqlite(':memory:', { migrate: ['auth', 'drive'] });
	const index = openSqlite(':memory:', { migrate: ['index'] });
	const drive = site;
	const users = site;
	const files = new CosmoStore(join(dir, 'files'), root);
	const tree = new CosmoTree(root, drive, files, OWNER_USER_ID);
	await ensureOwnerSeed(users);
	replaceServices({ site, index, files, cosmo: tree });
	await addOwnerToken(site, KEY);
	t.after(() => {
		for (const db of [site, index]) db.close();
		rmSync(dir, { recursive: true });
	});
	const send = (handler: unknown, query: string, init: RequestInit = {}) => {
		const url = new URL(`https://peckhamr.com/cosmo/api${query}`);
		const headers = new Headers(init.headers);
		if (typeof init.body === 'string') headers.set('content-length', String(Buffer.byteLength(init.body)));
		return (handler as (e: unknown) => Promise<Response>)({ url, request: new Request(url, { ...init, headers }) });
	};
	return {
		root,
		get: (query: string, headers: Record<string, string> = auth) => send(GET, query, { headers }),
		list: async (query = '') => (await (await send(GET, `?action=list${query}`, { headers: auth })).json()) as any,
		do: async (action: string, body: Record<string, unknown> = {}) => {
			const res = await send(POST, '', { method: 'POST', headers: { ...auth, 'content-type': 'application/json' }, body: JSON.stringify({ action, ...body }) });
			return { status: res.status, ...((await res.json()) as any) };
		},
		upload: async (name: string, text: string, headers: Record<string, string> = {}) =>
			(await (await send(POST, '', { method: 'POST', headers: { ...auth, 'content-type': 'text/plain', 'x-filename': encodeURIComponent(name), ...headers }, body: text })).json()) as any,
		post: (init: RequestInit) => send(POST, '', { method: 'POST', ...init }),
		put: (query: string, init: RequestInit) => send(PUT, query, { method: 'PUT', ...init })
	};
}

test('a file’s life: up, found, replaced, moved, trashed, back, gone', async (t) => {
	const c = await cosmo(t);
	const folder = (await c.do('create_folder', { name: 'Class/notes' })).folder;
	assert.equal(folder.name, 'Class notes');
	const file = await c.upload('week 1.txt', 'first', { 'x-folder-id': folder.id });
	assert.equal(readFileSync(join(c.root, 'Class notes/week 1.txt'), 'utf8'), 'first');

	const inside = await c.list(`&folder_id=${folder.id}`);
	assert.deepEqual([inside.files.length, inside.breadcrumbs], [1, [{ id: folder.id, name: 'Class notes' }]]);
	assert.deepEqual(Object.values((await c.list()).folders[0].contents.kinds), [1]);
	assert.equal(await (await c.get(`?action=download&id=${file.id}`)).text(), 'first');
	assert.equal(((await (await c.get(`?action=locate&id=${file.id}`)).json()) as any).folder_id, folder.id);

	const again = await c.upload('ignored', 'second', { 'x-replace-id': file.id });
	assert.deepEqual([again.id, again.name, again.replaced], [file.id, 'week 1.txt', true]);
	assert.equal(await (await c.get(`?action=download&id=${file.id}`)).text(), 'second');

	// What the rig has read in it (search/documents.ts).
	const index = services().index;
	await index.batch(await replacePassages(index, fileSource(file.id), [{ kind: 'pdf', title: 'week 1.txt', course: '', place: 'p. 3', at: 3, body: 'Here the word photon appears, and squeezing' }]));
	const hit = (await c.list('&q=PHOTONS sque')).files[0];
	assert.deepEqual([hit.id, hit.match_place, hit.match_at], [file.id, 'p. 3', 3]);
	assert.match(hit.match_snippet, /photon appears/);
	assert.equal((await c.list('&q=txt week')).files[0].name, 'week 1.txt', 'words of a name in any order');
	assert.deepEqual((await c.list('&q=nowhere')).files, []);
	assert.deepEqual((await c.list('&q=100%25')).files, [], 'a % is a %');

	await c.do('rename', { target_type: 'file', id: file.id, name: 'one.txt' });
	await c.do('move', { target_type: 'file', id: file.id, target_folder_id: '' });
	assert.equal(readFileSync(join(c.root, 'one.txt'), 'utf8'), 'second');
	await c.do('star', { target_type: 'file', id: file.id, starred: true });
	assert.equal((await c.list('&view=starred')).files[0].name, 'one.txt');

	await c.do('trash', { target_type: 'file', id: file.id });
	assert.equal((await c.list()).files.length, 0);
	assert.equal((await c.list('&view=trash')).files.length, 1);
	await c.do('restore', { target_type: 'file', id: file.id });
	assert.equal((await c.list()).files.length, 1);
	await c.do('delete_forever', { target_type: 'file', id: file.id });
	assert.equal(existsSync(join(c.root, 'one.txt')), false);
	assert.equal((await c.get(`?action=download&id=${file.id}`)).status, 404);
});

test('folders move, are trashed and emptied with all they hold, and never into themselves', async (t) => {
	const c = await cosmo(t);
	const make = async (name: string, parent_id = '') => (await c.do('create_folder', { name, parent_id })).folder.id as string;
	const a = await make('A');
	const b = await make('B', a);
	const keep = await c.upload('keep.txt', 'k');
	await c.upload('deep.txt', 'd', { 'x-folder-id': b });
	assert.equal((await c.do('move', { target_type: 'folder', id: a, target_folder_id: b })).status, 400);
	assert.equal((await c.do('move', { target_type: 'folder', id: a, target_folder_id: a })).status, 400);

	await c.do('trash', { target_type: 'folder', id: a });
	assert.equal((await c.list()).folders.length, 0);
	// B comes back by itself, at the top, since A is still in the trash.
	await c.do('restore', { target_type: 'folder', id: b });
	assert.deepEqual((await c.list()).folders.map((f: any) => f.name), ['B']);
	await c.do('trash', { target_type: 'folder', id: b });
	assert.equal((await c.do('empty_trash')).emptied, 1);
	assert.deepEqual([existsSync(join(c.root, 'A')), existsSync(join(c.root, 'B'))], [false, false]);
	assert.equal(await (await c.get(`?action=download&id=${keep.id}`)).text(), 'k');
});

test('no id never means everything', async (t) => {
	const c = await cosmo(t);
	await c.upload('a.txt', 'a');
	for (const action of ['rename', 'move', 'star', 'trash', 'restore', 'delete_forever']) {
		for (const id of [undefined, '', '  ']) assert.equal((await c.do(action, { target_type: 'folder', id })).status, 400, `${action} ${id}`);
	}
	assert.equal((await c.list()).files.length, 1);
	assert.equal((await c.do('toString')).status, 400);
});

test('a form upload, and a big file in parts', async (t) => {
	const c = await cosmo(t);
	const form = new FormData();
	form.append('file', new File(['x'], 'x.md', { type: 'text/markdown' }));
	form.append('folder_name', 'Shortcuts');
	const res = (await (await c.post({ headers: auth, body: form })).json()) as any;
	assert.equal(res.files[0].mime_type, 'text/markdown');
	assert.equal(existsSync(join(c.root, 'Shortcuts/x.md')), true);

	const start = await c.do('upload_start', { name: 'big.bin', mime: 'text/plain', size: 5 });
	const part = await c.put(`?action=upload_part&file_id=${start.file_id}&part=1`, { headers: { ...auth, 'content-type': 'application/octet-stream', 'content-length': '5' }, body: 'hello' });
	assert.equal(part.status, 200);
	const sent = (await part.json()) as any;
	const done = await c.do('upload_complete', { file_id: start.file_id, parts: [{ part_number: 1, etag: sent.etag }] });
	assert.equal(done.status, 200, done.error);
	assert.equal(readFileSync(join(c.root, 'big.bin'), 'utf8'), 'hello');
});

test('strangers get nothing but what a job’s id opens', async (t) => {
	const c = await cosmo(t);
	const file = await c.upload('secret.txt', 's');
	for (const q of ['', '?action=list', `?action=download&id=${file.id}`, `?action=zip&id=${file.id}`, '?action=keys', '?action=clipboard', '?action=asks', '?action=ask&id=0123456789abcdef', '?action=ask_about&about=notes', '?action=ask_photo&id=0123456789abcdef&n=1', '?action=nonsense']) {
		assert.equal((await c.get(q, {})).status, 401, q);
	}
	const json = { 'content-type': 'application/json' };
	for (const action of ['trash', 'empty_trash', 'create_key', 'clipboard', 'push_subscribe', 'runner_claim', 'upload_start', 'ask', 'ask_again', 'ask_stop', 'ask_delete', '']) {
		assert.equal((await c.post({ headers: json, body: JSON.stringify({ action, id: file.id }) })).status, 401, action);
	}
	assert.equal((await c.post({ headers: { 'content-type': 'text/plain' }, body: 'x' })).status, 401);
	assert.equal((await c.put('?action=runner_output&id=x', { headers: json, body: 'x' })).status, 401);
	assert.equal((await c.put('?action=upload_part', { headers: json, body: 'x' })).status, 401);
	assert.equal((await c.get('?action=device_status', {})).status, 200);
	assert.equal((await c.get('?action=studio_job&id=guess', {})).status, 404);
	assert.equal((await c.list()).files.length, 1);
});

test('links and the clipboard', async (t) => {
	const c = await cosmo(t);
	const file = await c.upload('a.txt', 'a');
	const key = await c.do('create_key', { target_type: 'file', target_id: file.id, view: 'all' });
	assert.equal(key.status, 200, key.error);
	const { keys } = (await (await c.get('?action=keys')).json()) as any;
	assert.equal(keys.length, 1);
	assert.equal((await c.do('revoke_key', { token: keys[0].token })).revoked, keys[0].token);
	assert.equal((await c.do('update_key', { token: 'nope' })).status >= 400, true);
	await c.do('clipboard', { text: 'copied', source: 'test' });
	assert.equal((await c.list()).clipboard.text, 'copied');
});

test('a document in Cosmo: saved only over what its editor saw, built with its figures, one PDF however often', async (t) => {
	const c = await cosmo(t);
	replaceServices({ ...services(), env: { RUNNER_SECRET: 'secret' } });
	const { site, files, cosmo: tree } = services();
	const folder = (await c.do('create_folder', { name: 'Homework' })).id ?? (await c.list()).folders[0].id;
	const up = (name: string, text: string) => c.upload(name, text, { 'x-folder-id': folder });
	const tex = await up('hw1.tex', 'one \\includegraphics{plot}');
	await up('plot.png', 'a picture');
	await up('unrelated.pdf', 'something else');

	const save = async (text: string, saw: string) => {
		const res = await c.post({ headers: { ...auth, 'content-type': 'application/x-tex', 'x-replace-id': tex.id, 'x-if-sha256': await sha256Hex(saw) }, body: text });
		return res.status;
	};
	assert.equal(await save('two \\includegraphics{plot}', 'one \\includegraphics{plot}'), 200);
	assert.equal(await save('three', 'one \\includegraphics{plot}'), 409, 'somebody saved in between');
	const path = join(c.root, 'Homework/hw1.tex');
	assert.equal(readFileSync(path, 'utf8'), 'two \\includegraphics{plot}');

	const build = async (pdf: string) => {
		const url = new URL(`https://peckhamr.com/studio/api?op=tex&file=${tex.id}&save=1&folder_id=${folder}`);
		const queued = await (await (STUDIO as unknown as (e: { url: URL; request: Request }) => Promise<Response>)({ url, request: new Request(url, { method: 'POST', headers: { ...auth, 'content-type': 'application/octet-stream', 'content-length': '5' }, body: 'cosmo' }) })).json();
		assert.equal(queued.ok, true, JSON.stringify(queued));
		const claimed = (await claimJob(site, 'rig', ['tex'], Date.now()))!;
		assert.deepEqual([claimed.job.id, claimed.ticket.options], [queued.job.id, { engine: 'pdflatex', main: 'hw1.tex', project: 'zip' }]);
		const zip = readZip(Buffer.from(await (await files.get(`studio-jobs/${queued.job.id}/in`))!.arrayBuffer()));
		assert.deepEqual([...zip.keys()], ['hw1.tex', 'plot.png']);
		await files.put(`studio-jobs/${queued.job.id}/out`, new TextEncoder().encode(pdf));
		await completeJob(site, files, queued.job.id, 'rig', { name: 'hw1.pdf', mime: 'application/pdf' }, {}, Date.now());
		await tree.sync();
	};
	await build('first');
	await build('second');
	const list = await c.list(`&folder_id=${folder}`);
	assert.deepEqual(list.files.map((f: { name: string }) => f.name).sort(), ['hw1.pdf', 'hw1.tex', 'plot.png', 'unrelated.pdf']);
	assert.equal(readFileSync(join(c.root, 'Homework/hw1.pdf'), 'utf8'), 'second');
});

test('what the blog’s editor sends: a new file in Blog, a save against what it saw, a name from the title', async (t) => {
	const c = await cosmo(t);
	const file = await c.upload('Untitled.md', 'one', { 'x-folder-name': 'Blog', 'content-type': 'text/markdown' });
	const picture = await c.upload('drone-1.jpg', 'jpg', { 'x-folder-name': 'Blog', 'content-type': 'image/jpeg' });
	assert.equal(picture.folder_id ?? picture.files?.[0].folder_id, file.folder_id, 'the same folder both times');
	const save = (text: string, seen: string) => c.upload('', text, { 'content-type': 'text/markdown', 'x-replace-id': file.id, 'x-if-sha256': seen });
	assert.equal((await save('two', await sha256Hex('one'))).ok, true);
	assert.match((await save('three', await sha256Hex('one'))).error, /^It changed/);
	assert.equal((await c.do('rename', { id: file.id, name: 'First flight.md' })).ok, true);
	assert.equal(readFileSync(join(c.root, 'Blog/First flight.md'), 'utf8'), 'two');
	assert.equal(existsSync(join(c.root, 'Blog/Untitled.md')), false);
});

test('a recording’s words come with their times, for the owner only', async (t) => {
	const c = await cosmo(t);
	const file = await c.upload('talk.mp3', 'sound');
	const ask = async () => (await (await c.get(`?action=transcript&id=${file.id}`)).json()) as any;
	assert.deepEqual(await ask(), { ok: true, cues: [], text: '' });
	await keepFileText(services().site, { id: file.id, ownerId: OWNER_USER_ID, source: 'transcript', text: 'Hi. Bye.', cues: '[[1,"Hi."],[4,"Bye."]]' }, 1).run();
	assert.deepEqual(await ask(), { ok: true, cues: [[1, 'Hi.'], [4, 'Bye.']], text: 'Hi. Bye.' });
	assert.equal((await c.get(`?action=transcript&id=${file.id}`, {})).status, 401);
});

test('where a recording was left stays with the file, and the last one to play it counts', async (t) => {
	const c = await cosmo(t);
	const { id } = await c.upload('Lecture 1.mp4', 'film');
	const read = async () => ((await (await c.get(`?action=place&id=${id}`)).json()) as any).place;
	const left = (position: number, ago = 0) => c.do('place', { id, position, length: 4700, ago });
	assert.equal(await read(), null);
	assert.equal((await c.list()).files[0].place, undefined);
	assert.equal((await left(1390)).place.position, 1390);
	assert.equal((await left(700, 60_000)).place.position, 1390, 'a phone had no connection for a minute');
	await c.do('rename', { target_type: 'file', id, name: 'Qumodes.mp4' });
	const { place } = (await c.list()).files[0];
	assert.deepEqual([place.position, place.length, place.off], [1390, 4700, false]);

	await c.do('place_off', { id });
	assert.equal((await read()).off, true);
	await c.do('place_off', { id, off: false });
	assert.equal((await read()).off, false);
	await c.do('place_off', { id });
	assert.equal((await left(1400)).place.off, false, 'played again');

	for (const bad of [{ position: -1 }, { position: '5' }, { length: null }, { ago: undefined }]) assert.equal((await c.do('place', { id, position: 1, length: 2, ago: 0, ...bad })).status, 400, JSON.stringify(bad));
	assert.equal((await c.do('place', { id: '', position: 1, length: 2, ago: 0 })).status, 400);
	assert.equal((await c.do('place', { id: 'fil_gone', position: 1, length: 2, ago: 0 })).place, null);
	assert.equal((await c.get(`?action=place&id=${id}`, {})).status, 401);
	await c.do('delete_forever', { target_type: 'file', id });
	assert.equal(await read(), null);
});

test('Ask: only a photo is taken as one, it’s served as what it is, and an answer comes as lines', async (t) => {
	const c = await cosmo(t);
	replaceServices({ ...services(), env: { OLLAMA_URL: 'http://127.0.0.1:1' } });
	const id = '0123456789abcdef';
	const photo = (bytes: string | Buffer) => c.do('ask', { id, n: 1, question: '', photo: Buffer.from(bytes).toString('base64') });
	assert.equal((await photo('<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"/>')).status, 415);
	assert.equal((await photo(Buffer.concat([Buffer.from('ffd8ff', 'hex'), Buffer.alloc(9 * 1024 ** 2)]))).status, 413);
	for (const bad of [{ id, n: 1, question: ' ' }, { id: '../../x', n: 1, question: 'x' }, { id, n: 0, question: 'x' }, { id, n: '1', question: 'x' }]) assert.equal((await c.do('ask', bad)).status, 400, JSON.stringify(bad));
	assert.equal((await c.get(`?action=ask&id=${id}`)).status, 404);

	const jpeg = Buffer.from('ffd8ff0102', 'hex');
	assert.equal((await photo(jpeg)).status, 200);
	const served = await c.get(`?action=ask_photo&id=${id}&n=1`);
	assert.deepEqual([served.headers.get('content-type'), served.headers.get('x-content-type-options'), Buffer.from(await served.arrayBuffer())], ['image/jpeg', 'nosniff', jpeg]);
	assert.equal((await c.get(`?action=ask_photo&id=${id}&n=2`)).status, 404);

	const lines = (await (await c.get(`?action=ask&id=${id}`)).text()).trim().split('\n').map((l) => JSON.parse(l));
	assert.equal(lines[0].turns[0].photo, 'image/jpeg');
	assert.match((lines[1] ?? lines[0].turns[0]).error, /paused while a game/);
	const { asks } = (await (await c.get('?action=asks&limit=3')).json()) as any;
	assert.deepEqual([asks.length, asks[0].title, asks[0].photo], [1, 'A photo', true]);

	const file = await c.upload('notes.txt', 'words');
	const about = (await (await c.get(`?action=ask_about&about=file:${file.id}`)).json()) as any;
	assert.deepEqual([about.name, about.soon, 'scope' in about], ['notes.txt', true, false]);
	await c.do('ask_delete', { id });
	assert.equal((await c.get(`?action=ask_photo&id=${id}&n=1`)).status, 404);
});
