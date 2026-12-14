-- Web Push for the Drive owner (new upload-link files). Additive only.

-- Browsers/devices that asked to be notified. Rows are removed when the push service says the
-- subscription is gone (404/410).
CREATE TABLE IF NOT EXISTS push_subscriptions (
	endpoint TEXT PRIMARY KEY,
	owner_id TEXT NOT NULL,
	p256dh TEXT NOT NULL,
	auth TEXT NOT NULL,
	device_label TEXT NOT NULL DEFAULT '',
	created_at INTEGER NOT NULL,
	last_sent_at INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_push_subscriptions_owner ON push_subscriptions(owner_id);

-- Keys the app generates for itself (the VAPID signing key pair for Web Push).
CREATE TABLE IF NOT EXISTS app_keys (
	name TEXT PRIMARY KEY,
	value TEXT NOT NULL,
	created_at INTEGER NOT NULL
);
