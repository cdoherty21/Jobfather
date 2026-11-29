-- A price on jobs created without a quote (what the business will charge, before tax). Jobs from a quote keep
-- using the quote's total. The invoice for the job starts from this price.
ALTER TABLE jobs ADD COLUMN price_cents INTEGER CHECK(price_cents IS NULL OR price_cents>=0);

-- Jobs are named after their client. Renaming the client renames those jobs and refreshes their calendar events.
CREATE TRIGGER job_title_follows_client AFTER UPDATE OF name ON customers WHEN NEW.name<>OLD.name BEGIN
 UPDATE jobs SET title=NEW.name WHERE customer_id=NEW.id AND title=OLD.name;
 UPDATE jobs SET gcal_sync_needed=1 WHERE customer_id=NEW.id AND scheduled_start IS NOT NULL AND status NOT IN ('cancelled');
END;

-- An invoice for a job without a quote gets one line. When the job is just named after the client, the line says
-- what the work is (the company's default service name, else "Junk removal") instead of repeating the client's name.
DROP TRIGGER IF EXISTS invoice_lines_from_quote;
CREATE TRIGGER invoice_lines_from_quote AFTER INSERT ON invoices WHEN NEW.total_cents>0 AND NEW.kind<>'progress' BEGIN
 INSERT INTO invoice_line_items(id,invoice_id,description,quantity,unit_price_cents,position,catalog_item_id,unit_cost_cents,taxable)
  SELECT NEW.id||':'||li.id,NEW.id,li.description,li.quantity,li.unit_price_cents,li.position,li.catalog_item_id,li.unit_cost_cents,li.taxable FROM quote_line_items li JOIN jobs j ON j.quote_id=li.quote_id
  WHERE j.id=NEW.job_id AND (li.optional=0 OR li.selected=1)
   AND (SELECT sum(CAST(round(x.quantity*x.unit_price_cents) AS INTEGER)) FROM quote_line_items x WHERE x.quote_id=li.quote_id AND (x.optional=0 OR x.selected=1))=coalesce(NEW.subtotal_cents,NEW.total_cents-NEW.tax_cents+NEW.credit_cents-NEW.credit_tax_cents);
 INSERT INTO invoice_line_items(id,invoice_id,description,quantity,unit_price_cents,position)
  SELECT NEW.id||':1',NEW.id,(SELECT CASE WHEN j.title=c.name THEN coalesce(nullif(json_extract((SELECT value FROM settings WHERE key='company'),'$.defaultServiceName'),''),'Junk removal') ELSE j.title END FROM jobs j JOIN customers c ON c.id=j.customer_id WHERE j.id=NEW.job_id),1,coalesce(NEW.subtotal_cents,NEW.total_cents-NEW.tax_cents),0
  WHERE NOT EXISTS (SELECT 1 FROM invoice_line_items WHERE invoice_id=NEW.id);
END;

-- Calendar events now show the client's name: refresh the events already on the calendar.
UPDATE jobs SET gcal_sync_needed=1 WHERE gcal_event=1 AND scheduled_start IS NOT NULL AND status<>'cancelled';
