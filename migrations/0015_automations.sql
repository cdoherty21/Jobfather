-- Automation engine: events → rules (conditions, delay, approval) → runs (history) → actions; plus tasks.
-- Additive only. Rules start switched off.
CREATE TABLE automation_events(id INTEGER PRIMARY KEY AUTOINCREMENT, type TEXT NOT NULL, entity_id TEXT NOT NULL, data TEXT, dedupe_key TEXT UNIQUE,
 created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, processed_at TEXT, attempts INTEGER NOT NULL DEFAULT 0, error TEXT);
CREATE INDEX automation_events_pending ON automation_events(processed_at) WHERE processed_at IS NULL;

CREATE TABLE automation_rules(id TEXT PRIMARY KEY, template_key TEXT UNIQUE, name TEXT NOT NULL, description TEXT, trigger TEXT NOT NULL, conditions TEXT NOT NULL DEFAULT '[]',
 actions TEXT NOT NULL DEFAULT '[]', delay_minutes INTEGER NOT NULL DEFAULT 0 CHECK(delay_minutes>=0 AND delay_minutes<=525600),
 business_hours INTEGER NOT NULL DEFAULT 0 CHECK(business_hours IN (0,1)), require_approval INTEGER NOT NULL DEFAULT 0 CHECK(require_approval IN (0,1)),
 test_mode INTEGER NOT NULL DEFAULT 0 CHECK(test_mode IN (0,1)), enabled INTEGER NOT NULL DEFAULT 0 CHECK(enabled IN (0,1)),
 created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, updated_at TEXT, updated_by TEXT REFERENCES users(id));

CREATE TABLE automation_runs(id TEXT PRIMARY KEY, rule_id TEXT NOT NULL REFERENCES automation_rules(id), event_id INTEGER, dedupe_key TEXT NOT NULL, trigger TEXT NOT NULL, entity_id TEXT NOT NULL,
 status TEXT NOT NULL DEFAULT 'scheduled' CHECK(status IN ('scheduled','waiting_approval','running','done','skipped','failed')), test INTEGER NOT NULL DEFAULT 0,
 run_at TEXT NOT NULL, attempts INTEGER NOT NULL DEFAULT 0, log TEXT NOT NULL DEFAULT '[]', error TEXT, decided_by TEXT REFERENCES users(id),
 created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, finished_at TEXT, UNIQUE(rule_id,dedupe_key));
CREATE INDEX automation_runs_due ON automation_runs(status,run_at);
CREATE INDEX automation_runs_created ON automation_runs(created_at);

CREATE TABLE tasks(id TEXT PRIMARY KEY, title TEXT NOT NULL, body TEXT, link TEXT, assigned_to TEXT REFERENCES users(id), due_at TEXT,
 status TEXT NOT NULL DEFAULT 'open' CHECK(status IN ('open','done','dismissed')), priority INTEGER NOT NULL DEFAULT 0, rule_id TEXT REFERENCES automation_rules(id), dedupe_key TEXT UNIQUE,
 created_by TEXT REFERENCES users(id), created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, completed_at TEXT, completed_by TEXT REFERENCES users(id));
CREATE INDEX tasks_open ON tasks(status,due_at);

-- Every business event the phone system already records is mirrored for the automation engine.
CREATE TRIGGER ae_from_comm AFTER INSERT ON comm_events BEGIN INSERT INTO automation_events(type,entity_id) VALUES (NEW.type,NEW.entity_id); END;
CREATE TRIGGER ae_customer AFTER INSERT ON customers BEGIN INSERT INTO automation_events(type,entity_id) VALUES ('customer.created',NEW.id); END;
CREATE TRIGGER ae_invoice AFTER INSERT ON invoices BEGIN INSERT INTO automation_events(type,entity_id) VALUES ('invoice.created',NEW.id); END;
CREATE TRIGGER ae_quote_event AFTER INSERT ON quote_events WHEN NEW.kind IN ('viewed','deposit_paid','changes_requested') BEGIN
 INSERT INTO automation_events(type,entity_id) VALUES (CASE NEW.kind WHEN 'viewed' THEN 'quote.viewed' WHEN 'deposit_paid' THEN 'deposit.received' ELSE 'quote.changes_requested' END,NEW.quote_id); END;
CREATE TRIGGER ae_assigned AFTER INSERT ON job_assignments BEGIN INSERT INTO automation_events(type,entity_id,data) VALUES ('employee.assigned',NEW.job_id,json_object('user_id',NEW.user_id)); END;
CREATE TRIGGER ae_timesheet AFTER UPDATE OF ended_at ON time_entries WHEN OLD.ended_at IS NULL AND NEW.ended_at IS NOT NULL BEGIN INSERT INTO automation_events(type,entity_id) VALUES ('timesheet.submitted',NEW.id); END;
CREATE TRIGGER ae_qb_invoice AFTER UPDATE OF qb_error ON invoices WHEN NEW.qb_error IS NOT NULL AND OLD.qb_error IS NULL BEGIN INSERT INTO automation_events(type,entity_id,data) VALUES ('integration.sync_failed',NEW.id,json_object('service','QuickBooks','record','invoice','error',NEW.qb_error)); END;
CREATE TRIGGER ae_qb_customer AFTER UPDATE OF qb_error ON customers WHEN NEW.qb_error IS NOT NULL AND OLD.qb_error IS NULL BEGIN INSERT INTO automation_events(type,entity_id,data) VALUES ('integration.sync_failed',NEW.id,json_object('service','QuickBooks','record','client','error',NEW.qb_error)); END;
CREATE TRIGGER ae_qb_payment AFTER UPDATE OF qb_error ON payments WHEN NEW.qb_error IS NOT NULL AND OLD.qb_error IS NULL BEGIN INSERT INTO automation_events(type,entity_id,data) VALUES ('integration.sync_failed',NEW.id,json_object('service','QuickBooks','record','payment','error',NEW.qb_error)); END;
CREATE TRIGGER ae_gcal AFTER UPDATE OF gcal_error ON jobs WHEN NEW.gcal_error IS NOT NULL AND OLD.gcal_error IS NULL BEGIN INSERT INTO automation_events(type,entity_id,data) VALUES ('integration.sync_failed',NEW.id,json_object('service','Google Calendar','record','job','error',NEW.gcal_error)); END;
