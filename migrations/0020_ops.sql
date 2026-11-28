-- Operations: a small log of unexpected server errors (shown in Settings → Usage & health), and indexes
-- used by the daily clean-up. Additive only.
CREATE TABLE app_errors(id INTEGER PRIMARY KEY AUTOINCREMENT, source TEXT NOT NULL, message TEXT NOT NULL, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP);
CREATE INDEX app_errors_created ON app_errors(created_at);
CREATE INDEX IF NOT EXISTS audit_log_created ON audit_log(created_at);
CREATE INDEX IF NOT EXISTS sessions_expires ON sessions(expires_at);
CREATE INDEX IF NOT EXISTS automation_events_created ON automation_events(created_at);
