/**
 * Web Push (RFC 8030) with VAPID (RFC 8292) and aes128gcm payload encryption (RFC 8291),
 * using only WebCrypto so it runs on Workers and Node alike.
 *
 * The VAPID key pair is generated on first use and kept in app_keys (DRIVE_DB) (no secret to set up,
 * and it moves with the database if the site is self-hosted).
 */

const enc = new TextEncoder();

export function b64url(bytes: Uint8Array | ArrayBuffer): string {
	const u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
	let s = '';
	for (const b of u8) s += String.fromCharCode(b);
	return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function fromB64url(s: string): Uint8Array {
	const pad = s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4);
	const bin = atob(pad);
	const out = new Uint8Array(bin.length);
	for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
	return out;
}

function concat(...parts: Uint8Array[]): Uint8Array<ArrayBuffer> {
	const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
	let o = 0;
	for (const p of parts) {
		out.set(p, o);
		o += p.length;
	}
	return out;
}

export interface VapidKeys {
	/** Uncompressed P-256 public key, base64url: the browser's applicationServerKey. */
	publicKey: string;
	/** Private key as JWK (d, x, y). */
	privateJwk: JsonWebKey;
}

const VAPID_KEY_NAME = 'vapid_p256';

export async function generateVapidKeys(): Promise<VapidKeys> {
	const pair = (await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify'])) as CryptoKeyPair;
	const raw = (await crypto.subtle.exportKey('raw', pair.publicKey)) as ArrayBuffer;
	const jwk = (await crypto.subtle.exportKey('jwk', pair.privateKey)) as JsonWebKey;
	return { publicKey: b64url(raw), privateJwk: { kty: jwk.kty, crv: jwk.crv, d: jwk.d, x: jwk.x, y: jwk.y } };
}

export async function getVapidKeys(db: D1Database, now = Date.now()): Promise<VapidKeys> {
	const row = await db.prepare('SELECT value FROM app_keys WHERE name = ?').bind(VAPID_KEY_NAME).first<{ value: string }>();
	if (row) return JSON.parse(row.value) as VapidKeys;
	const keys = await generateVapidKeys();
	// INSERT OR IGNORE then re-read: two first requests at once still agree on one key pair.
	await db
		.prepare('INSERT OR IGNORE INTO app_keys (name, value, created_at) VALUES (?, ?, ?)')
		.bind(VAPID_KEY_NAME, JSON.stringify(keys), now)
		.run();
	const stored = await db.prepare('SELECT value FROM app_keys WHERE name = ?').bind(VAPID_KEY_NAME).first<{ value: string }>();
	return stored ? (JSON.parse(stored.value) as VapidKeys) : keys;
}

/** ES256 JWT for the push service at `audience` (its origin). */
export async function vapidJwt(audience: string, subject: string, privateJwk: JsonWebKey, nowSec: number): Promise<string> {
	const key = await crypto.subtle.importKey('jwk', { ...privateJwk, ext: true }, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
	const header = b64url(enc.encode(JSON.stringify({ typ: 'JWT', alg: 'ES256' })));
	const payload = b64url(enc.encode(JSON.stringify({ aud: audience, exp: nowSec + 12 * 3600, sub: subject })));
	const sig = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, enc.encode(`${header}.${payload}`));
	return `${header}.${payload}.${b64url(sig)}`;
}

async function hkdf(salt: Uint8Array<ArrayBuffer>, ikm: Uint8Array<ArrayBuffer>, info: Uint8Array<ArrayBuffer>, bytes: number): Promise<Uint8Array<ArrayBuffer>> {
	const key = await crypto.subtle.importKey('raw', ikm, 'HKDF', false, ['deriveBits']);
	return new Uint8Array(await crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt, info }, key, bytes * 8));
}

/** RFC 8291 aes128gcm body for one record. */
export async function encryptPayload(
	plaintext: Uint8Array,
	p256dh: string,
	authSecret: string,
	salt: Uint8Array<ArrayBuffer> = crypto.getRandomValues(new Uint8Array(16))
): Promise<Uint8Array<ArrayBuffer>> {
	const uaPublic = fromB64url(p256dh) as Uint8Array<ArrayBuffer>;
	const auth = fromB64url(authSecret) as Uint8Array<ArrayBuffer>;
	const local = (await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits'])) as CryptoKeyPair;
	const asPublic = new Uint8Array((await crypto.subtle.exportKey('raw', local.publicKey)) as ArrayBuffer);
	const uaKey = await crypto.subtle.importKey('raw', uaPublic, { name: 'ECDH', namedCurve: 'P-256' }, false, []);
	const shared = new Uint8Array(await crypto.subtle.deriveBits({ name: 'ECDH', public: uaKey }, local.privateKey, 256));

	const ikm = await hkdf(auth, shared, concat(enc.encode('WebPush: info\0'), uaPublic, asPublic), 32);
	const cek = await hkdf(salt, ikm, enc.encode('Content-Encoding: aes128gcm\0'), 16);
	const nonce = await hkdf(salt, ikm, enc.encode('Content-Encoding: nonce\0'), 12);

	const aes = await crypto.subtle.importKey('raw', cek, 'AES-GCM', false, ['encrypt']);
	const padded = concat(plaintext, new Uint8Array([2])); // 0x02: last (only) record
	const cipher = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv: nonce }, aes, padded));

	const rs = new Uint8Array(4);
	new DataView(rs.buffer).setUint32(0, 4096);
	return concat(salt, rs, new Uint8Array([asPublic.length]), asPublic, cipher);
}

export interface PushSubscriptionRow {
	endpoint: string;
	owner_id: string;
	p256dh: string;
	auth: string;
}

export interface PushMessage {
	title: string;
	body: string;
	/** Page to open when the notification is tapped. */
	url: string;
	/** Notifications with the same tag replace each other instead of stacking. */
	tag?: string;
	/** Wakes a sleeping phone instead of waiting for it. */
	urgent?: boolean;
}

/** Sent as the VAPID `sub` claim (a contact for the push service). */
export const VAPID_SUBJECT = 'https://peckhamr.com/';

export type Fetcher = (url: string, init: RequestInit) => Promise<Response>;

/** Returns the push service's HTTP status (201 = accepted). */
export async function sendPush(sub: PushSubscriptionRow, msg: PushMessage, keys: VapidKeys, fetcher: Fetcher = fetch, now = Date.now()): Promise<number> {
	const audience = new URL(sub.endpoint).origin;
	const jwt = await vapidJwt(audience, VAPID_SUBJECT, keys.privateJwk, Math.floor(now / 1000));
	const body = await encryptPayload(enc.encode(JSON.stringify(msg)), sub.p256dh, sub.auth);
	const res = await fetcher(sub.endpoint, {
		method: 'POST',
		headers: {
			Authorization: `vapid t=${jwt}, k=${keys.publicKey}`,
			'Content-Encoding': 'aes128gcm',
			'Content-Type': 'application/octet-stream',
			TTL: String(24 * 3600),
			Urgency: msg.urgent ? 'high' : 'normal'
		},
		body
	});
	return res.status;
}

/** Sends to every device the owner turned notifications on for; forgets devices that are gone. */
export async function notifyOwner(db: D1Database, ownerId: string, msg: PushMessage, fetcher: Fetcher = fetch, now = Date.now()) {
	const subs = await db.prepare('SELECT endpoint, owner_id, p256dh, auth FROM push_subscriptions WHERE owner_id = ?').bind(ownerId).all<PushSubscriptionRow>();
	const rows = subs.results || [];
	if (!rows.length) return { sent: 0, removed: 0 };
	const keys = await getVapidKeys(db, now);
	let sent = 0;
	let removed = 0;
	for (const sub of rows) {
		try {
			const status = await sendPush(sub, msg, keys, fetcher, now);
			if (status === 404 || status === 410) {
				await db.prepare('DELETE FROM push_subscriptions WHERE endpoint = ?').bind(sub.endpoint).run();
				removed++;
			} else if (status >= 200 && status < 300) {
				sent++;
				await db.prepare('UPDATE push_subscriptions SET last_sent_at = ? WHERE endpoint = ?').bind(now, sub.endpoint).run();
			} else {
				console.warn('push rejected', status, new URL(sub.endpoint).host);
			}
		} catch (err) {
			console.warn('push failed', err);
		}
	}
	return { sent, removed };
}

/** Only real push services: stops the endpoint field being used to make the Worker call arbitrary URLs. */
export function isPushEndpoint(endpoint: string): boolean {
	try {
		const u = new URL(endpoint);
		if (u.protocol !== 'https:') return false;
		return [
			/(^|\.)googleapis\.com$/, // Chrome, Edge on Android
			/(^|\.)push\.services\.mozilla\.com$/, // Firefox
			/(^|\.)notify\.windows\.com$/, // Edge on Windows
			/(^|\.)push\.apple\.com$/ // Safari, iOS home-screen apps
		].some((re) => re.test(u.hostname));
	} catch {
		return false;
	}
}

export async function savePushSubscription(
	db: D1Database,
	ownerId: string,
	sub: { endpoint?: unknown; keys?: { p256dh?: unknown; auth?: unknown } },
	deviceLabel: string,
	now = Date.now()
) {
	const endpoint = String(sub.endpoint || '');
	const p256dh = String(sub.keys?.p256dh || '');
	const auth = String(sub.keys?.auth || '');
	if (!isPushEndpoint(endpoint)) throw new Error('Unsupported push service');
	if (fromB64url(p256dh).length !== 65 || fromB64url(auth).length !== 16) throw new Error('Bad subscription keys');
	await db
		.prepare(
			`INSERT INTO push_subscriptions (endpoint, owner_id, p256dh, auth, device_label, created_at)
			 VALUES (?, ?, ?, ?, ?, ?)
			 ON CONFLICT(endpoint) DO UPDATE SET owner_id = excluded.owner_id, p256dh = excluded.p256dh, auth = excluded.auth, device_label = excluded.device_label`
		)
		.bind(endpoint, ownerId, p256dh, auth, deviceLabel.slice(0, 120), now)
		.run();
}

/** Builds the notification for a file that just arrived through an upload link. */
export async function notifyUpload(db: D1Database, fileId: string, updated = false, fetcher: Fetcher = fetch, now = Date.now()) {
	const f = await db
		.prepare(
			`SELECT f.owner_id, f.name, f.description, f.folder_id, COALESCE(d.name, '') AS folder_name
			 FROM drive_files f LEFT JOIN drive_folders d ON d.id = f.folder_id WHERE f.id = ?`
		)
		.bind(fileId)
		.first<{ owner_id: string; name: string; description: string; folder_id: string; folder_name: string }>();
	if (!f) return { sent: 0, removed: 0 };
	const where = f.folder_name || 'My Drive';
	return notifyOwner(
		db,
		f.owner_id,
		{
			title: `${updated ? 'File updated' : 'New file'} in ${where}`,
			body: `${f.name}\n${f.description}`.trim(),
			url: f.folder_id ? `/cosmo?folder=${encodeURIComponent(f.folder_id)}` : '/cosmo',
			tag: `upload-${f.folder_id || 'root'}`
		},
		fetcher,
		now
	);
}
