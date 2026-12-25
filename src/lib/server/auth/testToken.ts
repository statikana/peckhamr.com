/** For tests: an owner API token with a known value, signed in like any other (X-Auth-Key or Bearer). */
import { sha256Hex } from '../platform/crypto.ts';
import { ensureOwnerSeed, FULL_SCOPES, OWNER_USER_ID } from './auth.ts';

export async function addOwnerToken(db: Database, token: string, scopes = FULL_SCOPES): Promise<string> {
	if (!token.startsWith('pk_')) throw new Error('API tokens start with pk_');
	await ensureOwnerSeed(db);
	await db
		.prepare('INSERT INTO api_tokens (id, user_id, name, token_hash, prefix, scopes, created_at, last_used_at) VALUES (?, ?, ?, ?, ?, ?, ?, 0)')
		.bind(`tok_test_${token.slice(3, 11)}`, OWNER_USER_ID, 'Test token', await sha256Hex(token), token.slice(0, 10), scopes, Date.now())
		.run();
	return token;
}
