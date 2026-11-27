-- Products & services catalog, and custom fields. Additive only (one trigger is replaced to carry catalog links).
CREATE TABLE catalog_items(id TEXT PRIMARY KEY, kind TEXT NOT NULL DEFAULT 'service' CHECK(kind IN ('service','product','package')), name TEXT NOT NULL, description TEXT, category TEXT,
 unit TEXT NOT NULL DEFAULT 'each', price_cents INTEGER NOT NULL DEFAULT 0 CHECK(price_cents>=0), cost_cents INTEGER NOT NULL DEFAULT 0 CHECK(cost_cents>=0),
 taxable INTEGER NOT NULL DEFAULT 0 CHECK(taxable IN (0,1)), addon INTEGER NOT NULL DEFAULT 0 CHECK(addon IN (0,1)), active INTEGER NOT NULL DEFAULT 1 CHECK(active IN (0,1)),
 package_items TEXT,                                   -- JSON [{item_id, quantity}] for packages
 image BLOB, image_type TEXT, position INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, updated_at TEXT);
CREATE INDEX catalog_items_active ON catalog_items(active,category,name);

-- Line items remember which catalog item they came from and its cost at the time (for sales-by-service and margins).
ALTER TABLE quote_line_items ADD COLUMN catalog_item_id TEXT REFERENCES catalog_items(id);
ALTER TABLE quote_line_items ADD COLUMN unit_cost_cents INTEGER CHECK(unit_cost_cents IS NULL OR unit_cost_cents>=0);
ALTER TABLE invoice_line_items ADD COLUMN catalog_item_id TEXT REFERENCES catalog_items(id);
ALTER TABLE invoice_line_items ADD COLUMN unit_cost_cents INTEGER CHECK(unit_cost_cents IS NULL OR unit_cost_cents>=0);

-- Same behaviour as before, now also copying the catalog link and cost to the invoice.
DROP TRIGGER invoice_lines_from_quote;
CREATE TRIGGER invoice_lines_from_quote AFTER INSERT ON invoices WHEN NEW.total_cents>0 BEGIN
 INSERT INTO invoice_line_items(id,invoice_id,description,quantity,unit_price_cents,position,catalog_item_id,unit_cost_cents)
  SELECT NEW.id||':'||li.id,NEW.id,li.description,li.quantity,li.unit_price_cents,li.position,li.catalog_item_id,li.unit_cost_cents FROM quote_line_items li JOIN jobs j ON j.quote_id=li.quote_id
  WHERE j.id=NEW.job_id AND (li.optional=0 OR li.selected=1)
   AND (SELECT sum(CAST(round(x.quantity*x.unit_price_cents) AS INTEGER)) FROM quote_line_items x WHERE x.quote_id=li.quote_id AND (x.optional=0 OR x.selected=1))=NEW.total_cents;
 INSERT INTO invoice_line_items(id,invoice_id,description,quantity,unit_price_cents,position)
  SELECT NEW.id||':1',NEW.id,(SELECT title FROM jobs WHERE id=NEW.job_id),1,NEW.total_cents,0
  WHERE NOT EXISTS (SELECT 1 FROM invoice_line_items WHERE invoice_id=NEW.id);
END;

CREATE TABLE custom_fields(id TEXT PRIMARY KEY, entity TEXT NOT NULL CHECK(entity IN ('customer','job','quote','invoice')), label TEXT NOT NULL,
 type TEXT NOT NULL CHECK(type IN ('text','number','date','select','checkbox')), options TEXT, position INTEGER NOT NULL DEFAULT 0,
 crew_visible INTEGER NOT NULL DEFAULT 0 CHECK(crew_visible IN (0,1)), active INTEGER NOT NULL DEFAULT 1 CHECK(active IN (0,1)), created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE custom_values(field_id TEXT NOT NULL REFERENCES custom_fields(id), record_id TEXT NOT NULL, value TEXT NOT NULL, updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, PRIMARY KEY(field_id,record_id));
CREATE INDEX custom_values_record ON custom_values(record_id);
