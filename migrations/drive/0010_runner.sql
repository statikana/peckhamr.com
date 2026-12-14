-- Rig runner (separate repo): jobs carry a ticket signed with RUNNER_SECRET and are claimed
-- atomically, so a job runs once and only within its ticket's limits. Additive only.
ALTER TABLE studio_jobs ADD COLUMN ticket TEXT NOT NULL DEFAULT '';      -- signed JSON; '' = old poller job
ALTER TABLE studio_jobs ADD COLUMN claimed_by TEXT NOT NULL DEFAULT '';  -- runner name
ALTER TABLE studio_jobs ADD COLUMN claimed_at INTEGER NOT NULL DEFAULT 0;
ALTER TABLE studio_jobs ADD COLUMN attempts INTEGER NOT NULL DEFAULT 0;
CREATE INDEX IF NOT EXISTS idx_studio_jobs_queue ON studio_jobs(status, op, created_at);

-- Access keys may compile TeX to PDF on the rig.
ALTER TABLE drive_keys ADD COLUMN can_tex INTEGER NOT NULL DEFAULT 0;
