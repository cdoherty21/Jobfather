-- Past jobs brought in from a spreadsheet (Jobs → Import). Additive only.
-- imported=1: history, not live work — no reminders or automations act on it.
-- qb_skip=1: kept out of QuickBooks (the importer's default, since past sales are usually there already).
ALTER TABLE jobs ADD COLUMN imported INTEGER NOT NULL DEFAULT 0 CHECK(imported IN (0,1));
ALTER TABLE invoices ADD COLUMN imported INTEGER NOT NULL DEFAULT 0 CHECK(imported IN (0,1));
ALTER TABLE invoices ADD COLUMN qb_skip INTEGER NOT NULL DEFAULT 0 CHECK(qb_skip IN (0,1));
ALTER TABLE payments ADD COLUMN imported INTEGER NOT NULL DEFAULT 0 CHECK(imported IN (0,1));
ALTER TABLE payments ADD COLUMN qb_skip INTEGER NOT NULL DEFAULT 0 CHECK(qb_skip IN (0,1));

-- Service addresses that must never become the client's billing address (past-job import): the billing-default
-- rule and the "Addresses" background task skip them.
ALTER TABLE properties ADD COLUMN service_only INTEGER NOT NULL DEFAULT 0 CHECK(service_only IN (0,1));
DROP TRIGGER IF EXISTS billing_defaults_to_site;
CREATE TRIGGER billing_defaults_to_site AFTER INSERT ON properties WHEN NEW.street IS NOT NULL AND NEW.qb_ship=0 AND NEW.service_only=0 BEGIN
 UPDATE customers SET billing_street=NEW.street,billing_unit=NEW.unit,billing_city=NEW.city,billing_state=NEW.state,billing_zip=NEW.zip,billing_from_site=1
  WHERE id=NEW.customer_id AND billing_street IS NULL;
END;

-- Money a job brings in that isn't charged to the client, e.g. scrap metal and recycling sold after the job.
-- Counted as revenue in reports and job profit; never invoiced and never sent to the client.
CREATE TABLE job_income(id TEXT PRIMARY KEY, job_id TEXT NOT NULL REFERENCES jobs(id), kind TEXT NOT NULL DEFAULT 'scrap' CHECK(kind IN ('scrap','other')),
 amount_cents INTEGER NOT NULL CHECK(amount_cents>0), note TEXT, imported INTEGER NOT NULL DEFAULT 0 CHECK(imported IN (0,1)), created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP);
CREATE INDEX job_income_job ON job_income(job_id);
CREATE INDEX job_income_created ON job_income(created_at);
