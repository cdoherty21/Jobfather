-- Two-factor sign-in (TOTP authenticator apps) and in-app notifications.
ALTER TABLE users ADD COLUMN totp_secret TEXT;            -- encrypted with APP_ENCRYPTION_KEY
ALTER TABLE users ADD COLUMN totp_pending TEXT;           -- encrypted secret awaiting confirmation
ALTER TABLE users ADD COLUMN totp_enabled_at TEXT;
ALTER TABLE users ADD COLUMN totp_last_step INTEGER;      -- replay protection
ALTER TABLE users ADD COLUMN recovery_codes TEXT;         -- JSON array of SHA-256 hashes (single use)
CREATE TABLE login_challenges(token_hash TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id), expires_at TEXT NOT NULL, attempts INTEGER NOT NULL DEFAULT 0);

CREATE TABLE notifications(id TEXT PRIMARY KEY, user_id TEXT REFERENCES users(id), kind TEXT NOT NULL, title TEXT NOT NULL, body TEXT, link TEXT, dedupe_key TEXT UNIQUE, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP);
CREATE INDEX notifications_created ON notifications(created_at);
CREATE TABLE notification_reads(user_id TEXT NOT NULL REFERENCES users(id), last_read_at TEXT NOT NULL, PRIMARY KEY(user_id));
