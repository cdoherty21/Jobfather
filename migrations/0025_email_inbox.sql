-- Email replies from clients (read from the connected Gmail account, opt-in) live next to the emails we send.
-- Additive only; existing rows are outgoing emails.
ALTER TABLE email_log ADD COLUMN direction TEXT NOT NULL DEFAULT 'out' CHECK(direction IN ('out','in'));
ALTER TABLE email_log ADD COLUMN thread_id TEXT;
ALTER TABLE email_log ADD COLUMN message_id TEXT;
ALTER TABLE email_log ADD COLUMN from_email TEXT;
ALTER TABLE email_log ADD COLUMN read_at TEXT;
CREATE UNIQUE INDEX email_log_provider ON email_log(provider_id) WHERE provider_id IS NOT NULL;
CREATE INDEX email_log_thread ON email_log(thread_id);
CREATE INDEX email_log_inbox ON email_log(direction,read_at,created_at);
