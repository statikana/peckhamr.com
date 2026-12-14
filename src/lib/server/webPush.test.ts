import test from 'node:test';
import assert from 'node:assert/strict';
import { applyMigrations, createSqliteD1 } from './sqliteD1.ts';
import {
	b64url,
	encryptPayload,
	fromB64url,
	getVapidKeys,
	isPushEndpoint,
	notifyUpload,
	savePushSubscription,
	sendPush,
	type Fetcher
} from './webPush.ts';

const dec = new TextDecoder();

/** A browser-side subscription: its ECDH key pair and auth secret. */
async function browserSub() {
	const pair = (await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits'])) as CryptoKeyPair;
	const pub = new Uint8Array((await crypto.subtle.exportKey('raw', pair.publicKey)) as ArrayBuffer);
	const auth = crypto.getRandomValues(new Uint8Array(16));
	return { pair, p256dh: b64url(pub), auth: b64url(auth), pub, authBytes: auth };
}

async function hkdf(salt: Uint8Array<ArrayBuffer>, ikm: Uint8Array<ArrayBuffer>, info: Uint8Array<ArrayBuffer>, n: number) {
	const k = await crypto.subtle.importKey('raw', ikm, 'HKDF', false, ['deriveBits']);
	return new Uint8Array(await crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt, info }, k, n * 8));
}

/** RFC 8291 decryption as the browser does it, written independently of the sender. */
async function browserDecrypt(body: Uint8Array, sub: Awaited<ReturnType<typeof browserSub>>) {
	const salt = body.slice(0, 16);
	const rs = new DataView(body.buffer, body.byteOffset + 16, 4).getUint32(0);
	const idlen = body[20];
	const asPub = body.slice(21, 21 + idlen);
	const cipher = body.slice(21 + idlen);
	const asKey = await crypto.subtle.importKey('raw', asPub, { name: 'ECDH', namedCurve: 'P-256' }, false, []);
	const shared = new Uint8Array(await crypto.subtle.deriveBits({ name: 'ECDH', public: asKey }, sub.pair.privateKey, 256));
	const te = new TextEncoder();
	const info = new Uint8Array([...te.encode('WebPush: info\0'), ...sub.pub, ...asPub]);
	const ikm = await hkdf(sub.authBytes, shared, info, 32);
	const cek = await hkdf(salt, ikm, te.encode('Content-Encoding: aes128gcm\0'), 16);
	const nonce = await hkdf(salt, ikm, te.encode('Content-Encoding: nonce\0'), 12);
	const key = await crypto.subtle.importKey('raw', cek, 'AES-GCM', false, ['decrypt']);
	const plain = new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: nonce }, key, cipher));
	assert.equal(plain[plain.length - 1], 2, 'last-record delimiter');
	return { rs, text: dec.decode(plain.slice(0, -1)) };
}

test('payload decrypts with the browser keys (RFC 8291)', async () => {
	const sub = await browserSub();
	const body = await encryptPayload(new TextEncoder().encode('{"title":"hi"}'), sub.p256dh, sub.auth);
	const { rs, text } = await browserDecrypt(body, sub);
	assert.equal(rs, 4096);
	assert.equal(text, '{"title":"hi"}');
});

test('sendPush posts an encrypted body with a VAPID JWT the public key verifies', async () => {
	const db = createSqliteD1(':memory:');
	applyMigrations(db, 'drive');
	const keys = await getVapidKeys(db);
	assert.deepEqual(await getVapidKeys(db), keys, 'key pair is stable once stored');
	assert.equal(fromB64url(keys.publicKey).length, 65);

	const sub = await browserSub();
	let seen: { url: string; init: RequestInit } | undefined;
	const fetcher: Fetcher = async (url, init) => {
		seen = { url, init };
		return new Response(null, { status: 201 });
	};
	const status = await sendPush(
		{ endpoint: 'https://fcm.googleapis.com/fcm/send/abc', owner_id: 'o', p256dh: sub.p256dh, auth: sub.auth },
		{ title: 'T', body: 'B', url: '/cosmo' },
		keys,
		fetcher,
		1_800_000_000_000
	);
	assert.equal(status, 201);
	const headers = seen!.init.headers as Record<string, string>;
	assert.equal(headers['Content-Encoding'], 'aes128gcm');
	const m = /^vapid t=([^,]+), k=(.+)$/.exec(headers.Authorization);
	assert.ok(m);
	assert.equal(m[2], keys.publicKey);
	const [h, p, s] = m[1].split('.');
	const claims = JSON.parse(dec.decode(fromB64url(p)));
	assert.equal(claims.aud, 'https://fcm.googleapis.com');
	assert.equal(claims.exp, 1_800_000_000 + 12 * 3600);
	const pubKey = await crypto.subtle.importKey('raw', fromB64url(keys.publicKey) as Uint8Array<ArrayBuffer>, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify']);
	const ok = await crypto.subtle.verify(
		{ name: 'ECDSA', hash: 'SHA-256' },
		pubKey,
		fromB64url(s) as Uint8Array<ArrayBuffer>,
		new TextEncoder().encode(`${h}.${p}`)
	);
	assert.ok(ok, 'JWT signature verifies');
	const { text } = await browserDecrypt(seen!.init.body as Uint8Array, sub);
	assert.deepEqual(JSON.parse(text), { title: 'T', body: 'B', url: '/cosmo' });
});

test('only known push services are accepted as endpoints', () => {
	assert.ok(isPushEndpoint('https://fcm.googleapis.com/fcm/send/x'));
	assert.ok(isPushEndpoint('https://updates.push.services.mozilla.com/wpush/v2/x'));
	assert.ok(isPushEndpoint('https://web.push.apple.com/abc'));
	assert.ok(!isPushEndpoint('http://fcm.googleapis.com/x'));
	assert.ok(!isPushEndpoint('https://evil.example.com/googleapis.com'));
	assert.ok(!isPushEndpoint('https://localhost/x'));
});

test('upload notification reaches every device and forgets gone ones', async () => {
	const db = createSqliteD1(':memory:');
	applyMigrations(db, 'drive');
	const a = await browserSub();
	const b = await browserSub();
	await savePushSubscription(db, 'owner', { endpoint: 'https://fcm.googleapis.com/a', keys: { p256dh: a.p256dh, auth: a.auth } }, 'phone');
	await savePushSubscription(db, 'owner', { endpoint: 'https://web.push.apple.com/b', keys: { p256dh: b.p256dh, auth: b.auth } }, 'ipad');
	await assert.rejects(savePushSubscription(db, 'owner', { endpoint: 'https://fcm.googleapis.com/c', keys: { p256dh: 'x', auth: a.auth } }, ''));
	await db
		.prepare(`INSERT INTO drive_folders (id, parent_id, owner_id, name, created_at, updated_at) VALUES ('fld', '', 'owner', 'Trip', 1, 1)`)
		.run();
	await db
		.prepare(
			`INSERT INTO drive_files (id, folder_id, owner_id, name, r2_key, description, created_at, updated_at)
			 VALUES ('f1', 'fld', 'owner', 'beach.jpg', 'k', 'Uploaded by Sam via upload link', 1, 1)`
		)
		.run();
	const bodies = new Map<string, Uint8Array>();
	const fetcher: Fetcher = async (url, init) => {
		bodies.set(url, init.body as Uint8Array);
		return new Response(null, { status: url.includes('apple') ? 410 : 201 });
	};
	const res = await notifyUpload(db, 'f1', false, fetcher);
	assert.deepEqual(res, { sent: 1, removed: 1 });
	const msg = JSON.parse((await browserDecrypt(bodies.get('https://fcm.googleapis.com/a')!, a)).text);
	assert.equal(msg.title, 'New file in Trip');
	assert.equal(msg.body, 'beach.jpg\nUploaded by Sam via upload link');
	assert.equal(msg.url, '/cosmo?folder=fld');
	const left = await db.prepare('SELECT endpoint FROM push_subscriptions').all<{ endpoint: string }>();
	assert.deepEqual(left.results, [{ endpoint: 'https://fcm.googleapis.com/a' }]);
});
