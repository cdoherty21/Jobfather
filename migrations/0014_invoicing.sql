-- Invoice line items, due dates and delivery tracking, tips and refunds. Additive only.
CREATE TABLE invoice_line_items(id TEXT PRIMARY KEY, invoice_id TEXT NOT NULL REFERENCES invoices(id), description TEXT NOT NULL, quantity REAL NOT NULL CHECK(quantity>0 AND quantity<=1000000),
 unit_price_cents INTEGER NOT NULL CHECK(unit_price_cents>=0), position INTEGER NOT NULL DEFAULT 0 CHECK(position>=0), created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP);
CREATE INDEX invoice_line_items_invoice ON invoice_line_items(invoice_id,position);

ALTER TABLE invoices ADD COLUMN due_date TEXT;        -- YYYY-MM-DD, set when sent (payment terms in Settings → Company)
ALTER TABLE invoices ADD COLUMN sent_at TEXT;
ALTER TABLE invoices ADD COLUMN viewed_at TEXT;       -- first time the client opened it in their hub
ALTER TABLE invoices ADD COLUMN message TEXT;         -- note to the client

ALTER TABLE payments ADD COLUMN tip_cents INTEGER NOT NULL DEFAULT 0 CHECK(tip_cents>=0);       -- tip paid on top (not part of amount_cents)
ALTER TABLE payments ADD COLUMN refunded_cents INTEGER NOT NULL DEFAULT 0 CHECK(refunded_cents>=0); -- refunded in Stripe

-- New invoices get line items: the approved quote's items when they add up to the invoice total, otherwise one line.
CREATE TRIGGER invoice_lines_from_quote AFTER INSERT ON invoices WHEN NEW.total_cents>0 BEGIN
 INSERT INTO invoice_line_items(id,invoice_id,description,quantity,unit_price_cents,position)
  SELECT NEW.id||':'||li.id,NEW.id,li.description,li.quantity,li.unit_price_cents,li.position FROM quote_line_items li JOIN jobs j ON j.quote_id=li.quote_id
  WHERE j.id=NEW.job_id AND (li.optional=0 OR li.selected=1)
   AND (SELECT sum(CAST(round(x.quantity*x.unit_price_cents) AS INTEGER)) FROM quote_line_items x WHERE x.quote_id=li.quote_id AND (x.optional=0 OR x.selected=1))=NEW.total_cents;
 INSERT INTO invoice_line_items(id,invoice_id,description,quantity,unit_price_cents,position)
  SELECT NEW.id||':1',NEW.id,(SELECT title FROM jobs WHERE id=NEW.job_id),1,NEW.total_cents,0
  WHERE NOT EXISTS (SELECT 1 FROM invoice_line_items WHERE invoice_id=NEW.id);
END;

-- Existing invoices get a matching line so documents and QuickBooks stay consistent.
INSERT INTO invoice_line_items(id,invoice_id,description,quantity,unit_price_cents,position)
 SELECT i.id||':1',i.id,coalesce(j.title,'Junk removal services'),1,i.total_cents,0 FROM invoices i LEFT JOIN jobs j ON j.id=i.job_id
 WHERE i.total_cents>0 AND NOT EXISTS (SELECT 1 FROM invoice_line_items x WHERE x.invoice_id=i.id);
