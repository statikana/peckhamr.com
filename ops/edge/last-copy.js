// The last copy: what visitors see of the public pages while the rig is off. Kept in Workers KV,
// filled by the Worker itself (`look`, from a cron trigger), used only when the rig doesn't answer
// (`fromCopy`).
//
// Studio and TeX do most of their work in the browser, so they're in it, and say what they can't do
// without the rig (`without`). Studio's big parts (video, sound, reading text, AVIF) are over
// BIGGEST_PART and stay out. What asks the rig for everything (Courses, Magic, Cosmo) can't be a copy.
//
// Nothing private can get in, because all of these have to hold:
//   - the address is on the list below;
//   - the Worker asked for it itself, with GET and without a cookie, so it got what everyone gets;
//   - the answer is a 200 from the site (x-peckhamr-origin), sets no cookie, and isn't no-store;
//   - `private` only passes for addresses that are on the list as such.
//
// In KV:
//   index       the copy as a whole: when, for each address its key, headers and what it needs, and
//               which parts were too big (`left`), so those aren't downloaded again every hour
//   look        a look that isn't finished
//   <address>#<fingerprint>, or the address alone for files that never change     the contents
// Contents are written first and `index` last, so a look that fails halfway changes nothing.
//
// What the free plan allows, and what this uses:
//   50 fetches and 10 ms of work a run: a run does 8 fetches (20 took 28 ms on 2026-12-26), the next
//   one goes on. An hourly look takes about four of the six runs in an hour, the first one after a
//   deploy an hour or two.
//   1,000 writes a day: about 50 when nothing changes (24 looks, each writes `look` and `index`). A
//   deploy changes every page and most scripts, about 100 more. However many there are, it stops at
//   WRITES_A_DAY, with the copy from before still whole.
//   100,000 reads a day: about 300 by the looks. While the rig is off one for each file, so about 50
//   for a visitor's first page: some 2,000 visitors a day. Past that they get the offline page.

/** What's kept. `private`: says "private" although it's the same for everyone (blog and work pages show Ryan his drafts, if he's signed in). */
const KEEP = [
	{ path: /^\/$/, page: true },
	{ path: /^\/(resume|terminal)\/$/, page: true },
	{ path: /^\/studio\/$/, page: true, without: 'Pictures and PDFs still work here. Video, sound, AVIF and reading text don’t.' },
	{ path: /^\/tex\/$/, page: true, without: 'The preview still works, making a PDF doesn’t.' },
	{ path: /^\/blog\/$/, page: true, private: true },
	{ path: /^\/blog\/(?!(write|picture)\/)[^/]+\/$/, page: true, private: true },
	{ path: /^\/work\/[^/]+\/$/, page: true, private: true },
	{ path: /^\/blog\/picture\/[^/]+$/, private: true },
	{ path: /^\/(manifest\.webmanifest|icon-192\.png|ryan_peckham_resume\.pdf)$/ },
	// The name has the contents' hash in it, so these are fetched once.
	{ path: /^\/_app\/immutable\/(assets|chunks|entry|nodes|workers)\/[\w.-]+$/, forever: true }
];
/** Where a look starts, and what the offline page links to. */
const START = { '/': 'Home', '/resume/': 'Résumé', '/blog/': 'Blog', '/studio/': 'Studio', '/tex/': 'TeX', '/terminal/': 'Terminal' };
const HEADERS = ['content-type', 'content-security-policy', 'strict-transport-security', 'x-content-type-options'];

const LOOK_EVERY = 55 * 60_000;
const LOOK_WITHIN = 3 * 3600_000;
/** Fetches a run. The tests set their own. */
export const limit = { fetches: 8 };
const WRITES_A_DAY = 900;
const ALL_WRITES_A_DAY = 950; // `index` and `look` may use the difference
const BIGGEST = 10_000_000;
const BIGGEST_PART = 1_500_000; // of the app: scripts, styles, fonts

export const keptAs = (path) => KEEP.find((k) => k.path.test(path));

/** Why an answer can't be kept, or '' if it can. */
export function refuses(rule, res) {
	const cache = (res.headers.get('cache-control') || '').toLowerCase();
	if (!rule) return 'not on the list';
	if (res.status !== 200) return `status ${res.status}`;
	if (!res.headers.has('x-peckhamr-origin')) return 'not from the site';
	if (res.headers.has('set-cookie')) return 'sets a cookie';
	if (cache.includes('no-store')) return 'no-store';
	if (cache.includes('private') && !rule.private) return 'private';
	return '';
}

/** The addresses on the list that this page, stylesheet or script asks for. */
export function needs(path, type, text) {
	const found = new Set();
	const add = (ref) => {
		const url = URL.parse(ref.replaceAll('&amp;', '&'), `https://peckhamr.com${path}`);
		if (url?.origin !== 'https://peckhamr.com') return;
		for (const p of [url.pathname, `${url.pathname}/`]) if (keptAs(p)) return void found.add(p);
	};
	let refs;
	if (type.includes('html')) refs = /\b(?:href|src)=["']([^"']+)|\burl\(["']?([^"')]+)/g;
	else if (type.includes('css')) refs = /\burl\(["']?([^"')]+\.woff2)/g;
	// The app's script can load every page there is. Before anything else it wants the first two parts: the layout and the error page.
	else if (path.includes('/entry/app.')) refs = /\bimport\(["'`](\.\.\/nodes\/[01]\.[^"'`]+)/g;
	else if (type.includes('javascript')) refs = /(?:\bfrom|\bimport|\bimport\(|\bnew URL\()\s*["'`](\.{1,2}\/[^"'`]+)/g;
	else return [];
	for (const m of text.matchAll(refs)) add(m[1] ?? m[2]);
	// A part that's loaded later comes with a list of what it needs, stylesheets too.
	if (type.includes('javascript') && !path.includes('/entry/')) for (const [, list] of text.matchAll(/\bm\.f=\[([^\]]*)\]/g)) for (const [, ref] of list.matchAll(/["']([^"']+)["']/g)) add(ref);
	if (type.includes('html')) {
		// A page's scripts are in an inline script, by their address from there.
		for (const m of text.matchAll(/\bimport\("([^"]+)"\)/g)) add(m[1]);
		// Posts come as Markdown and are drawn in the browser. The site finds pictures by their name (src/lib/blog/post.ts).
		for (const m of text.matchAll(/!\[\[([^\]|#]+)|!\[[^\]]*\]\(<?([^)>"\\]+)/g)) {
			const name = decoded((m[1] ?? m[2]).trim()).replace(/^.*\//, '');
			if (/\.(png|jpe?g|gif|webp|avif)$/i.test(name)) add(`/blog/picture/${encodeURIComponent(name)}`);
		}
	}
	return [...found];
}

const decoded = (s) => {
	try {
		return decodeURIComponent(s);
	} catch {
		return s; // a stray %
	}
};

/** Without what differs each time: the nonce for inline scripts, and addresses Cloudflare scrambles. */
export function steady(text, policy = '') {
	const nonce = /'nonce-([^']+)'/.exec(policy)?.[1];
	return (nonce ? text.replaceAll(nonce, '') : text).replace(/(data-cfemail="|email-protection#)[0-9a-f]+/g, '$1');
}

/** The body, or null once it's more than `most`: then the rest isn't downloaded. */
async function upTo(res, most) {
	const parts = [];
	let size = 0;
	for await (const part of res.body ?? []) {
		size += part.byteLength;
		if (size > most) return null; // leaving the loop cancels the body
		parts.push(part);
	}
	const all = new Uint8Array(size);
	let at = 0;
	for (const part of parts) all.set(part, at), (at += part.byteLength);
	return all.buffer;
}

async function fingerprint(data) {
	const hash = await crypto.subtle.digest('SHA-256', typeof data === 'string' ? new TextEncoder().encode(data) : data);
	return [...new Uint8Array(hash).slice(0, 10)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** Ends a run although nothing is wrong: the next one goes on. */
class Later extends Error {}

/**
 * One run: goes through the public pages from the start pages on, and puts what's new in KV.
 * `ask(path, headers)` fetches from the rig as the Worker, with no visitor behind it.
 */
export async function look(kv, ask, now = Date.now()) {
	const [index, begun] = await Promise.all([kv.get('index', 'json'), kv.get('look', 'json')]);
	if (!begun && index && now - index.at < LOOK_EVERY) return 'not yet';

	const day = new Date(now).toISOString().slice(0, 10);
	const count = [begun, index].find((x) => x?.day === day);
	const state = { began: begun?.began ?? now, version: '', day, writes: count?.writes ?? 0, files: {}, left: [] };
	const left = new Set([...(index?.left ?? []), ...(begun?.left ?? [])]);
	let fetches = 0;
	let news = false; // something was written that only `state` knows of

	const get = async (path, headers) => {
		if (fetches >= limit.fetches) throw new Later('more in the next run');
		fetches++;
		const res = await ask(path, headers).catch(() => null);
		if (!res?.headers.has('x-peckhamr-origin') || res.status >= 500) {
			await res?.body?.cancel();
			throw new Error(`${path}: ${res ? `answered ${res.status}` : 'no answer'}`);
		}
		return res;
	};
	const version = async () => (await (await get('/_app/version.json')).json()).version;
	const put = async (key, value, most = WRITES_A_DAY) => {
		if (state.writes >= most) throw new Later(`${state.writes} writes today, the rest tomorrow`);
		state.writes++;
		await kv.put(key, value);
	};

	/** Gets one address into the copy. False: it isn't there, or may not be kept. */
	const keep = async (path) => {
		const rule = keptAs(path);
		const known = index?.files[path];
		if (rule.forever && known) return (state.files[path] = known);
		if (left.has(path)) {
			if (!state.left.includes(path)) state.left.push(path);
			return false;
		}
		const same = known?.etag && !rule.page && index.version === state.version;
		const res = await get(path, same ? { 'if-none-match': known.etag } : {});
		if (same && res.status === 304) return (state.files[path] = known);
		const why = refuses(rule, res);
		if (why) await res.body?.cancel();
		const data = why ? null : await upTo(res, rule.forever ? BIGGEST_PART : BIGGEST);
		if (!data) {
			console.log(`not kept: ${path}: ${why || 'too big'}`);
			if (!why && rule.forever) left.add(path), state.left.push(path), (news = true);
			return false;
		}
		const type = res.headers.get('content-type') || '';
		const text = /html|css|javascript/.test(type) ? new TextDecoder().decode(data) : '';
		const policy = res.headers.get('content-security-policy') ?? '';
		const key = rule.forever ? path : `${path}#${await fingerprint(rule.page ? steady(text, policy) + steady(policy, policy) : data)}`;
		if (known?.key !== key) {
			await put(key, data);
			news = true;
		}
		// A page goes with the policy it came with: that names the page's own nonce.
		const headers = rule.page && known?.key === key ? known.headers : Object.fromEntries(HEADERS.flatMap((h) => (res.headers.has(h) ? [[h, res.headers.get(h)]] : [])));
		return (state.files[path] = { key, headers, needs: needs(path, type, text), etag: rule.page ? undefined : (res.headers.get('etag') ?? undefined) });
	};

	try {
		state.version = await version();
		// Going on with a look: scripts and fonts are good whenever they were fetched, the rest only
		// if it's from this version and recent.
		const recent = begun?.version === state.version && now - begun.began < LOOK_WITHIN;
		if (!recent) state.began = now;
		for (const [path, file] of Object.entries(begun?.files ?? {})) if (recent || keptAs(path)?.forever) state.files[path] = file;

		const done = {};
		const asked = new Set(Object.keys(START));
		let next = [...asked];
		while (next.length) {
			const batch = next.splice(0, 5);
			const got = await Promise.allSettled(batch.map(async (path) => [path, state.files[path] ?? (await keep(path))]));
			const stopped = got.filter((r) => r.status === 'rejected').map((r) => r.reason);
			if (stopped.length) throw stopped.find((e) => !(e instanceof Later)) ?? stopped[0];
			for (const [path, file] of got.map((r) => r.value)) {
				if (!file) continue;
				done[path] = file;
				for (const p of file.needs) if (!asked.has(p)) next.push(p), asked.add(p);
			}
		}
		// A deploy in the middle: half of this is from the version before.
		if ((await version()) !== state.version) throw new Later('a new version came in between');
		await put('index', JSON.stringify({ at: now, version: state.version, day, writes: state.writes + 1, files: done, left: state.left }), ALL_WRITES_A_DAY);
		if (begun) await kv.delete('look');
		await tidy(kv, index, done);
		return `${Object.keys(done).length} files, ${fetches} fetched`;
	} catch (err) {
		if ((news || fetches === limit.fetches) && state.writes < ALL_WRITES_A_DAY) {
			state.writes++;
			await kv.put('look', JSON.stringify(state));
		}
		if (err instanceof Later) return err.message;
		throw err;
	}
}

/** Throws out what's no longer in the copy. What the copy before used stays until the next look: other places may still read that. */
async function tidy(kv, before, files) {
	const used = new Set(['index', 'look', ...Object.values(before?.files ?? {}).map((f) => f.key), ...Object.values(files).map((f) => f.key)]);
	const { keys } = await kv.list();
	for (const { name } of keys) if (!used.has(name)) await kv.delete(name);
}

/** `index` for a minute, so a page's fifty files don't each read it. */
export const read = { at: 0, index: null };
const indexOf = async (kv, now) => {
	if (now - read.at > 60_000) Object.assign(read, { index: await kv.get('index', 'json'), at: now });
	return read.index;
};

/** The pages that work without the rig: [address, name]. */
export async function stillThere(kv, now = Date.now()) {
	try {
		const files = (await indexOf(kv, now))?.files ?? {};
		return Object.entries(START).filter(([path]) => files[path]);
	} catch {
		return [];
	}
}

/** The kept answer for a visitor, or null. */
export async function fromCopy(request, kv, now = Date.now()) {
	if (!kv || request.method !== 'GET') return null;
	try {
		const { pathname, search } = new URL(request.url);
		const rule = keptAs(pathname) ?? keptAs(`${pathname}/`);
		if (!rule) return null;
		const index = await indexOf(kv, now);
		const file = index?.files[pathname];
		if (!file) return index?.files[`${pathname}/`] ? new Response(null, { status: 308, headers: { Location: `${pathname}/${search}`, 'Cache-Control': 'no-store' } }) : null;
		const data = await kv.get(file.key, 'arrayBuffer');
		if (!data) return null;
		const headers = { ...file.headers, 'Cache-Control': rule.forever ? 'public, max-age=31536000, immutable' : 'no-store', 'X-Peckhamr-Copy': new Date(index.at).toISOString() };
		return new Response(rule.page ? withLine(new TextDecoder().decode(data), index.at, rule.without) : data, { headers });
	} catch (err) {
		console.error('last copy:', err);
		return null;
	}
}

/** Says that it's a copy, above the page. Links load whole pages: the parts SvelteKit would fetch aren't kept. */
function withLine(html, at, without) {
	const when = new Date(at).toLocaleString('en-US', { timeZone: 'America/Detroit', month: 'long', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZoneName: 'short' });
	const line = `<p role="status" data-nosnippet style="margin:0;padding:.6rem 1rem;text-align:center;font:14px/1.45 system-ui,sans-serif;background:var(--mp-bg-subtle,#403e41);color:var(--ink,#fcfcfa);border-bottom:1px solid var(--line,#5b595c)">This is a copy from ${when}. The computer this site runs on is off or restarting right now.${without ? ` ${without}` : ''}</p>`;
	return html.replace(/<body\b([^>]*)>/, (_, rest) => `<body data-sveltekit-reload${rest}>${line}`);
}
