-- Phone/desktop alerts (Web Push) and optional location on clock in/out (only with the employee's consent).
CREATE TABLE push_subscriptions(id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id), endpoint TEXT NOT NULL UNIQUE, p256dh TEXT NOT NULL, auth TEXT NOT NULL,
 user_agent TEXT, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, last_ok_at TEXT, failures INTEGER NOT NULL DEFAULT 0);
CREATE INDEX push_subscriptions_user ON push_subscriptions(user_id);
ALTER TABLE notifications ADD COLUMN pushed_at TEXT;
CREATE INDEX notifications_unpushed ON notifications(pushed_at) WHERE pushed_at IS NULL;
ALTER TABLE users ADD COLUMN location_consent_at TEXT;
ALTER TABLE time_entries ADD COLUMN start_lat REAL;
ALTER TABLE time_entries ADD COLUMN start_lng REAL;
ALTER TABLE time_entries ADD COLUMN start_accuracy_m INTEGER;
ALTER TABLE time_entries ADD COLUMN end_lat REAL;
ALTER TABLE time_entries ADD COLUMN end_lng REAL;
ALTER TABLE time_entries ADD COLUMN end_accuracy_m INTEGER;
UPDATE notifications SET pushed_at=created_at; -- don't alert about old notifications
