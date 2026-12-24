import type { RequestHandler } from '@sveltejs/kit';
import { getEnvVar } from '../../../../lib/server/cf.ts';

// eBay's verification challenge calls the exact URL without a trailing slash;
// avoid SvelteKit's root `trailingSlash = 'always'` redirect.
export const trailingSlash = 'ignore';

async function sha256Hex(input: string): Promise<string> {
	const data = new TextEncoder().encode(input);
	const digest = await crypto.subtle.digest('SHA-256', data);
	return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
}

/**
 * eBay Marketplace Account Deletion / Closure Notification challenge verification.
 * eBay sends: GET ?challenge_code=<code_string>
 * Expects 200 JSON: { "challengeResponse": sha256(challengeCode + verificationToken + endpoint) }
 */
export const GET: RequestHandler = async ({ url, platform }) => {
	const challengeCode = url.searchParams.get('challenge_code');
	if (!challengeCode) {
		return new Response(JSON.stringify({ ok: false, error: 'Missing challenge_code' }), {
			status: 400,
			headers: { 'Content-Type': 'application/json' }
		});
	}

	const verificationToken = getEnvVar(platform, 'EBAY_VERIFICATION_TOKEN').trim();
	if (!verificationToken) {
		return new Response(JSON.stringify({ ok: false, error: 'EBAY_VERIFICATION_TOKEN not configured' }), {
			status: 503,
			headers: { 'Content-Type': 'application/json' }
		});
	}

	const endpoint = getEnvVar(platform, 'EBAY_DELETION_ENDPOINT').trim() || `${url.origin}${url.pathname}`;
	const challengeResponse = await sha256Hex(`${challengeCode}${verificationToken}${endpoint}`);

	return new Response(JSON.stringify({ challengeResponse }), {
		status: 200,
		headers: { 'Content-Type': 'application/json' }
	});
};

/**
 * eBay Marketplace Account Deletion / Closure Notification webhook.
 * No eBay user data is persisted, so acknowledge receipt with 200 OK.
 */
export const POST: RequestHandler = async () => {
	return new Response(JSON.stringify({ ok: true }), {
		status: 200,
		headers: { 'Content-Type': 'application/json' }
	});
};
