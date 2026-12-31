/** Walks the main pages in a real browser, before every deploy: `npm run build && npm run walk`. */
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { after, before, test } from 'node:test';
import type { Page } from 'playwright-core';
import { Ffmpeg } from '../../src/lib/studio/stack/media/testFfmpeg.ts';
import { startSite, type Site } from './site.ts';

let site: Site;
before(async () => void (site = await startSite()));
after(() => site?.stop());

const sees = (page: Page, text: string | RegExp) => page.getByText(text).first().waitFor({ timeout: 8000 });
const status = async (path: string) => (await fetch(site.url + path, { redirect: 'manual' })).status;

test('the public pages open, fit a phone and need nothing from elsewhere', async () => {
	for (const [path, text] of [
		['/', 'Ryan Peckham'],
		['/work/cosmo/', 'Cosmo'],
		['/resume/', /r.sum./i],
		['/blog/', 'It flew'],
		['/terminal/', /help/i],
		['/studio/', 'Studio'],
		['/tex/', 'TeX'],
		['/notes/', 'STATS']
	] as const) {
		const page = await site.open(path, { phone: true });
		await sees(page, text);
		const over = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
		assert.ok(over <= 1, `${path} is ${over}px wider than a phone`);
		await page.close();
	}
	assert.deepEqual(site.errors, []);
});

test('a post is public with its picture, a draft and its picture are not', async () => {
	const page = await site.open('/blog/first-flight/');
	await sees(page, 'Up it went.');
	assert.deepEqual([await status('/blog/picture/drone.png'), await status('/blog/picture/secret.png'), await status('/blog/idea/')], [200, 404, 404]);
	const mine = await site.open('/blog/', { owner: true });
	await sees(mine, 'Half an idea');
});

test('strangers read published notes only', async () => {
	assert.deepEqual([await status('/notes/?note=stats/mine.md'), await status('/notes/api?action=note&path=stats/mine.md'), await status('/notes/api?action=asset&path=stats/seen.png')], [404, 404, 200]);
	const page = await site.open('/notes/?note=stats/out.md');
	await sees(page, 'Bayes for all.');
	assert.equal(await page.getByText('My own note').count(), 0);
	const mine = await site.open('/cosmo/#notes=stats/mine.md', { owner: true });
	await sees(mine, 'Bayes is mine.');
});

test('the public site has nothing private, whatever it is asked and by whom', async () => {
	const all = (readdirSync(site.published, { recursive: true }) as string[]).filter((p) => /\.\w+$/.test(p) && !p.endsWith('/.cosmo') && !/\/\.(trash|incoming)$/.test(p)).sort();
	assert.deepEqual(all, ['cosmo/Blog/First flight.md', 'cosmo/Blog/drone.png', 'vault/classes/stats/out.md', 'vault/classes/stats/seen.png']);
	const signIn = (await (await site.open('/', { owner: true })).context().cookies()).map((c) => `${c.name}=${c.value}`).join('; ');
	const headers = { cookie: signIn, 'X-Peckhamr-Via': 'tailnet', 'Tailscale-User-Login': 'ryan@example.com' };
	const ask = (path: string) => fetch(site.publicUrl + path, { headers, redirect: 'manual' });
	assert.match(signIn, /peckhamr_session=/);
	for (const path of ['/notes/api?action=note&path=stats/mine.md', '/blog/idea/', '/blog/picture/secret.png']) assert.equal((await ask(path)).status, 404, path);
	assert.equal((await ask('/cosmo/api?action=list')).status, 401);
	assert.equal(((await (await ask('/notes/api?action=tree')).json()) as { notes: unknown[] }).notes.length, 1);
});

test('what is Ryan’s stays closed to strangers', async () => {
	for (const path of ['/cosmo/api?action=list', '/cosmo/rig/api?op=list&path=/', '/notes/api?action=uploads', '/studio/api']) assert.equal(await status(path), 401, path);
	for (const path of ['/status/', '/status/log/', '/status/storage/', '/status/map/', '/status/visitors/', '/status/runs/', '/blog/write/', '/cosmo/recipes/', '/cosmo/capture/']) assert.equal(await status(path), 302, path);
	const page = await site.open('/cosmo/');
	await sees(page, /sign in/i);
});

test('a recipe: from pasted text, in grams, for more people, kept, edited, deleted', async () => {
	const page = await site.open('/cosmo/recipes/', { owner: true, phone: true });
	await sees(page, 'Nothing kept yet');
	const text = 'Plain pancakes\nMy aunt made these on Sundays, for the 4 of us.\n2 cups all-purpose flour\n1 1/2 cups milk\n2 eggs\n1/2 tsp salt\nWhisk the flour with the milk, eggs and salt.\nBake thin ones in a hot pan, 2 minutes a side.';
	site.model = (asked) => {
		const lines = asked.messages[0].content.split('\n');
		const at = (words: string) => Number(lines.find((l) => l.includes(`: ${words}`))?.split(':')[0]);
		return JSON.stringify({ is_recipe: true, title: 'Plain pancakes', servings: '4', ingredient_lines: [at('2 cups'), at('1 1/2'), at('2 eggs'), at('1/2 tsp')], step_lines: [at('Whisk'), at('Bake')] });
	};
	await page.getByLabel('A link to a recipe, or its text').fill(text);
	await page.getByRole('button', { name: 'Get it' }).click();
	await sees(page, /Found in the text you pasted/);
	site.model = null;
	await page.reload();
	await sees(page, /Found in the text you pasted/);

	await page.getByRole('button', { name: 'Grams' }).click();
	await page.getByRole('button', { name: '2×' }).click();
	await page.getByRole('button', { name: '480 g', exact: true }).waitFor();
	await page.getByRole('checkbox', { name: /flour/ }).check();
	await page.getByRole('button', { name: 'Keep' }).click();
	await page.waitForURL(/\?id=/);
	// Still in grams, for twice as many, with the flour ticked off.
	await page.getByRole('button', { name: '480 g', exact: true }).waitFor();
	assert.ok(await page.getByRole('checkbox', { name: /flour/ }).isChecked());
	assert.ok((await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)) <= 1);

	await page.getByRole('button', { name: 'Edit' }).click();
	const box = page.getByLabel('The recipe as Markdown');
	await box.fill((await box.inputValue()).replace('2 eggs', '3 eggs'));
	await page.getByLabel('Name').fill('Sunday pancakes');
	await page.getByRole('button', { name: 'Save' }).click();
	await page.getByRole('heading', { name: 'Sunday pancakes' }).waitFor();
	await page.getByRole('link', { name: 'All recipes' }).click();
	await page.getByRole('link', { name: 'Sunday pancakes' }).click();
	await page.getByRole('checkbox', { name: '6 eggs' }).waitFor();
	await page.getByRole('button', { name: 'Delete' }).click();
	await page.locator('dialog').getByRole('button', { name: 'Delete' }).click();
	await sees(page, 'Nothing kept yet');
	await site.api('/cosmo/api', { action: 'empty_trash' });

	// A page can’t send the rig to itself.
	await page.goto(`${site.url}/cosmo/recipes/?from=${encodeURIComponent('http://127.0.0.1/')}`);
	await page.getByRole('alert').waitFor();
	assert.equal((await fetch(`${site.url}/cosmo/recipes/api`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{"action":"read"}' })).status, 403);
	await page.close();
});

test('a file in Cosmo: up, open, renamed, trashed', async () => {
	const page = await site.open('/cosmo/', { owner: true });
	await page.locator('main').getByText('Class', { exact: true }).click();
	await sees(page, 'plan.md');
	await page.locator('input[type=file]').first().setInputFiles({ name: 'hello.txt', mimeType: 'text/plain', buffer: Buffer.from('Hello from the walk') });
	await sees(page, 'Uploaded 1 file');
	await page.locator('main').getByText('hello.txt', { exact: true }).click();
	await sees(page, 'Hello from the walk');
	await page.getByLabel('Close preview').click();
	await page.getByLabel('Actions for hello.txt').click();
	await page.getByRole('menuitem', { name: 'Rename' }).click();
	await page.getByRole('textbox', { name: 'Name' }).fill('renamed.txt');
	await page.getByRole('button', { name: 'Rename' }).click();
	await page.locator('main').getByText('renamed.txt').waitFor();
	await page.getByLabel('Actions for renamed.txt').click();
	await page.getByRole('menuitem', { name: 'Move to the trash' }).click();
	await page.locator('main').getByText('renamed.txt').waitFor({ state: 'detached' });
	const trash = await site.api('/cosmo/api?action=list&view=trash');
	assert.deepEqual(trash.files.map((f: { name: string }) => f.name), ['renamed.txt']);
});

/** The Inbox, as the site tells it. */
const inbox = async (): Promise<Array<{ id: string; name: string; state: string; size_bytes: number }>> => (await site.api('/cosmo/api?action=captures')).files;
/** What this browser still holds. */
const held = (page: Page) =>
	page.evaluate(
		() =>
			new Promise<Array<{ state: string; pieces: number }>>((done) => {
				const asked = indexedDB.open('capture', 1);
				asked.onsuccess = () => (asked.result.transaction('captures').objectStore('captures').getAll().onsuccess = (e) => (asked.result.close(), done((e.target as IDBRequest).result)));
			})
	);
const until = async (what: string, so: () => Promise<boolean>) => {
	for (let i = 0; i < 100; i++) {
		if (await so()) return;
		await new Promise((r) => setTimeout(r, 200));
	}
	assert.fail(what);
};

test('Capture: a recording survives a crash, gets its words, and is named after them', async () => {
	const first = await site.open('/cosmo/capture/', { owner: true, phone: true, kept: true });
	const talk = (page: Page) => page.getByRole('button', { name: 'Talk', exact: true });
	await talk(first).dblclick();
	await first.getByRole('button', { name: 'Stop' }).waitFor(); // a double tap starts one, and doesn't end it
	await until('nothing was stored while it ran', async () => (await held(first))[0]?.pieces > 1);
	const context = first.context();
	await first.close(); // no goodbye: as in a crash

	const page = await context.newPage();
	await page.goto(`${site.url}/cosmo/capture/`);
	await page.getByText(/^\d{4}-\d\d-\d\d \d\d\.\d\d Recording\.m4a$/).waitFor();
	await until('it stayed in the browser', async () => (await held(page)).length === 0);
	const [file, ...more] = await inbox();
	assert.deepEqual([file.state, more.length], ['waiting', 0]);

	// The rig's turn.
	const rig = (action: string, body: object) => site.api('/cosmo/api', { action, runner: 'walk', ...body });
	const { job } = await rig('runner_claim', { types: ['transcribe'] });
	await page.evaluate((id) => fetch(`/cosmo/api?action=runner_output&runner=walk&id=${id}`, { method: 'PUT', headers: { 'Content-Type': 'text/plain' }, body: 'out' }), job.id);
	const said = 'So, um, ask about the readout noise.';
	await rig('runner_complete', { id: job.id, output_name: 'a.txt', output_mime: 'text/plain', summary: { transcript: said, srt: `1\n00:00:01,000 --> 00:00:03,000\n${said}\n` } });
	const name = page.getByText(/^\d{4}-\d\d-\d\d Ask about the readout noise\.m4a$/);
	await name.waitFor();
	await sees(page, said);

	await name.click();
	const [length, at] = await page.locator('audio').evaluate(async (a: HTMLAudioElement) => {
		if (!a.duration) await new Promise((r) => (a.onloadedmetadata = r));
		await new Promise((r) => ((a.onseeked = r), (a.currentTime = 2)));
		return [a.duration, a.currentTime];
	});
	assert.ok(length > 2 && length < 60 && at === 2, `${length} s, wound to ${at}`);

	await talk(page).click();
	await page.waitForTimeout(1500);
	await page.getByRole('button', { name: 'Stop' }).click();
	await until('the second one didn’t arrive', async () => (await inbox()).length === 2);
	await context.close();
	await site.rigAway();
});

test('Capture opens and takes things without a connection, and keeps nothing but itself', async () => {
	const page = await site.open('/cosmo/capture/', { owner: true, kept: true });
	const context = page.context();
	const kept = () => page.evaluate(async () => Promise.all((await caches.keys()).map(async (k) => [k, (await (await caches.open(k)).keys()).map((r) => new URL(r.url).pathname + new URL(r.url).search)] as const)));
	await until('the page wasn’t kept', async () => (await kept())[0]?.[1].includes('/cosmo/capture/'));
	const before = (await inbox()).length;

	await context.setOffline(true);
	await page.reload();
	const choosing = page.waitForEvent('filechooser');
	await page.getByRole('button', { name: 'File', exact: true }).click();
	await (await choosing).setFiles([{ name: 'handout.txt', mimeType: 'text/plain', buffer: Buffer.from('from offline') }]);
	await sees(page, /1 thing still on this device/);
	await sees(page, /There’s no connection/);
	await page.reload();
	await sees(page, /handout\.txt/);
	await context.setOffline(false);
	await until('it wasn’t sent when the connection came back', async () => (await inbox()).length === before + 1);
	await until('it stayed in the browser', async () => (await held(page)).length === 0);

	// Everything else that's private, with the worker there.
	const [{ id }] = await inbox();
	await page.evaluate((id) => Promise.all(['/cosmo/api?action=list', `/cosmo/api?action=download&id=${id}`, '/cosmo/', '/notes/'].map((p) => fetch(p).then((r) => r.text()))), id);
	for (const path of ['/cosmo/', '/status/', '/cosmo/capture/']) await page.goto(site.url + path);
	const [[name, addresses], ...others] = await kept();
	assert.deepEqual([name, others.length], ['capture', 0]);
	assert.deepEqual(addresses.filter((a) => !a.startsWith('/_app/immutable/')), ['/cosmo/capture/']);
	const html = await page.evaluate(async () => (await (await caches.match('/cosmo/capture/'))!.text()));
	assert.ok(!html.includes('handout'));
	await context.close();
});

test('an open preview stays still while the list refreshes', async () => {
	const page = await site.open('/', { owner: true });
	await page.clock.install();
	let downloads = 0;
	let lists = 0;
	page.on('request', (r) => {
		if (r.url().includes('action=download')) downloads++;
		if (r.url().includes('action=list')) lists++;
	});
	const { files } = await site.api('/cosmo/api?action=list&q=plan');
	await page.goto(`${site.url}/cosmo/#file=${files.find((f: { name: string }) => f.name === 'plan.md').id}`);
	await sees(page, 'The plan');
	const [had, before] = [downloads, lists];
	for (let i = 0; i < 3; i++) {
		await page.clock.runFor(13_000);
		await page.waitForTimeout(200);
	}
	assert.ok(lists > before, 'the list refreshed');
	assert.equal(downloads, had, 'the file was not fetched again');
});

test('Ask: asked in the launcher, answered with nobody looking, found again, deleted', async (t) => {
	let goOn = () => {};
	const rest = new Promise<void>((r) => (goOn = r));
	t.after(() => (goOn(), (site.model = null)));
	site.model = (asked) =>
		asked.stream
			? (async function* () {
					yield 'The first half [1]. ';
					await rest;
					yield 'And then $c = 3$ [1].';
				})()
			: JSON.stringify({ question: 'How fast is the wave?', searches: ['wave speed'], best: [1] });
	const phone = await site.open('/blog/', { owner: true, phone: true });
	await phone.keyboard.press('Control+k');
	await phone.getByRole('combobox').fill('How fast is the wave?');
	await phone.getByRole('link', { name: /^Ask "How fast/ }).click();
	await sees(phone, 'The first half');
	const address = phone.url();
	assert.match(address, /\/cosmo\/#ask=[0-9a-f]{16}$/);
	await phone.close();

	// Another device follows it from the middle, live.
	const page = await site.open('/', { owner: true });
	await page.goto(address);
	await sees(page, 'The first half');
	assert.equal(await page.getByText('And then').count(), 0);
	goOn();
	await sees(page, 'And then');
	await page.locator('.katex').first().waitFor();
	await page.getByRole('list', { name: 'Sources' }).getByRole('link', { name: 'plan.md' }).waitFor();

	await page.getByRole('link', { name: 'Earlier' }).click();
	const search = page.getByRole('searchbox', { name: 'Search earlier questions' });
	await search.fill('nothing says this');
	await sees(page, /^No question or answer says/);
	await search.fill('first WAVE');
	const row = page.getByRole('link', { name: /^How fast is the wave/ });
	await row.waitFor();
	await page.getByRole('button', { name: /^Actions for How fast/ }).click();
	await page.getByRole('menuitem', { name: 'Delete for good' }).click();
	await row.waitFor({ state: 'detached' });
	assert.deepEqual((await site.api('/cosmo/api?action=asks')).asks, []);
	assert.deepEqual(site.errors, []);
});

test('Ask: about one file, with a photo and no words; what failed is asked again', async (t) => {
	t.after(() => (site.model = null));
	const page = await site.open('/', { owner: true, phone: true });
	const { files } = await site.api('/cosmo/api?action=list&q=plan');
	await page.goto(`${site.url}/cosmo/#file=${files.find((f: { name: string }) => f.name === 'plan.md').id}`);
	await page.getByRole('region', { name: 'Preview of plan.md' }).getByRole('button', { name: 'Ask' }).click();
	await sees(page, 'About plan.md');
	const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.getByRole('button', { name: 'Photo', exact: true }).click()]);
	await chooser.setFiles({ name: 'page.png', mimeType: 'image/png', buffer: await page.screenshot() });
	await page.getByAltText('Goes with your question').waitFor();
	await page.getByRole('button', { name: 'Ask', exact: true }).click();
	await sees(page, /paused while a game streams/);

	let seen = 0;
	site.model = (asked) => {
		seen += asked.messages.filter((m) => m.images?.length).length;
		return asked.stream ? 'In your plan [1].' : JSON.stringify({ photo: 'A page about waves.', question: 'Where are waves?', searches: ['wave'], best: [1] });
	};
	await page.getByRole('button', { name: 'Ask again' }).click();
	await sees(page, 'In your plan');
	assert.ok(seen >= 1, 'the model saw the photo');
	// From the site this time, not from this page.
	await page.reload();
	const photo = page.getByAltText('What you asked about');
	await photo.waitFor();
	await page.waitForFunction(() => document.querySelector<HTMLImageElement>('img[alt="What you asked about"]')!.naturalWidth > 0);
	assert.ok((await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)) <= 1);
	assert.equal(await status(new URL((await photo.getAttribute('src'))!, site.url).href.slice(site.url.length)), 401);
	await page.getByRole('button', { name: 'Actions for this conversation' }).click();
	await page.getByRole('menuitem', { name: 'Delete for good' }).click();
	await page.waitForURL(/#ask$/);
	assert.deepEqual(site.errors, []);
});

test('a table sorts, JSON folds and code has colors, also through a link', async () => {
	const id = async (name: string) => (await site.api(`/cosmo/api?action=list&q=${name}`)).files.find((f: { name: string }) => f.name === name).id;
	const show = async (name: string) => site.open(`/cosmo/#file=${await id(name)}`, { owner: true, phone: true });

	const table = await show('scores.csv');
	const names = () => table.locator('td:first-child:not(:only-child)').allTextContents();
	await table.locator('th button').nth(1).click();
	assert.deepEqual(await names(), ['Ada', 'Bo', 'Peck, R']);
	await table.locator('th button').nth(1).click();
	assert.deepEqual(await names(), ['Peck, R', 'Bo', 'Ada']);
	await table.getByRole('button', { name: 'Source' }).click();
	await sees(table, 'name,score');

	const json = await show('settings.json');
	await sees(json, '12345678901234567890');
	assert.equal(await json.getByText('found it').count(), 0);
	await json.getByRole('button', { name: /^.?deep/ }).click();
	await json.getByRole('button', { name: /^.?er/ }).click();
	await sees(json, 'found it');

	const link = await site.api('/cosmo/api', { action: 'create_key', target_type: 'file', target_id: await id('hello.py'), view: 'all' });
	const code = await site.open(`/cosmo/k/${link.token}/`, { phone: true });
	await code.locator('.hljs-keyword').first().waitFor();
	assert.equal(await code.locator('pre').textContent(), 'def hello():\n    return "<b>hi</b>"  # greet\n');
});

test('a table is also a plot, that reads out its values and can be saved, also through a link', async () => {
	const { files } = await site.api('/cosmo/api?action=list&q=sweep.csv');
	const { id } = files.find((f: { name: string }) => f.name === 'sweep.csv');
	const page = await site.open(`/cosmo/#file=${id}`, { owner: true, phone: true });
	await page.getByRole('button', { name: 'Plot', exact: true }).click();
	await page.getByRole('img', { name: 'count over alpha' }).focus();
	for (let i = 0; i < 3; i++) await page.keyboard.press('ArrowRight');
	assert.match(await page.locator('.reading').innerText(), /^2\s+20 left\s+48 right$/);
	await page.getByRole('button', { name: 'right', exact: true }).click();
	await page.locator('canvas').focus();
	await page.keyboard.press('ArrowRight');
	assert.match(await page.locator('.reading').innerText(), /^0\s+0 left$/);
	const [saved] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'SVG' }).click()]);
	assert.equal(saved.suggestedFilename(), 'sweep.svg');
	assert.match(readFileSync((await saved.path())!, 'utf8'), /^<svg .*>alpha<\/text>/s);
	await page.getByLabel('log y').check();
	await sees(page, '1 point isn’t shown');

	const link = await site.api('/cosmo/api', { action: 'create_key', target_type: 'file', target_id: id, view: 'all' });
	const guest = await site.open(`/cosmo/k/${link.token}/`, { phone: true });
	await guest.getByRole('button', { name: 'Plot', exact: true }).click();
	await guest.locator('canvas').waitFor();
	assert.equal(await guest.getByRole('button', { name: 'Save in Cosmo' }).count(), 0);
});

test('a recording has its words beside it: a click goes there, and the line follows', async () => {
	const { files } = await site.api('/cosmo/api?action=list&q=talk.wav');
	const page = await site.open(`/cosmo/#file=${files.find((f: { name: string }) => f.name === 'talk.wav').id}`, { owner: true, phone: true });
	const now = page.locator('[data-line].now');
	await page.getByRole('button', { name: /Line 30 of/ }).click();
	await now.getByText('Line 30 of').waitFor();
	assert.ok((await page.locator('audio').evaluate((a: HTMLAudioElement) => a.currentTime)) >= 87);
	await page.locator('audio').evaluate((a: HTMLAudioElement) => (a.pause(), void (a.currentTime = 4)));
	await now.getByText('Line 2 of').waitFor();
	await page.waitForFunction(() => document.querySelector('.lines')!.scrollTop < 100);
	await page.locator('.lines').hover();
	await page.mouse.wheel(0, 900);
	await page.getByRole('button', { name: 'Back to 0:03' }).click();
	await page.waitForFunction(() => document.querySelector('.lines')!.scrollTop < 100);
});

test('a recording goes on where it was left, on another device too', async () => {
	const { files } = await site.api('/cosmo/api?action=list&q=talk.wav');
	const { id, folder_id } = files.find((f: { name: string }) => f.name === 'talk.wav');
	const kept = async () => (await site.api(`/cosmo/api?action=place&id=${id}`)).place;
	const time = (page: Page) => page.locator('audio').evaluate((a: HTMLAudioElement) => a.currentTime);
	const laptop = await site.open(`/cosmo/#file=${id}`, { owner: true });
	await laptop.locator('audio').evaluate((a: HTMLAudioElement) => ((a.playbackRate = 8), a.play()));
	await laptop.waitForFunction(() => document.querySelector('audio')!.currentTime > 40);
	await laptop.keyboard.press(' ');
	for (let i = 0; i < 50 && !(await kept()); i++) await new Promise((r) => setTimeout(r, 100));
	const { position, length } = await kept();
	assert.deepEqual([position > 40, length], [true, 120]);

	const phone = await site.open(`/cosmo/#file=${id}`, { owner: true, phone: true });
	await sees(phone, /Went on from [01]:\d\d/);
	assert.ok(Math.abs((await time(phone)) - position) < 1);
	await phone.getByRole('button', { name: 'Close preview' }).click();
	await sees(phone, /[01]:\d\d of 2:00/);

	// A source in Ask opens at its own minute, and the place stays.
	const spot = await site.open(`/cosmo/#file=${id}&at=10`, { owner: true });
	await sees(spot, /Your place is [01]:\d\d/);
	assert.ok(Math.abs((await time(spot)) - 10) < 1);
	await spot.getByRole('button', { name: 'Go there' }).click();
	await spot.waitForFunction((at) => document.querySelector('audio')!.currentTime >= at - 1, position);

	// As if it were a lecture: over the notes, until it's taken off.
	await spot.goto(`${site.url}/cosmo/#folder=${folder_id}`);
	await site.api('/cosmo/api', { action: 'place', id, position: 1390, length: 4700, ago: 0 });
	const notes = await site.open('/cosmo/#notes', { owner: true, phone: true });
	await sees(notes, '23 of 78 min');
	await notes.getByRole('button', { name: 'Take talk off this list' }).click();
	await notes.getByRole('button', { name: 'Undo' }).waitFor();
	for (let i = 0; i < 50 && !(await kept()).off; i++) await new Promise((r) => setTimeout(r, 100));
	await notes.reload({ waitUntil: 'networkidle' });
	await sees(notes, 'STATS 412');
	assert.equal(await notes.getByText('Go on watching').count(), 0);
});

test('links: a stranger reads one, and sends a file through another', async () => {
	const { folders } = await site.api('/cosmo/api?action=list');
	const id = folders.find((f: { name: string }) => f.name === 'Class').id;
	const read = await site.api('/cosmo/api', { action: 'create_key', target_type: 'folder', target_id: id, view: 'all' });
	const page = await site.open(`/cosmo/k/${read.token}/`, { phone: true });
	await sees(page, 'plan.md');
	const send = await site.api('/cosmo/api', { action: 'create_key', target_type: 'folder', target_id: id, add: true, max_file_mb: 5 });
	const box = await site.open(`/cosmo/k/${send.token}/`);
	await box.locator('input[type=file]').first().setInputFiles({ name: 'from a friend.txt', mimeType: 'text/plain', buffer: Buffer.from('hi') });
	await assert.doesNotReject(async () => {
		for (let i = 0; i < 40; i++) {
			const { files } = await site.api(`/cosmo/api?action=list&folder_id=${id}`);
			if (files.some((f: { name: string }) => f.name === 'from a friend.txt')) return;
			await new Promise((r) => setTimeout(r, 100));
		}
		throw new Error('it never arrived');
	});
	assert.equal(await status(`/cosmo/api/key?token=${'0'.repeat(24)}`), 404);
});

test('TeX: a photo of handwriting goes in where the cursor was, and one undo takes it out', async () => {
	const photo = { name: 'page.png', mimeType: 'image/png', buffer: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64') };
	const page = await site.open('/tex/', { owner: true });
	const editor = page.locator('.editor');
	const choose = async () => {
		const chooser = page.waitForEvent('filechooser');
		await page.getByRole('button', { name: 'From a photo' }).click();
		await (await chooser).setFiles(photo);
	};
	await editor.fill('\\newcommand{\\ket}[1]{|#1\\rangle}\n\\begin{document}\nFirst.\n\nLast.\n\\end{document}');
	await editor.evaluate((t: HTMLTextAreaElement) => t.setSelectionRange(t.value.indexOf('First.') + 6, t.value.indexOf('First.') + 6));
	await choose();
	await sees(page, /AI isn’t answering/);
	let asked = '';
	site.model = ({ messages }) => {
		asked = messages[0].content;
		assert.match(messages[0].images![0], /^\/9j\//, 'a JPEG');
		return '```latex\nThen $\\ket{0}$.\n```';
	};
	await page.getByRole('button', { name: 'Try again' }).click();
	await page.getByRole('button', { name: 'Line 3', exact: true }).waitFor();
	assert.match(asked, /\\newcommand\{\\ket\}/);
	assert.match(await editor.inputValue(), /First\. Then \$\\ket\{0\}\$\.\n\nLast\./);
	await editor.press('ControlOrMeta+z');
	await sees(page, 'Taken out again.');
	assert.match(await editor.inputValue(), /First\.\n\nLast\./);
	site.model = null;

	const stranger = await site.open('/tex/');
	assert.equal(await stranger.getByRole('button', { name: 'From a photo' }).count(), 0);
	assert.equal(await stranger.evaluate(async () => (await fetch('/api/tex', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' })).status), 401);
});

test('what was said about an exam: under its date, opens the recording there, and a wrong one goes for good', async () => {
	const page = await site.open('/cosmo/#notes', { owner: true, phone: true });
	await page.locator('.list summary').first().click();
	await page.getByText('What was said').click();
	await sees(page, 'What to bring');
	await page.getByRole('listitem').filter({ hasText: 'Nobody said this.' }).last().getByLabel('Hide this remark').click();
	await sees(page, 'Undo');
	await page.reload({ waitUntil: 'networkidle' });
	await sees(page, 'You can bring one note card.');
	assert.equal(await page.getByText('Nobody said this.').count(), 0);
	await page.getByText('You can bring one note card.').click();
	await page.waitForFunction(() => Math.floor(document.querySelector('audio')?.currentTime ?? 0) === 30);
	assert.equal(await status('/notes/api?action=exam_talk&course=stats'), 401);
});

/** A white strip with words on it, as a PNG. */
const wordsPng = async (page: Page) => Buffer.from(await page.evaluate(() => {
	const c = Object.assign(document.createElement('canvas'), { width: 900, height: 160 });
	const x = c.getContext('2d')!;
	x.fillStyle = '#fff';
	x.fillRect(0, 0, 900, 160);
	x.fillStyle = '#000';
	x.font = '56px sans-serif';
	x.fillText('Hello from the walk', 30, 95);
	return c.toDataURL('image/png').split(',')[1];
}), 'base64');

test('Studio works in the browser: a picture through a stack, its words, and a sound as MP3', async () => {
	const page = await site.open('/studio/');
	const input = page.locator('input[type=file]').first();
	const button = (name: string | RegExp) => page.getByRole('button', { name, exact: true });
	await input.setInputFiles({ name: 'words.png', mimeType: 'image/png', buffer: await wordsPng(page) });
	await sees(page, 'PNG, as it came');

	// What it's called in someone's head finds it.
	await button('All actions').click();
	await page.getByRole('searchbox').fill('ocr');
	await page.keyboard.press('Enter');
	await button('Read it').click();
	const text = page.locator('textarea[readonly]').first();
	await text.waitFor({ timeout: 60_000 });
	assert.match(await text.inputValue(), /Hello from the walk/);

	await button('Rotate').click();
	await button('Convert').click();
	await page.getByRole('radio', { name: 'WebP' }).click();
	await sees(page, '160 × 900');
	const [saved] = await Promise.all([page.waitForEvent('download'), button('Save').click()]);
	assert.equal(saved.suggestedFilename(), 'words.webp');
	assert.equal(readFileSync(await saved.path()).toString('latin1', 8, 12), 'WEBP');

	// A second of silence.
	const wav = Buffer.alloc(44 + 16_000);
	wav.write('RIFF', 0);
	wav.writeUInt32LE(36 + 16_000, 4);
	wav.write('WAVEfmt ', 8);
	for (const [at, v] of [[16, 16], [24, 8000], [28, 16_000]] as const) wav.writeUInt32LE(v, at);
	for (const [at, v] of [[20, 1], [22, 1], [32, 2], [34, 16]] as const) wav.writeUInt16LE(v, at);
	wav.write('data', 36);
	wav.writeUInt32LE(16_000, 40);
	await input.setInputFiles({ name: 'quiet.wav', mimeType: 'audio/wav', buffer: wav });
	// Tapped while the file is still being opened: it's a format for sound all the same.
	await button('Convert').click();
	await sees(page, /Convert to MP3/);
	const save = page.getByRole('article', { name: 'The result' }).getByRole('button', { name: 'Save', exact: true });
	const [mp3] = await Promise.all([page.waitForEvent('download', { timeout: 60_000 }), save.click()]);
	assert.equal(mp3.suggestedFilename(), 'quiet.mp3');
	assert.equal((await openMedia(await mp3.path())).audio?.codec, 'mp3');
});

/** What's in a file that was saved, by the same ffmpeg. */
async function openMedia(path: string) {
	const ffmpeg = new Ffmpeg();
	ffmpeg.files.set('it', readFileSync(path));
	return ffmpeg.about('it');
}

test('a video in Studio: cut, made smaller and slower, and back into Cosmo next to where it came from', async () => {
	const ffmpeg = new Ffmpeg();
	await ffmpeg.run('-f', 'lavfi', '-i', 'testsrc2=s=320x180:r=20:d=3', '-f', 'lavfi', '-i', 'sine=d=3', '-c:v', 'libvpx', '-b:v', '300k', '-deadline', 'realtime', '-c:a', 'libopus', 'clip.webm');
	const buffer = Buffer.from(ffmpeg.files.get('clip.webm') as Uint8Array);
	const cosmo = await site.open('/cosmo/', { owner: true });
	const sent = await cosmo.request.post(`${site.url}/cosmo/api`, { multipart: { folder_name: 'Clips', file: { name: 'clip.webm', mimeType: 'video/webm', buffer } }, headers: { origin: site.url } });
	const { files: [{ id, folder_id }] } = await sent.json();
	const page = await site.open(`/studio/?cosmo=${id}&folder=${folder_id}&do=trim`, { owner: true, phone: true });
	const button = (name: string) => page.getByRole('button', { name, exact: true });
	const result = page.getByRole('article', { name: 'The result' });
	await page.getByRole('textbox', { name: 'From' }).fill('1');
	await page.keyboard.press('Enter');
	await page.getByRole('checkbox', { name: 'Begin exactly there' }).check();
	await button('Speed').click();
	await page.getByRole('radio', { name: '½' }).or(button('½')).first().click();
	await button('Resize').click();
	await button('Percent').or(page.getByRole('radio', { name: 'Percent' })).first().click();
	// Two seconds at half the speed, at half the size.
	await result.getByText('0:04.0 · 160 × 90').waitFor();
	await result.getByRole('button', { name: 'Make it' }).click();
	await result.getByRole('button', { name: 'To Cosmo' }).click({ timeout: 60_000 });
	await sees(page, 'It’s in Cosmo');
	const { files } = (await site.api(`/cosmo/api?action=list&folder_id=${folder_id}`)) as { files: Array<{ id: string }> };
	assert.equal(files.length, 2);
	const made = await cosmo.request.get(`${site.url}/cosmo/api?action=download&id=${files.find((f) => f.id !== id)!.id}`);
	ffmpeg.files.set('it', await made.body());
	const { video, audio, duration } = await ffmpeg.about('it');
	assert.deepEqual([video!.w, video!.h, video!.fps, audio!.codec], [160, 90, 10, 'opus']);
	assert.ok(Math.abs(duration - 4) < 0.15, `${duration} seconds`);
	assert.ok((await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)) <= 1);
});

test('A picture goes from Cosmo to Studio and back, and a reload keeps its steps', async () => {
	const cosmo = await site.open('/cosmo/', { owner: true });
	const sent = await cosmo.request.post(`${site.url}/cosmo/api`, { multipart: { folder_name: 'Studio', file: { name: 'sign.png', mimeType: 'image/png', buffer: await wordsPng(cosmo) } }, headers: { origin: site.url } });
	const { files: [{ id, folder_id }] } = await sent.json();
	const page = await site.open(`/studio/?cosmo=${id}&folder=${folder_id}&do=invert`, { owner: true, phone: true });
	const card = page.getByRole('article', { name: /: Invert$/ });
	await card.waitFor();
	await page.waitForURL(/#stack=/);
	await page.reload();
	await card.waitFor();
	assert.equal(await card.count(), 1);
	const result = page.getByRole('article', { name: 'The result' });
	await result.getByRole('button', { name: 'To Cosmo' }).click();
	await sees(page, 'It’s in Cosmo');
	const { files } = await site.api(`/cosmo/api?action=list&folder_id=${folder_id}`);
	assert.ok(files.length >= 2, `${files.length} files next to it`);
});

test('Status opens for Ryan', async () => {
	for (const [path, text] of [['/status/', 'Status'], ['/status/log/', 'Log'], ['/status/visitors/', 'Visitors'], ['/status/storage/', 'Storage'], ['/status/map/', 'Commander at']] as const) {
		const page = await site.open(path, { owner: true, phone: true });
		await sees(page, text);
		if (path === '/status/') await sees(page, 'Cosmo’s folder');
		assert.equal(await page.getByText('failing for').count(), 0);
		await page.close();
	}
});

test('the map finds a service by its port, and fits a phone', async () => {
	const page = await site.open('/status/map/', { owner: true, phone: true });
	await page.getByText('Commander at').click();
	await sees(page, 'journalctl -u magic -e');
	await page.getByRole('searchbox').fill('8787');
	await page.getByText('Save the vault').waitFor({ state: 'detached' });
	await sees(page, 'Commander at');
	assert.ok((await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)) <= 1);
});

test('Runs says it wants Tailscale, also to Ryan', async () => {
	const page = await site.open('/status/runs/', { owner: true, phone: true });
	await sees(page, 'This works over Tailscale only');
	assert.equal(await page.getByRole('button', { name: 'Start' }).count(), 0);
});

test('marking up: from a picture in Cosmo and back, saved the way it shows, with nothing left under a cover', async () => {
	const cosmo = await site.open('/cosmo/', { owner: true });
	const sent = await cosmo.request.post(`${site.url}/cosmo/api`, { multipart: { folder_name: 'Shots', file: { name: 'sign.png', mimeType: 'image/png', buffer: await wordsPng(cosmo) } }, headers: { origin: site.url } });
	const { files: [{ id, folder_id }] } = await sent.json();
	const page = await site.open(`/cosmo/#file=${id}`, { owner: true });
	await page.getByRole('link', { name: 'Mark up' }).first().click();
	const over = page.locator('.over');
	await over.waitFor();
	const button = (name: string) => page.getByRole('button', { name, exact: true });
	const at = async (x: number, y: number) => {
		const box = (await over.boundingBox())!;
		return [box.x + x * box.width, box.y + y * box.height] as const;
	};
	const drag = async (tool: string, from: [number, number], to: [number, number]) => {
		await page.getByRole('radio', { name: tool, exact: true }).click();
		await page.mouse.move(...(await at(...from)));
		await page.mouse.down();
		await page.mouse.move(...(await at(...to)), { steps: 5 });
		await page.mouse.up();
	};
	// "Hello from" goes, "the walk" stays.
	await drag('Cover', [0.02, 0.2], [0.35, 0.8]);
	await drag('Arrow', [0.95, 0.9], [0.7, 0.75]);
	await page.keyboard.press('t');
	await page.mouse.click(...(await at(0.75, 0.2)));
	await page.keyboard.type('Here');
	await page.keyboard.press('Escape');
	await page.mouse.move(1, 1);
	await page.locator('.over i').first().waitFor({ state: 'detached' });
	const stage = await page.evaluate(() => {
		const [canvas, box] = [document.querySelector<HTMLCanvasElement>('.stage canvas')!, document.querySelector<HTMLElement>('.over')!];
		return { url: canvas.toDataURL(), box: [box.offsetLeft, box.offsetTop, box.offsetWidth, box.offsetHeight] };
	});
	await button('Save to Cosmo').click();
	await sees(page, 'Saved next to the original');
	const { files } = (await site.api(`/cosmo/api?action=list&folder_id=${folder_id}`)) as { files: Array<{ id: string; name: string }> };
	assert.deepEqual(files.map((f) => f.name).sort(), ['sign, marked.png', 'sign.png']);

	const saved = await page.evaluate(async ({ url, box, id }) => {
		const pixels = async (from: string, x = 0, y = 0, w = 0, h = 0) => {
			const image = await createImageBitmap(await (await fetch(from)).blob());
			const canvas = Object.assign(document.createElement('canvas'), { width: box[2], height: box[3] });
			const ctx = canvas.getContext('2d')!;
			ctx.imageSmoothingQuality = 'high';
			ctx.drawImage(image, x, y, w || image.width, h || image.height, 0, 0, box[2], box[3]);
			return { image, data: ctx.getImageData(0, 0, box[2], box[3]).data };
		};
		const [shown, file] = [await pixels(url, ...box), await pixels(`/cosmo/api?action=download&id=${id}`)];
		const full = Object.assign(document.createElement('canvas'), { width: file.image.width, height: file.image.height }).getContext('2d')!;
		full.drawImage(file.image, 0, 0);
		const under = full.getImageData(20, 34, 292, 92).data;
		return {
			size: [file.image.width, file.image.height],
			apart: shown.data.reduce((sum, v, i) => sum + Math.abs(v - file.data[i]), 0) / shown.data.length,
			colors: new Set(new Uint32Array(under.buffer)).size
		};
	}, { ...stage, id: files.find((f) => f.name !== 'sign.png')!.id });
	assert.deepEqual([saved.size, saved.colors], [[900, 160], 1]);
	assert.ok(saved.apart < 4, `the stage and the file are ${saved.apart} apart`);

	// What's drawn comes along to the rest of Studio.
	await button('All of Studio').click();
	await sees(page, 'Mark up, 3 things');
	assert.doesNotMatch(page.url(), /do=markup/);
});

test('a screenshot is pasted, marked up and downloaded, by anyone', async () => {
	const page = await site.open('/studio/?do=markup', { phone: true });
	await sees(page, 'Paste a screenshot');
	const png = (await wordsPng(page)).toString('base64');
	await page.evaluate((data) => {
		const clipboardData = new DataTransfer();
		clipboardData.items.add(new File([Uint8Array.from(atob(data), (c) => c.charCodeAt(0))], 'image.png', { type: 'image/png' }));
		document.body.dispatchEvent(new ClipboardEvent('paste', { clipboardData, bubbles: true }));
	}, png);
	await page.getByRole('radio', { name: 'Number' }).click();
	const box = (await page.locator('.over').boundingBox())!;
	for (const x of [0.2, 0.5, 0.8]) await page.mouse.click(box.x + x * box.width, box.y + box.height / 2);
	await page.getByRole('button', { name: 'Undo' }).click();
	const [saved] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Download' }).click()]);
	assert.equal(saved.suggestedFilename(), 'image, marked.png');
	assert.ok((await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)) <= 1);
});

test('math is typeset, and nothing came from anywhere else', async () => {
	const { files } = await site.api('/cosmo/api?action=list&q=plan');
	const page = await site.open(`/cosmo/#file=${files.find((f: { name: string }) => f.name === 'plan.md').id}`, { owner: true });
	await page.locator('.md .katex').first().waitFor();
	const tex = await site.open('/tex/');
	await tex.locator('.katex').first().waitFor();
	assert.deepEqual([[...site.outside], site.errors], [[], []]);
});
