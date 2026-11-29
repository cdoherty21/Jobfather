-- Team accounts: sign in with email, employees can sign themselves up (an owner approves them first), and
-- forgotten passwords are reset with a single-use emailed link. Existing accounts stay approved.
ALTER TABLE users ADD COLUMN email TEXT;
CREATE UNIQUE INDEX users_email ON users(lower(email)) WHERE email IS NOT NULL;
ALTER TABLE users ADD COLUMN approved INTEGER NOT NULL DEFAULT 1 CHECK(approved IN (0,1));
-- Only a hash of each link's token is stored. purpose: 'reset' (forgot password, 1 hour) or 'invite' (set your
-- first password, 7 days). A link works once.
CREATE TABLE password_resets(token_hash TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id),
 purpose TEXT NOT NULL CHECK(purpose IN ('reset','invite')), expires_at TEXT NOT NULL, used_at TEXT,
 created_by TEXT REFERENCES users(id), created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP);
CREATE INDEX password_resets_user ON password_resets(user_id);
