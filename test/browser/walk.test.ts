/** Walks the main pages in a real browser, before every deploy: `npm run build && npm run walk`. */
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import type { Page } from 'playwright-core';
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
		['/courses/', 'Courses'],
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

test('what is Ryan’s stays closed to strangers', async () => {
	for (const path of ['/cosmo/api?action=list', '/cosmo/rig/api?op=list&path=/', '/notes/api?action=uploads', '/studio/api']) assert.equal(await status(path), 401, path);
	for (const path of ['/status/', '/status/log/', '/status/storage/', '/status/visitors/', '/blog/write/']) assert.equal(await status(path), 302, path);
	const page = await site.open('/cosmo/');
	await sees(page, /sign in/i);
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

test('Status opens for Ryan', async () => {
	for (const [path, text] of [['/status/', 'Status'], ['/status/log/', 'Log'], ['/status/visitors/', 'Visitors'], ['/status/storage/', 'Storage']] as const) {
		const page = await site.open(path, { owner: true, phone: true });
		await sees(page, text);
		await page.close();
	}
});

test('no page threw an error', () => assert.deepEqual(site.errors, []));
