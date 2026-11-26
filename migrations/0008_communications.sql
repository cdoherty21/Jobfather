-- Business phone & messaging (Twilio first; provider-neutral tables).

-- Customers get a normalized US/Canada E.164 phone, kept current by triggers, for caller identification.
ALTER TABLE customers ADD COLUMN phone_e164 TEXT;
UPDATE customers SET phone_e164=CASE
  WHEN length(replace(replace(replace(replace(replace(replace(phone,' ',''),'-',''),'(',''),')',''),'.',''),'+',''))=10 THEN '+1'||replace(replace(replace(replace(replace(replace(phone,' ',''),'-',''),'(',''),')',''),'.',''),'+','')
  WHEN length(replace(replace(replace(replace(replace(replace(phone,' ',''),'-',''),'(',''),')',''),'.',''),'+',''))=11 AND substr(replace(replace(replace(replace(replace(replace(phone,' ',''),'-',''),'(',''),')',''),'.',''),'+',''),1,1)='1' THEN '+'||replace(replace(replace(replace(replace(replace(phone,' ',''),'-',''),'(',''),')',''),'.',''),'+','')
  ELSE NULL END WHERE phone IS NOT NULL;
CREATE INDEX customers_phone_e164 ON customers(phone_e164) WHERE phone_e164 IS NOT NULL;
CREATE TRIGGER customers_phone_norm_ins AFTER INSERT ON customers BEGIN
  UPDATE customers SET phone_e164=CASE
    WHEN length(replace(replace(replace(replace(replace(replace(NEW.phone,' ',''),'-',''),'(',''),')',''),'.',''),'+',''))=10 THEN '+1'||replace(replace(replace(replace(replace(replace(NEW.phone,' ',''),'-',''),'(',''),')',''),'.',''),'+','')
    WHEN length(replace(replace(replace(replace(replace(replace(NEW.phone,' ',''),'-',''),'(',''),')',''),'.',''),'+',''))=11 AND substr(replace(replace(replace(replace(replace(replace(NEW.phone,' ',''),'-',''),'(',''),')',''),'.',''),'+',''),1,1)='1' THEN '+'||replace(replace(replace(replace(replace(replace(NEW.phone,' ',''),'-',''),'(',''),')',''),'.',''),'+','')
    ELSE NULL END WHERE id=NEW.id;
END;
CREATE TRIGGER customers_phone_norm_upd AFTER UPDATE OF phone ON customers BEGIN
  UPDATE customers SET phone_e164=CASE
    WHEN length(replace(replace(replace(replace(replace(replace(NEW.phone,' ',''),'-',''),'(',''),')',''),'.',''),'+',''))=10 THEN '+1'||replace(replace(replace(replace(replace(replace(NEW.phone,' ',''),'-',''),'(',''),')',''),'.',''),'+','')
    WHEN length(replace(replace(replace(replace(replace(replace(NEW.phone,' ',''),'-',''),'(',''),')',''),'.',''),'+',''))=11 AND substr(replace(replace(replace(replace(replace(replace(NEW.phone,' ',''),'-',''),'(',''),')',''),'.',''),'+',''),1,1)='1' THEN '+'||replace(replace(replace(replace(replace(replace(NEW.phone,' ',''),'-',''),'(',''),')',''),'.',''),'+','')
    ELSE NULL END WHERE id=NEW.id;
END;

-- One conversation per outside phone number. customer_id NULL = unassigned lead.
CREATE TABLE comm_conversations(id TEXT PRIMARY KEY, phone TEXT NOT NULL UNIQUE, customer_id TEXT REFERENCES customers(id), display_name TEXT, status TEXT NOT NULL DEFAULT 'open' CHECK(status IN ('open','closed')), unread INTEGER NOT NULL DEFAULT 0, last_activity_at TEXT, last_preview TEXT, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP);
CREATE INDEX comm_conversations_customer ON comm_conversations(customer_id);
CREATE INDEX comm_conversations_activity ON comm_conversations(last_activity_at);
-- When a client gets (or changes to) a phone number, unassigned conversations from that number attach to them.
CREATE TRIGGER customers_link_conversations AFTER UPDATE OF phone_e164 ON customers WHEN NEW.phone_e164 IS NOT NULL BEGIN
  UPDATE comm_conversations SET customer_id=NEW.id WHERE phone=NEW.phone_e164 AND customer_id IS NULL;
END;

CREATE TABLE comm_messages(id TEXT PRIMARY KEY, conversation_id TEXT NOT NULL REFERENCES comm_conversations(id), direction TEXT NOT NULL CHECK(direction IN ('in','out')), body TEXT, media TEXT, num_media INTEGER NOT NULL DEFAULT 0, status TEXT, provider_sid TEXT UNIQUE, error TEXT, segments INTEGER, user_id TEXT, automation_key TEXT, outbox_id TEXT, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP);
CREATE INDEX comm_messages_conversation ON comm_messages(conversation_id,created_at);

CREATE TABLE comm_calls(id TEXT PRIMARY KEY, provider_sid TEXT UNIQUE, conversation_id TEXT REFERENCES comm_conversations(id), direction TEXT NOT NULL CHECK(direction IN ('in','out')), leg TEXT NOT NULL DEFAULT 'pstn', from_number TEXT, to_number TEXT, status TEXT, outcome TEXT, duration INTEGER NOT NULL DEFAULT 0, answered_by TEXT, user_id TEXT, recording_sid TEXT, recording_duration INTEGER, recording_kind TEXT, transcription TEXT, transcription_status TEXT, seen INTEGER NOT NULL DEFAULT 0, after_hours INTEGER NOT NULL DEFAULT 0, started_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, ended_at TEXT);
CREATE INDEX comm_calls_conversation ON comm_calls(conversation_id,started_at);
CREATE INDEX comm_calls_started ON comm_calls(started_at);

CREATE TABLE comm_notes(id TEXT PRIMARY KEY, conversation_id TEXT NOT NULL REFERENCES comm_conversations(id), user_id TEXT, body TEXT NOT NULL, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP);
CREATE INDEX comm_notes_conversation ON comm_notes(conversation_id);

CREATE TABLE comm_templates(id TEXT PRIMARY KEY, name TEXT NOT NULL, body TEXT NOT NULL, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP);

-- Consent per phone number. transactional: implied (gave us their number) / opted_in / opted_out.
CREATE TABLE comm_consent(phone TEXT PRIMARY KEY, transactional TEXT NOT NULL DEFAULT 'implied' CHECK(transactional IN ('implied','opted_in','opted_out')), marketing TEXT NOT NULL DEFAULT 'none' CHECK(marketing IN ('none','opted_in','opted_out')), source TEXT, updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE comm_consent_log(id INTEGER PRIMARY KEY AUTOINCREMENT, phone TEXT NOT NULL, change TEXT NOT NULL, source TEXT, user_id TEXT, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP);
CREATE INDEX comm_consent_log_phone ON comm_consent_log(phone);

CREATE TABLE comm_automations(key TEXT PRIMARY KEY, enabled INTEGER NOT NULL DEFAULT 0, template TEXT, settings TEXT, updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE comm_exceptions(customer_id TEXT NOT NULL REFERENCES customers(id), automation_key TEXT NOT NULL, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, PRIMARY KEY(customer_id,automation_key));

-- Every outgoing text (automated or typed) goes through the outbox: dedupe, consent, quiet hours, caps, delivery log.
CREATE TABLE comm_outbox(id TEXT PRIMARY KEY, dedupe_key TEXT UNIQUE, automation_key TEXT, category TEXT NOT NULL DEFAULT 'transactional' CHECK(category IN ('transactional','marketing','manual')), conversation_id TEXT, customer_id TEXT, to_phone TEXT NOT NULL, body TEXT NOT NULL, media TEXT, scheduled_at TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'queued' CHECK(status IN ('queued','sending','sent','delivered','failed','skipped','cancelled')), reason TEXT, attempts INTEGER NOT NULL DEFAULT 0, provider_sid TEXT, user_id TEXT, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, sent_at TEXT);
CREATE INDEX comm_outbox_due ON comm_outbox(status,scheduled_at);
CREATE INDEX comm_outbox_sid ON comm_outbox(provider_sid) WHERE provider_sid IS NOT NULL;

-- Business events captured by triggers; the automation engine turns them into messages.
CREATE TABLE comm_events(id INTEGER PRIMARY KEY AUTOINCREMENT, type TEXT NOT NULL, entity_id TEXT NOT NULL, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, processed_at TEXT, attempts INTEGER NOT NULL DEFAULT 0, error TEXT);
CREATE INDEX comm_events_pending ON comm_events(processed_at) WHERE processed_at IS NULL;
CREATE TRIGGER ev_job_status AFTER UPDATE OF status ON jobs WHEN NEW.status<>OLD.status BEGIN INSERT INTO comm_events(type,entity_id) VALUES ('job.'||NEW.status,NEW.id); END;
CREATE TRIGGER ev_job_booked AFTER UPDATE OF scheduled_start ON jobs WHEN NEW.scheduled_start IS NOT NULL AND (OLD.scheduled_start IS NULL OR NEW.scheduled_start<>OLD.scheduled_start) BEGIN INSERT INTO comm_events(type,entity_id) VALUES (CASE WHEN OLD.scheduled_start IS NULL THEN 'job.booked' ELSE 'job.rescheduled' END,NEW.id); END;
CREATE TRIGGER ev_job_insert AFTER INSERT ON jobs WHEN NEW.scheduled_start IS NOT NULL BEGIN INSERT INTO comm_events(type,entity_id) VALUES ('job.booked',NEW.id); END;
CREATE TRIGGER ev_quote_status AFTER UPDATE OF status ON quotes WHEN NEW.status<>OLD.status BEGIN INSERT INTO comm_events(type,entity_id) VALUES ('quote.'||NEW.status,NEW.id); END;
CREATE TRIGGER ev_invoice_status AFTER UPDATE OF status ON invoices WHEN NEW.status<>OLD.status BEGIN INSERT INTO comm_events(type,entity_id) VALUES ('invoice.'||NEW.status,NEW.id); END;
CREATE TRIGGER ev_payment AFTER INSERT ON payments BEGIN INSERT INTO comm_events(type,entity_id) VALUES ('payment.created',NEW.id); END;
CREATE TRIGGER ev_request AFTER INSERT ON requests BEGIN INSERT INTO comm_events(type,entity_id) VALUES ('request.created',NEW.id); END;

-- Provider webhooks: idempotency key, payload for replay, processing status for failed-event recovery.
CREATE TABLE comm_webhooks(id INTEGER PRIMARY KEY AUTOINCREMENT, event_key TEXT NOT NULL UNIQUE, kind TEXT NOT NULL, payload TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'received' CHECK(status IN ('received','processed','failed')), attempts INTEGER NOT NULL DEFAULT 1, error TEXT, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, processed_at TEXT);
CREATE INDEX comm_webhooks_failed ON comm_webhooks(status) WHERE status<>'processed';

-- Small files served to the provider by unguessable token: voicemail greetings and outgoing MMS images.
CREATE TABLE comm_media(id TEXT PRIMARY KEY, token TEXT NOT NULL UNIQUE, kind TEXT NOT NULL CHECK(kind IN ('greeting','mms')), content_type TEXT NOT NULL, data BLOB NOT NULL, size INTEGER NOT NULL, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, expires_at TEXT);

-- Counters for rate limits and daily caps.
CREATE TABLE comm_counters(key TEXT PRIMARY KEY, count INTEGER NOT NULL DEFAULT 0, window_start TEXT NOT NULL);

-- Monthly usage snapshots (estimated by Jobfather, actual reported by the provider) for history.
CREATE TABLE comm_usage_monthly(month TEXT PRIMARY KEY, estimate_cents INTEGER, actual_cents INTEGER, detail TEXT, updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP);

-- Employee phone access. Owners always have full access.
ALTER TABLE users ADD COLUMN comm_access TEXT NOT NULL DEFAULT 'none' CHECK(comm_access IN ('none','agent','manager'));
ALTER TABLE users ADD COLUMN forward_phone TEXT;
ALTER TABLE users ADD COLUMN ring_browser INTEGER NOT NULL DEFAULT 1 CHECK(ring_browser IN (0,1));
