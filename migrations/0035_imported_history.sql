-- Past jobs brought in from a spreadsheet (Jobs → Import). Additive only.
-- imported=1: history, not live work — no reminders or automations act on it.
-- qb_skip=1: kept out of QuickBooks (the importer's default, since past sales are usually there already).
ALTER TABLE jobs ADD COLUMN imported INTEGER NOT NULL DEFAULT 0 CHECK(imported IN (0,1));
ALTER TABLE invoices ADD COLUMN imported INTEGER NOT NULL DEFAULT 0 CHECK(imported IN (0,1));
ALTER TABLE invoices ADD COLUMN qb_skip INTEGER NOT NULL DEFAULT 0 CHECK(qb_skip IN (0,1));
ALTER TABLE payments ADD COLUMN imported INTEGER NOT NULL DEFAULT 0 CHECK(imported IN (0,1));
ALTER TABLE payments ADD COLUMN qb_skip INTEGER NOT NULL DEFAULT 0 CHECK(qb_skip IN (0,1));
