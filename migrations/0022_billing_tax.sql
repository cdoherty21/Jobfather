-- Sales tax, percentage deposits, progress billing, saved-card autopay and payment-failure records.
-- Additive only. Every new tax column defaults to 0, so existing quotes and invoices keep their totals.

-- Sales tax. Rates are basis points (825 = 8.25%). Lines are taxable unless marked otherwise; nothing is taxed
-- until an owner turns sales tax on (Settings → Company → Sales tax).
ALTER TABLE quote_line_items ADD COLUMN taxable INTEGER NOT NULL DEFAULT 1 CHECK(taxable IN (0,1));
ALTER TABLE invoice_line_items ADD COLUMN taxable INTEGER NOT NULL DEFAULT 1 CHECK(taxable IN (0,1));
ALTER TABLE quotes ADD COLUMN subtotal_cents INTEGER;
ALTER TABLE quotes ADD COLUMN tax_rate_bps INTEGER NOT NULL DEFAULT 0 CHECK(tax_rate_bps>=0 AND tax_rate_bps<=3000);
ALTER TABLE quotes ADD COLUMN tax_cents INTEGER NOT NULL DEFAULT 0 CHECK(tax_cents>=0);
ALTER TABLE invoices ADD COLUMN subtotal_cents INTEGER;
ALTER TABLE invoices ADD COLUMN tax_rate_bps INTEGER NOT NULL DEFAULT 0 CHECK(tax_rate_bps>=0 AND tax_rate_bps<=3000);
ALTER TABLE invoices ADD COLUMN tax_cents INTEGER NOT NULL DEFAULT 0;
ALTER TABLE customers ADD COLUMN tax_exempt INTEGER NOT NULL DEFAULT 0 CHECK(tax_exempt IN (0,1));
ALTER TABLE customers ADD COLUMN tax_exempt_id TEXT;   -- exemption certificate number

-- Deposit as a percentage of the quote total (basis points). 0 = use the fixed deposit_cents.
ALTER TABLE quotes ADD COLUMN deposit_pct_bps INTEGER NOT NULL DEFAULT 0 CHECK(deposit_pct_bps>=0 AND deposit_pct_bps<=10000);

-- Progress billing: part of a job billed before it's finished. The final invoice subtracts what was already
-- billed (credit_cents / credit_tax_cents) because line prices can't be negative.
ALTER TABLE invoices ADD COLUMN kind TEXT NOT NULL DEFAULT 'standard' CHECK(kind IN ('standard','progress','final'));
ALTER TABLE invoices ADD COLUMN credit_cents INTEGER NOT NULL DEFAULT 0 CHECK(credit_cents>=0);
ALTER TABLE invoices ADD COLUMN credit_tax_cents INTEGER NOT NULL DEFAULT 0 CHECK(credit_tax_cents>=0);

-- Saved card for automatic payments. Only Stripe's ids and the brand/last 4 digits are stored (never card numbers),
-- and only after the client ticks the authorization box when paying.
ALTER TABLE customers ADD COLUMN stripe_customer_id TEXT;
ALTER TABLE customers ADD COLUMN autopay INTEGER NOT NULL DEFAULT 0 CHECK(autopay IN (0,1));
ALTER TABLE customers ADD COLUMN autopay_pm TEXT;
ALTER TABLE customers ADD COLUMN autopay_card TEXT;
ALTER TABLE customers ADD COLUMN autopay_authorized_at TEXT;

CREATE TABLE payment_failures(id TEXT PRIMARY KEY, invoice_id TEXT REFERENCES invoices(id), customer_id TEXT REFERENCES customers(id), amount_cents INTEGER,
 reason TEXT, external_id TEXT UNIQUE, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP);
CREATE INDEX payment_failures_invoice ON payment_failures(invoice_id);

-- Invoice lines copied from the approved quote now carry the taxable flag and match on the pre-tax subtotal.
DROP TRIGGER IF EXISTS invoice_lines_from_quote;
CREATE TRIGGER invoice_lines_from_quote AFTER INSERT ON invoices WHEN NEW.total_cents>0 AND NEW.kind<>'progress' BEGIN
 INSERT INTO invoice_line_items(id,invoice_id,description,quantity,unit_price_cents,position,catalog_item_id,unit_cost_cents,taxable)
  SELECT NEW.id||':'||li.id,NEW.id,li.description,li.quantity,li.unit_price_cents,li.position,li.catalog_item_id,li.unit_cost_cents,li.taxable FROM quote_line_items li JOIN jobs j ON j.quote_id=li.quote_id
  WHERE j.id=NEW.job_id AND (li.optional=0 OR li.selected=1)
   AND (SELECT sum(CAST(round(x.quantity*x.unit_price_cents) AS INTEGER)) FROM quote_line_items x WHERE x.quote_id=li.quote_id AND (x.optional=0 OR x.selected=1))=coalesce(NEW.subtotal_cents,NEW.total_cents-NEW.tax_cents+NEW.credit_cents-NEW.credit_tax_cents);
 INSERT INTO invoice_line_items(id,invoice_id,description,quantity,unit_price_cents,position)
  SELECT NEW.id||':1',NEW.id,(SELECT title FROM jobs WHERE id=NEW.job_id),1,coalesce(NEW.subtotal_cents,NEW.total_cents-NEW.tax_cents),0
  WHERE NOT EXISTS (SELECT 1 FROM invoice_line_items WHERE invoice_id=NEW.id);
END;

-- A failed payment can start an automation (e.g. tell the client and the owner).
CREATE TRIGGER ae_payment_failed AFTER INSERT ON payment_failures WHEN NEW.invoice_id IS NOT NULL BEGIN
 INSERT INTO automation_events(type,entity_id,dedupe_key) VALUES ('payment.failed',NEW.invoice_id,'payment.failed:'||NEW.id);
END;
