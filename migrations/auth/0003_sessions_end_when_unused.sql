-- Sign-ins now end after 30 days unused (Magic guests: 7), counted from when they were last seen,
-- instead of 90 days that were renewed only near the end. Existing ones get the same limit.
UPDATE sessions SET expires_at = MIN(expires_at, last_seen_at + 604800000)
	WHERE user_id IN (SELECT id FROM users WHERE role = 'guest');
UPDATE sessions SET expires_at = MIN(expires_at, last_seen_at + 2592000000)
	WHERE user_id NOT IN (SELECT id FROM users WHERE role = 'guest');
