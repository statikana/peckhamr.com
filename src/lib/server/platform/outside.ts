/**
 * Fetches a page from the internet, whatever address someone put in a link. The only way the site reads an outside page.
 *
 * The danger is an address that leads back in: to the rig, the home network or the tailnet. So where a name leads is
 * checked by the lookup the connection itself uses, which leaves no moment for it to change in between, and again on every
 * redirect. IPv4 only: the rig's firewall refuses this service IPv6, and it leaves fewer ways to write an address.
 *
 * Nothing about who's asking goes along: no cookies, no address it came from, and a name that says what it is.
 */
import { lookup as systemLookup } from 'node:dns';
import http from 'node:http';
import https from 'node:https';
import { BlockList, isIP, type LookupFunction } from 'node:net';
import type { Readable } from 'node:stream';
import { createBrotliDecompress, createGunzip, createInflate } from 'node:zlib';

const AGENT = 'Mozilla/5.0 (compatible; RecipeReader/1.0)';
const MOST_REDIRECTS = 5;
const MOST_MS = 15_000;
/** After unpacking. What comes after it isn't read. */
const MOST_BYTES = 5 * 1024 * 1024;

/**
 * address: not one on the internet. missing: there's no page. refused: the site turns us away, so a copy may help.
 * type: something else than a page. away: no answer, or not in time.
 */
export type Why = 'address' | 'missing' | 'refused' | 'type' | 'away';

/** Its message is fit to show to who asked. */
export class OutsideError extends Error {
	readonly why: Why;
	constructor(why: Why, message: string) {
		super(message);
		this.name = 'OutsideError';
		this.why = why;
	}
}

// Everything that isn't the public internet: private, loopback, link-local, the tailnet, test and benchmark nets, multicast.
const INSIDE = new BlockList();
for (const [net, bits] of [
	['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.0.2.0', 24], ['192.88.99.0', 24],
	['192.168.0.0', 16], ['198.18.0.0', 15], ['198.51.100.0', 24], ['203.0.113.0', 24], ['224.0.0.0', 4], ['240.0.0.0', 4]
] as const)
	INSIDE.addSubnet(net, bits, 'ipv4');
const isPublic = (ip: string) => isIP(ip) === 4 && !INSIDE.check(ip, 'ipv4');
const inside = () => new OutsideError('address', 'That address isn’t a page on the internet.');

export interface Guard {
	/** Throws for an address that isn't even looked up. */
	check(url: URL): void;
	lookup: LookupFunction;
}
export const publicOnly: Guard = {
	check(url) {
		// An address in numbers is never looked up, so it's checked here. The URL parser has made 0x7f.1 and 2130706433 plain already.
		const numbers = url.hostname.startsWith('[') || isIP(url.hostname) ? !isPublic(url.hostname) : false;
		if (!/^https?:$/.test(url.protocol) || url.port || url.username || url.password || numbers) throw inside();
	},
	lookup(hostname, options, callback) {
		systemLookup(hostname, { family: 4, all: true }, (err, found) => {
			// One that leads inside is enough: a name with both is a trick.
			if (!err && (!found.length || found.some((a) => !isPublic(a.address)))) err = inside();
			if (err) callback(err, '');
			else if (options.all) callback(null, found);
			else callback(null, found[0].address, 4);
		});
	}
};

const REFUSED = new Set([401, 402, 403, 405, 406, 409, 418, 420, 421, 423, 425, 429, 430, 451]);
const UNPACK: Record<string, () => NodeJS.ReadWriteStream & Readable> = { gzip: createGunzip, 'x-gzip': createGunzip, deflate: createInflate, br: createBrotliDecompress };

function request(url: URL, accept: string, signal: AbortSignal, guard: Guard): Promise<http.IncomingMessage> {
	guard.check(url);
	return new Promise((resolve, reject) => {
		(url.protocol === 'https:' ? https : http)
			.get(
				url,
				{
					signal,
					agent: false,
					family: 4,
					lookup: guard.lookup,
					// Some shops send more than Node takes by default.
					maxHeaderSize: 64 * 1024,
					headers: { 'User-Agent': AGENT, Accept: accept, 'Accept-Language': 'en-US,en;q=0.8', 'Accept-Encoding': 'gzip, deflate, br' }
				},
				resolve
			)
			.on('error', reject);
	});
}

async function bytesOf(res: http.IncomingMessage): Promise<Buffer> {
	const unpack = UNPACK[res.headers['content-encoding']?.trim().toLowerCase() ?? ''];
	const body: Readable = unpack ? res.on('error', (err) => body.destroy(err)).pipe(unpack()) : res;
	const chunks: Buffer[] = [];
	let size = 0;
	try {
		for await (const chunk of body as AsyncIterable<Buffer>) {
			chunks.push(chunk);
			if ((size += chunk.length) >= MOST_BYTES) break;
		}
	} finally {
		res.destroy();
	}
	return Buffer.concat(chunks).subarray(0, MOST_BYTES);
}

/** By what the server says, or else the page itself. Old pages aren't always UTF-8. */
function decoded(bytes: Buffer, type: string): string {
	const named = /charset\s*=\s*["']?([\w-]+)/i;
	const charset = (named.exec(type) ?? named.exec(bytes.subarray(0, 4096).toString('latin1')))?.[1] ?? 'utf-8';
	try {
		return new TextDecoder(charset).decode(bytes);
	} catch {
		return new TextDecoder().decode(bytes);
	}
}

export interface OutsidePage {
	/** Where it was in the end, after any redirects. */
	url: string;
	text: string;
}
interface Options {
	json?: boolean;
	signal?: AbortSignal;
	/** Tests bring their own, to reach the server they start. */
	guard?: Guard;
}

export async function fetchOutside(address: string, { json = false, signal, guard = publicOnly }: Options = {}): Promise<OutsidePage> {
	if (!URL.canParse(address)) throw inside();
	let url = new URL(address);
	const late = AbortSignal.timeout(MOST_MS);
	const either = signal ? AbortSignal.any([signal, late]) : late;
	try {
		for (let i = 0; i <= MOST_REDIRECTS; i++) {
			const res = await request(url, json ? 'application/json' : 'text/html,application/xhtml+xml', either, guard);
			const status = res.statusCode ?? 0;
			const to = res.headers.location;
			if (status >= 300 && status < 400 && to) {
				res.destroy();
				if (!URL.canParse(to, url)) break;
				url = new URL(to, url);
				continue;
			}
			const type = res.headers['content-type'] ?? '';
			const right = json ? /json/i.test(type) : !type || /html/i.test(type);
			if (status === 200 && right) return { url: url.href, text: decoded(await bytesOf(res), type) };
			res.destroy();
			if (status === 404 || status === 410) throw new OutsideError('missing', 'There’s no page at that address.');
			if (REFUSED.has(status) || status >= 500) throw new OutsideError('refused', `The site turned the rig away (${status}).`);
			if (status === 200) throw new OutsideError('type', /pdf/i.test(type) ? 'That’s a PDF, not a page.' : 'That’s a file, not a page.');
			throw new OutsideError('away', `The site gave an answer that makes no sense (${status}).`);
		}
		throw new OutsideError('refused', 'The site keeps sending the rig from one address to the next.');
	} catch (err) {
		if (err instanceof OutsideError || signal?.aborted) throw err;
		throw new OutsideError('away', late.aborted ? 'The site didn’t answer in 15 seconds.' : 'The site can’t be reached. Is the address right?');
	}
}
