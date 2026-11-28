-- Sequential quote and invoice numbers (shown to customers and sent to QuickBooks), per-person notification
-- preferences, and indexes for universal search. Additive only; existing records are numbered in creation order.
ALTER TABLE quotes ADD COLUMN number INTEGER;
ALTER TABLE invoices ADD COLUMN number INTEGER;
CREATE TABLE doc_counters(kind TEXT PRIMARY KEY CHECK(kind IN ('quote','invoice')), next INTEGER NOT NULL CHECK(next>0));

UPDATE quotes SET number=1000+(SELECT count(*) FROM quotes q2 WHERE q2.created_at<quotes.created_at OR (q2.created_at=quotes.created_at AND q2.id<=quotes.id));
UPDATE invoices SET number=1000+(SELECT count(*) FROM invoices i2 WHERE i2.created_at<invoices.created_at OR (i2.created_at=invoices.created_at AND i2.id<=invoices.id));
INSERT INTO doc_counters(kind,next) VALUES ('quote',coalesce((SELECT max(number) FROM quotes),1000)+1),('invoice',coalesce((SELECT max(number) FROM invoices),1000)+1);
CREATE UNIQUE INDEX quotes_number ON quotes(number) WHERE number IS NOT NULL;
CREATE UNIQUE INDEX invoices_number ON invoices(number) WHERE number IS NOT NULL;

CREATE TRIGGER quotes_assign_number AFTER INSERT ON quotes WHEN NEW.number IS NULL BEGIN
 UPDATE quotes SET number=(SELECT next FROM doc_counters WHERE kind='quote') WHERE id=NEW.id;
 UPDATE doc_counters SET next=next+1 WHERE kind='quote';
END;
CREATE TRIGGER invoices_assign_number AFTER INSERT ON invoices WHEN NEW.number IS NULL BEGIN
 UPDATE invoices SET number=(SELECT next FROM doc_counters WHERE kind='invoice') WHERE id=NEW.id;
 UPDATE doc_counters SET next=next+1 WHERE kind='invoice';
END;

-- Notification kinds a person has turned off (JSON array). NULL = everything on.
ALTER TABLE users ADD COLUMN notify_off TEXT;

CREATE INDEX IF NOT EXISTS customers_name ON customers(name COLLATE NOCASE);
CREATE INDEX IF NOT EXISTS jobs_customer ON jobs(customer_id);
CREATE INDEX IF NOT EXISTS invoices_job ON invoices(job_id);
