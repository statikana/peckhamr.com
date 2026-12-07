-- ============================================================================
-- peckhamr.com Cloudflare D1 Domain Schemas (all snake_case)
-- Binary objects (Drive files, Note slide assets, Note uploads, Media jobs)
-- live in Cloudflare R2 bucket `cosmo-drive` (binding: DRIVE_BUCKET).
-- ============================================================================

-- 1. peckhamr_auth (binding: AUTH_DB) — Unified Site Auth, Linked Accounts & Pairing
CREATE TABLE IF NOT EXISTS users (
    id TEXT PRIMARY KEY,
    role TEXT NOT NULL DEFAULT 'user', -- 'owner' | 'user' | 'guest'
    username TEXT NOT NULL,
    primary_email TEXT DEFAULT '',
    avatar_url TEXT DEFAULT '',
    stats_json TEXT DEFAULT '{}',
    created_at INTEGER NOT NULL,
    last_login_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS user_identities (
    provider TEXT NOT NULL,            -- 'google' | 'github' | 'email_alias'
    provider_id TEXT NOT NULL,
    email TEXT DEFAULT '',
    user_id TEXT NOT NULL,
    display_name TEXT DEFAULT '',
    avatar_url TEXT DEFAULT '',
    linked_at INTEGER NOT NULL,
    PRIMARY KEY (provider, provider_id)
);

CREATE TABLE IF NOT EXISTS sessions (
    token TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    device_label TEXT DEFAULT '',
    user_agent TEXT DEFAULT '',
    created_at INTEGER NOT NULL,
    last_seen_at INTEGER NOT NULL,
    expires_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS device_pair_codes (
    code TEXT PRIMARY KEY,
    poll_secret TEXT NOT NULL,
    device_label TEXT DEFAULT '',
    status TEXT NOT NULL DEFAULT 'pending',
    approved_user_id TEXT DEFAULT '',
    issued_session_token TEXT DEFAULT '',
    created_at INTEGER NOT NULL,
    expires_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS api_tokens (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    name TEXT NOT NULL,
    token_hash TEXT NOT NULL UNIQUE,
    prefix TEXT NOT NULL,
    scopes TEXT NOT NULL DEFAULT 'drive,notes,device',
    created_at INTEGER NOT NULL,
    last_used_at INTEGER DEFAULT 0
);

-- 2. peckhamr_drive (binding: DRIVE_DB) — Cosmo Cloud Drive, Share Links & Device Bridge
CREATE TABLE IF NOT EXISTS drive_folders (
    id TEXT PRIMARY KEY,
    parent_id TEXT NOT NULL DEFAULT '',
    owner_id TEXT NOT NULL,
    name TEXT NOT NULL,
    color TEXT DEFAULT '',
    starred INTEGER NOT NULL DEFAULT 0,
    trashed_at INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS drive_files (
    id TEXT PRIMARY KEY,
    folder_id TEXT NOT NULL DEFAULT '',
    owner_id TEXT NOT NULL,
    name TEXT NOT NULL,
    mime_type TEXT NOT NULL DEFAULT 'application/octet-stream',
    size_bytes INTEGER NOT NULL DEFAULT 0,
    r2_key TEXT NOT NULL,
    sha256 TEXT DEFAULT '',
    starred INTEGER NOT NULL DEFAULT 0,
    description TEXT DEFAULT '',
    source_device TEXT DEFAULT 'web',
    trashed_at INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS drive_shares (
    token TEXT PRIMARY KEY,
    target_type TEXT NOT NULL,         -- 'file' | 'folder'
    target_id TEXT NOT NULL,
    owner_id TEXT NOT NULL,
    label TEXT DEFAULT '',
    expires_at INTEGER NOT NULL DEFAULT 0,
    download_count INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS device_state (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL DEFAULT '',
    updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS media_jobs (
    id TEXT PRIMARY KEY,
    filename TEXT NOT NULL,
    mime_type TEXT NOT NULL,
    options_json TEXT DEFAULT '{}',
    input_r2_key TEXT NOT NULL,
    output_r2_key TEXT DEFAULT '',
    output_filename TEXT DEFAULT '',
    output_mime TEXT DEFAULT '',
    status TEXT NOT NULL DEFAULT 'queued',
    summary_json TEXT DEFAULT '{}',
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
);

-- 3. peckhamr_notes (binding: NOTES_DB) — Class Notes Vault, Handwritten Scan Inbox & Course Plans
CREATE TABLE IF NOT EXISTS notes (
    path TEXT PRIMARY KEY,
    course TEXT NOT NULL,
    title TEXT NOT NULL,
    content TEXT NOT NULL,
    sha256 TEXT NOT NULL,
    size_bytes INTEGER DEFAULT 0,
    updated_at INTEGER NOT NULL,
    doc_date TEXT DEFAULT '',
    tags_json TEXT DEFAULT '[]'
);

CREATE TABLE IF NOT EXISTS note_assets (
    path TEXT PRIMARY KEY,
    mime_type TEXT NOT NULL,
    sha256 TEXT NOT NULL,
    size_bytes INTEGER DEFAULT 0,
    r2_key TEXT NOT NULL,
    updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS note_edits (
    id TEXT PRIMARY KEY,
    op TEXT NOT NULL,
    path TEXT NOT NULL,
    old_path TEXT DEFAULT '',
    course TEXT NOT NULL,
    title TEXT NOT NULL,
    content TEXT NOT NULL,
    base_sha256 TEXT DEFAULT '',
    new_sha256 TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending',
    detail TEXT DEFAULT '',
    created_at INTEGER NOT NULL,
    applied_at INTEGER DEFAULT 0
);

CREATE TABLE IF NOT EXISTS note_uploads (
    id TEXT PRIMARY KEY,
    filename TEXT NOT NULL,
    mime_type TEXT NOT NULL,
    r2_key TEXT NOT NULL,
    voice_r2_key TEXT DEFAULT '',
    course_hint TEXT DEFAULT 'auto',
    auto_route INTEGER DEFAULT 1,
    note_text TEXT DEFAULT '',
    size_bytes INTEGER DEFAULT 0,
    status TEXT NOT NULL DEFAULT 'queued',
    routed_to TEXT DEFAULT '',
    badge TEXT DEFAULT '',
    summary TEXT DEFAULT '',
    created_at INTEGER NOT NULL,
    synced_at INTEGER DEFAULT 0
);

CREATE TABLE IF NOT EXISTS notes_meta (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL,
    updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS course_plan_snapshots (
    id TEXT PRIMARY KEY,
    title TEXT NOT NULL DEFAULT 'Shared Course Plan',
    plan_json TEXT NOT NULL,
    owner_id TEXT DEFAULT NULL,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS course_user_plans (
    user_id TEXT PRIMARY KEY,
    title TEXT NOT NULL DEFAULT 'My Course Plan',
    plan_json TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
);

-- 4. peckhamr_magic (binding: MAGIC_DB) — MTG Commander Arena
CREATE TABLE IF NOT EXISTS magic_decks (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    name TEXT NOT NULL,
    description TEXT DEFAULT '',
    commanders_json TEXT NOT NULL,
    cards_json TEXT NOT NULL,
    color_identity TEXT NOT NULL,
    card_count INTEGER DEFAULT 100,
    is_legal INTEGER DEFAULT 1,
    validation_errors_json TEXT DEFAULT '[]',
    win_count INTEGER DEFAULT 0,
    play_count INTEGER DEFAULT 0,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS magic_lobbies (
    code TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    host_user_id TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'waiting',
    is_private INTEGER DEFAULT 1,
    rules_json TEXT NOT NULL,
    seats_json TEXT NOT NULL,
    game_state_json TEXT DEFAULT '',
    version INTEGER DEFAULT 1,
    bot_resume_at INTEGER DEFAULT NULL,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS magic_chat_messages (
    id TEXT PRIMARY KEY,
    lobby_code TEXT NOT NULL,
    user_id TEXT NOT NULL,
    username TEXT NOT NULL,
    avatar_url TEXT DEFAULT '',
    seat_idx INTEGER DEFAULT -1,
    kind TEXT DEFAULT 'chat',
    message TEXT NOT NULL,
    created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS magic_card_images (
    key TEXT PRIMARY KEY,
    image_url TEXT NOT NULL,
    art_crop_url TEXT NOT NULL,
    updated_at INTEGER NOT NULL
);
