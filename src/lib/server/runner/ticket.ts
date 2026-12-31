/**
 * Tickets for the rig runner (separate repo, ~/statikana/rig-runner). The site signs every job
 * it queues for the runner; the runner refuses a job whose ticket doesn't verify, has expired,
 * names a type it doesn't run, or asks for more than that type allows.
 *
 * Signature: base64url(HMAC-SHA256(RUNNER_SECRET, canonical JSON of the ticket without "sig")).
 * Canonical JSON: object keys sorted (by UTF-16 code unit, which equals byte order for the
 * ASCII keys used here), no whitespace, integers only (no floats), strings escaped as
 * JSON.stringify does. The Rust runner implements the same rule; both test against the same
 * vector (RUNNER_TICKET_VECTOR below, mirrored in rig-runner/tests/vectors.json). The limits of each
 * type have to match ~/statikana/rig-runner/src/ticket.rs too.
 */
import { createHash } from 'node:crypto';
import { MB } from '../cosmo/keys.ts';

export const TICKET_VERSION = 1;
/** How long a queued job's ticket stays valid. */
export const TICKET_TTL_MS = 24 * 3600 * 1000;

export interface RunnerLimits {
	max_seconds: number;
	max_memory_mb: number;
	max_output_bytes: number;
	gpu: boolean;
}

/** Job types the runner knows, with the most each may use. The runner keeps its own copy of these ceilings. */
export const RUNNER_TYPES: Record<string, RunnerLimits> = {
	tex: { max_seconds: 120, max_memory_mb: 2048, max_output_bytes: 50 * MB, gpu: false },
	// Studio. The GPU is for speech recognition, which a conversion needs too when it draws subtitles
	// (queueJob leaves it out otherwise). The vision model behind ocr runs outside the job.
	convert: { max_seconds: 3600, max_memory_mb: 12288, max_output_bytes: 4096 * MB, gpu: true },
	transcribe: { max_seconds: 3600, max_memory_mb: 12288, max_output_bytes: 4096 * MB, gpu: true },
	ocr: { max_seconds: 900, max_memory_mb: 8192, max_output_bytes: 4096 * MB, gpu: false },
	// Class notes, for the owner only (notes/jobs.ts).
	note_photo: { max_seconds: 900, max_memory_mb: 8192, max_output_bytes: 64 * MB, gpu: false },
	lecture_notes: { max_seconds: 4 * 3600, max_memory_mb: 12288, max_output_bytes: 1024 * MB, gpu: true },
	// A few pages of a file, for search and Ask (search/pages.ts).
	read_pages: { max_seconds: 1800, max_memory_mb: 4096, max_output_bytes: 16 * MB, gpu: false }
};

export type TicketValue = string | number | boolean | null | TicketValue[] | { [k: string]: TicketValue };

export interface TicketPayload {
	v: number;
	job: string;
	type: string;
	input: { r2_key: string; bytes: number; sha256: string; name: string };
	options: Record<string, TicketValue>;
	limits: RunnerLimits;
	caller: { kind: 'owner' | 'key'; ref: string };
	issued_at: number;
	expires_at: number;
}

export type Ticket = TicketPayload & { sig: string };

export function canonicalJson(v: unknown): string {
	if (v === null) return 'null';
	if (typeof v === 'boolean') return v ? 'true' : 'false';
	if (typeof v === 'number') {
		if (!Number.isSafeInteger(v)) throw new Error('canonical JSON allows integers only');
		return String(v);
	}
	if (typeof v === 'string') return JSON.stringify(v);
	if (Array.isArray(v)) return `[${v.map(canonicalJson).join(',')}]`;
	if (typeof v === 'object') {
		const entries = Object.entries(v as Record<string, unknown>)
			.filter(([, x]) => x !== undefined)
			.sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
		return `{${entries.map(([k, x]) => `${JSON.stringify(k)}:${canonicalJson(x)}`).join(',')}}`;
	}
	throw new Error(`canonical JSON can't encode ${typeof v}`);
}

function b64url(bytes: ArrayBuffer): string {
	let s = '';
	for (const b of new Uint8Array(bytes)) s += String.fromCharCode(b);
	return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

async function hmac(secret: string, message: string): Promise<string> {
	const enc = new TextEncoder();
	const key = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
	return b64url(await crypto.subtle.sign('HMAC', key, enc.encode(message)));
}

export async function signTicket(payload: TicketPayload, secret: string): Promise<Ticket> {
	if (!secret) throw new Error('RUNNER_SECRET is not set');
	return { ...payload, sig: await hmac(secret, canonicalJson(payload)) };
}

export async function verifyTicket(ticket: Ticket, secret: string): Promise<boolean> {
	const { sig, ...payload } = ticket;
	const want = await hmac(secret, canonicalJson(payload));
	if (want.length !== sig.length) return false;
	let diff = 0;
	for (let i = 0; i < want.length; i++) diff |= want.charCodeAt(i) ^ sig.charCodeAt(i);
	return diff === 0;
}

/** For files too big to hold in memory. */
export async function sha256Stream(data: ReadableStream): Promise<{ sha256: string; bytes: number }> {
	const hash = createHash('sha256');
	let bytes = 0;
	for await (const chunk of data as unknown as AsyncIterable<Uint8Array>) {
		hash.update(chunk);
		bytes += chunk.byteLength;
	}
	return { sha256: hash.digest('hex'), bytes };
}

export async function sha256Hex(data: ArrayBuffer): Promise<string> {
	const d = new Uint8Array(await crypto.subtle.digest('SHA-256', data));
	return [...d].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** A fixed example both repos check, so the two signing implementations can't drift. */
export const RUNNER_TICKET_VECTOR = {
	secret: 'test-secret-do-not-use',
	payload: {
		v: 1,
		job: 'sjob_test_0001',
		type: 'tex',
		input: { r2_key: 'studio-jobs/sjob_test_0001/in', bytes: 1234, sha256: 'ab'.repeat(32), name: 'paper "draft" é.zip' },
		options: { main: 'paper.tex', engine: 'pdflatex' },
		limits: { max_seconds: 120, max_memory_mb: 2048, max_output_bytes: 52428800, gpu: false },
		caller: { kind: 'key', ref: '0123abcd' },
		issued_at: 1797220000000,
		expires_at: 1797306400000
	} satisfies TicketPayload
};
