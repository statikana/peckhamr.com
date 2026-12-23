-- How a session began: 'google:<id>' / 'github:<id>', or '' (pairing code, sync key, older sessions).
ALTER TABLE sessions ADD COLUMN signed_in_with TEXT NOT NULL DEFAULT '';

-- The switch that lets the rig's files be opened from outside Tailscale (/cosmo/rig). One row.
CREATE TABLE IF NOT EXISTS rig_access (
	id INTEGER PRIMARY KEY CHECK (id = 1),
	open_until INTEGER NOT NULL DEFAULT 0,
	changed_at INTEGER NOT NULL DEFAULT 0
);
