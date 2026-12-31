import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { replaceServices } from '../platform/services.ts';
import { openSqlite } from '../platform/sqlite.ts';
import { resolveAuth } from './auth.ts';
import { isOwnerByTailscale, toTailnet } from './door.ts';

const HUB = 'https://rig.example.ts.net:8443';
const db = openSqlite(':memory:', { migrate: ['auth'] });
before(() => {
	const file = join(mkdtempSync(join(tmpdir(), 'door-')), 'owner');
	writeFileSync(file, 'Ryan@Example.com\n');
	Object.assign(process.env, { TAILNET_OWNER_FILE: file, RIG_TAILNET_URL: HUB });
	replaceServices({ site: db });
});
after(() => db.close());

const ask = (headers: Record<string, string> = {}, method = 'GET') =>
	new Request(`${HUB}/cosmo/api`, { method, headers: { 'x-peckhamr-via': 'tailnet', 'x-peckhamr-host': 'rig.example.ts.net:8443', 'tailscale-user-login': 'ryan@example.com', ...headers } });

test('Ryan’s devices are Ryan, without a cookie', async () => {
	assert.ok(isOwnerByTailscale(ask()));
	assert.ok(isOwnerByTailscale(ask({ 'sec-fetch-site': 'same-origin', origin: HUB }, 'POST')));
	assert.ok(isOwnerByTailscale(ask({ 'sec-fetch-site': 'none' })));
	const auth = await resolveAuth(ask());
	assert.deepEqual([auth?.isOwner, auth?.authMethod], [true, 'tailscale']);
});

test('nobody else is', async () => {
	for (const [why, headers] of Object.entries<Record<string, string>>({
		'the public door': { 'x-peckhamr-via': 'edge' },
		'this machine': { 'x-peckhamr-via': 'local' },
		'somebody else’s account': { 'tailscale-user-login': 'friend@example.com' },
		'a tagged machine': { 'tailscale-user-login': '' },
		'another name for this address': { 'x-peckhamr-host': 'evil.example:8443' }
	}))
		assert.equal(await resolveAuth(ask(headers)), null, why);
});

test('another website can’t act as Ryan, only link here', () => {
	const cross = { 'sec-fetch-site': 'cross-site' };
	const page = { ...cross, 'sec-fetch-mode': 'navigate', 'sec-fetch-dest': 'document' };
	assert.ok(isOwnerByTailscale(ask(page)), 'following a link');
	for (const [why, req] of Object.entries({
		'a form': ask(page, 'POST'),
		'a frame': ask({ ...page, 'sec-fetch-dest': 'iframe' }),
		'a picture': ask({ ...cross, 'sec-fetch-mode': 'no-cors', 'sec-fetch-dest': 'image' }),
		'a script’s request': ask({ ...cross, 'sec-fetch-mode': 'cors', 'sec-fetch-dest': 'empty' }),
		'the same tailnet': ask({ 'sec-fetch-site': 'same-site', 'sec-fetch-mode': 'cors' }),
		'an older browser': ask({ origin: 'https://evil.example' }, 'POST'),
		'a change that doesn’t say where it’s from': ask({}, 'POST'),
		'a sandboxed page': ask({ origin: 'null' }, 'POST')
	}))
		assert.equal(isOwnerByTailscale(req), false, why);
});

test('peckhamr.com sends on the devices that asked for it, and only Ryan’s pages', () => {
	const go = (path: string, headers: Record<string, string> = {}) => {
		const url = new URL(`https://peckhamr.com${path}`);
		return toTailnet(new Request(url, { headers: { 'x-peckhamr-via': 'edge', 'sec-fetch-dest': 'document', cookie: 'a=b; cosmo_door=tailnet', ...headers } }), url);
	};
	assert.equal(go('/cosmo/?pair=ABC'), `${HUB}/cosmo/?pair=ABC`);
	assert.equal(go('/status/log/'), `${HUB}/status/log/`);
	for (const path of ['/', '/cosmo/k/abc/', '/cosmo/api?action=list', '/cosmo/capture/', '/cosmos/', '/notes/', '/statusx']) assert.equal(go(path), null, path);
	assert.equal(go('/cosmo/', { cookie: 'a=b' }), null);
	assert.equal(go('/cosmo/', { 'sec-fetch-dest': 'empty' }), null);
	assert.equal(go('/cosmo/', { 'x-peckhamr-via': 'tailnet' }), null, 'no going round in circles');
});
