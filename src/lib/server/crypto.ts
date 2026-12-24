/** Hashes, random ids and comparing secrets. */

export function timingSafeEqualStr(a: string, b: string): boolean {
	if (!a || !b || a.length !== b.length) return false;
	let diff = 0;
	for (let i = 0; i < a.length; i++) {
		diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
	}
	return diff === 0;
}

export async function sha256Hex(input: string | ArrayBuffer | Uint8Array): Promise<string> {
	const bytes =
		typeof input === 'string'
			? new TextEncoder().encode(input)
			: input instanceof Uint8Array
				? input
				: new Uint8Array(input);
	const digest = await crypto.subtle.digest('SHA-256', bytes as BufferSource);
	return Array.from(new Uint8Array(digest))
		.map((b) => b.toString(16).padStart(2, '0'))
		.join('');
}

export function randomHex(byteCount = 24): string {
	const buf = new Uint8Array(byteCount);
	crypto.getRandomValues(buf);
	return Array.from(buf)
		.map((b) => b.toString(16).padStart(2, '0'))
		.join('');
}

const PAIR_ALPHABET = '23456789ABCDEFGHJKMNPQRSTUVWXYZ';

export function randomPairCode(len = 6): string {
	const buf = new Uint8Array(len);
	crypto.getRandomValues(buf);
	let out = '';
	for (let i = 0; i < len; i++) {
		out += PAIR_ALPHABET[buf[i] % PAIR_ALPHABET.length];
	}
	return out;
}
