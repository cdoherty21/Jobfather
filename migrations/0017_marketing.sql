-- Email history, contact preferences & email consent, templates for email, conversation assignment,
-- campaigns, review requests and referrals. Additive only; marketing consent starts as 'unknown' (no campaigns).
CREATE TABLE email_log(id TEXT PRIMARY KEY, customer_id TEXT REFERENCES customers(id), to_email TEXT NOT NULL, subject TEXT NOT NULL, body TEXT,
 kind TEXT NOT NULL DEFAULT 'manual' CHECK(kind IN ('manual','quote','invoice','automation','campaign','review')), status TEXT NOT NULL CHECK(status IN ('sent','failed')), error TEXT,
 provider_id TEXT, campaign_id TEXT, user_id TEXT REFERENCES users(id), created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP);
CREATE INDEX email_log_customer ON email_log(customer_id,created_at);

ALTER TABLE customers ADD COLUMN contact_pref TEXT NOT NULL DEFAULT 'any' CHECK(contact_pref IN ('any','text','email','call'));
ALTER TABLE customers ADD COLUMN email_marketing TEXT NOT NULL DEFAULT 'unknown' CHECK(email_marketing IN ('unknown','opted_in','opted_out'));
ALTER TABLE customers ADD COLUMN email_marketing_at TEXT;
ALTER TABLE customers ADD COLUMN unsub_token TEXT;
ALTER TABLE customers ADD COLUMN referred_by TEXT REFERENCES customers(id);
CREATE UNIQUE INDEX customers_unsub_token ON customers(unsub_token) WHERE unsub_token IS NOT NULL;
CREATE TABLE email_consent_log(id INTEGER PRIMARY KEY AUTOINCREMENT, customer_id TEXT NOT NULL REFERENCES customers(id), status TEXT NOT NULL, source TEXT NOT NULL, user_id TEXT REFERENCES users(id), created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP);

ALTER TABLE comm_templates ADD COLUMN channel TEXT NOT NULL DEFAULT 'sms' CHECK(channel IN ('sms','email','both'));
ALTER TABLE comm_templates ADD COLUMN subject TEXT;
ALTER TABLE comm_conversations ADD COLUMN assigned_to TEXT REFERENCES users(id);

CREATE TABLE campaigns(id TEXT PRIMARY KEY, name TEXT NOT NULL, channel TEXT NOT NULL CHECK(channel IN ('email','sms')), subject TEXT, body TEXT NOT NULL, audience TEXT NOT NULL DEFAULT '{}',
 status TEXT NOT NULL DEFAULT 'draft' CHECK(status IN ('draft','sending','sent','cancelled')), created_by TEXT REFERENCES users(id), created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
 sent_at TEXT, sent_by TEXT REFERENCES users(id));
CREATE TABLE campaign_recipients(campaign_id TEXT NOT NULL REFERENCES campaigns(id), customer_id TEXT NOT NULL REFERENCES customers(id),
 status TEXT NOT NULL DEFAULT 'queued' CHECK(status IN ('queued','sent','failed','skipped')), reason TEXT, sent_at TEXT, PRIMARY KEY(campaign_id,customer_id));
CREATE INDEX campaign_recipients_queued ON campaign_recipients(status) WHERE status='queued';

CREATE TABLE review_requests(id TEXT PRIMARY KEY, customer_id TEXT NOT NULL REFERENCES customers(id), job_id TEXT REFERENCES jobs(id), channel TEXT NOT NULL CHECK(channel IN ('email','sms')),
 status TEXT NOT NULL CHECK(status IN ('sent','failed','queued')), reason TEXT, user_id TEXT REFERENCES users(id), created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP);
CREATE INDEX review_requests_customer ON review_requests(customer_id,created_at);
