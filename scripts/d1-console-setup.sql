-- Paste into Cloudflare dashboard > D1 > jobfather > Console on a NEW, EMPTY database.
-- Applies migrations 0001-0002 and records them so 'wrangler d1 migrations apply' won't re-run them.
CREATE TABLE customers(id TEXT PRIMARY KEY, name TEXT NOT NULL, email TEXT, phone TEXT, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE properties(id TEXT PRIMARY KEY, customer_id TEXT NOT NULL REFERENCES customers(id), address TEXT NOT NULL);
CREATE TABLE requests(id TEXT PRIMARY KEY, customer_id TEXT NOT NULL REFERENCES customers(id), description TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'new' CHECK(status IN ('new','reviewing','quoted','closed')), created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE quotes(id TEXT PRIMARY KEY, customer_id TEXT NOT NULL REFERENCES customers(id), property_id TEXT REFERENCES properties(id), status TEXT NOT NULL DEFAULT 'draft' CHECK(status IN ('draft','sent','approved','declined','expired')), total_cents INTEGER NOT NULL CHECK(total_cents>=0), estimated_cost_cents INTEGER NOT NULL DEFAULT 0 CHECK(estimated_cost_cents>=0), created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE jobs(id TEXT PRIMARY KEY, customer_id TEXT NOT NULL REFERENCES customers(id), quote_id TEXT REFERENCES quotes(id), property_id TEXT REFERENCES properties(id), title TEXT NOT NULL, scheduled_start TEXT, scheduled_end TEXT, status TEXT NOT NULL DEFAULT 'unscheduled' CHECK(status IN ('unscheduled','scheduled','in_progress','completed','cancelled')), CHECK(scheduled_end IS NULL OR scheduled_start IS NULL OR scheduled_end>scheduled_start));
CREATE TABLE invoices(id TEXT PRIMARY KEY, job_id TEXT NOT NULL REFERENCES jobs(id), total_cents INTEGER NOT NULL CHECK(total_cents>=0), status TEXT NOT NULL DEFAULT 'draft' CHECK(status IN ('draft','sent','partial','paid','void')), created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE payments(id TEXT PRIMARY KEY, invoice_id TEXT NOT NULL REFERENCES invoices(id), amount_cents INTEGER NOT NULL CHECK(amount_cents>0), external_id TEXT UNIQUE, provider TEXT NOT NULL CHECK(provider IN ('stripe','cash','check','other')), created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE expenses(id TEXT PRIMARY KEY, job_id TEXT NOT NULL REFERENCES jobs(id), category TEXT NOT NULL, amount_cents INTEGER NOT NULL CHECK(amount_cents>=0), weight_lb REAL CHECK(weight_lb>=0), created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP);
CREATE INDEX jobs_schedule ON jobs(scheduled_start);
CREATE INDEX quotes_customer ON quotes(customer_id);
CREATE INDEX properties_customer ON properties(customer_id);
CREATE INDEX requests_customer ON requests(customer_id);
CREATE INDEX payments_invoice ON payments(invoice_id);
CREATE INDEX expenses_job ON expenses(job_id);
CREATE TABLE quote_line_items(id TEXT PRIMARY KEY, quote_id TEXT NOT NULL REFERENCES quotes(id), description TEXT NOT NULL, quantity REAL NOT NULL CHECK(quantity>0 AND quantity<=1000000), unit_price_cents INTEGER NOT NULL CHECK(unit_price_cents>=0), optional INTEGER NOT NULL DEFAULT 0 CHECK(optional IN (0,1)), selected INTEGER NOT NULL DEFAULT 1 CHECK(selected IN (0,1)), position INTEGER NOT NULL DEFAULT 0 CHECK(position>=0), created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP);
CREATE INDEX quote_line_items_quote ON quote_line_items(quote_id,position);
ALTER TABLE payments ADD COLUMN reference TEXT;
CREATE TABLE IF NOT EXISTS d1_migrations(id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT UNIQUE, applied_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP);
INSERT INTO d1_migrations(name) VALUES ('0001_core.sql'),('0002_line_items_payments.sql');
