-- Separate billing and site addresses.
-- • A client has one billing address (customers.billing_*), used for invoices and the QuickBooks billing address.
-- • Site addresses stay in properties (a client can have many). properties.address remains the one-line address
--   used by maps, directions, Google Calendar and dispatch; the new parts let it be edited field by field.
--   Older properties keep their one-line address and work as before.
-- • Leads: clients created only by a website/email request are marked lead=1 so they stay off the client list and
--   out of QuickBooks until a quote or job is made for them. Existing clients are not leads.
ALTER TABLE customers ADD COLUMN billing_street TEXT;
ALTER TABLE customers ADD COLUMN billing_unit TEXT;
ALTER TABLE customers ADD COLUMN billing_city TEXT;
ALTER TABLE customers ADD COLUMN billing_state TEXT;
ALTER TABLE customers ADD COLUMN billing_zip TEXT;
ALTER TABLE customers ADD COLUMN lead INTEGER NOT NULL DEFAULT 0 CHECK(lead IN (0,1));
ALTER TABLE properties ADD COLUMN street TEXT;
ALTER TABLE properties ADD COLUMN unit TEXT;
ALTER TABLE properties ADD COLUMN city TEXT;
ALTER TABLE properties ADD COLUMN state TEXT;
ALTER TABLE properties ADD COLUMN zip TEXT;
ALTER TABLE properties ADD COLUMN qb_ship INTEGER NOT NULL DEFAULT 0 CHECK(qb_ship IN (0,1)); -- came from the QuickBooks shipping address
CREATE INDEX customers_lead ON customers(lead) WHERE lead=1;

-- A billing address change also needs to reach QuickBooks (site addresses never do).
DROP TRIGGER IF EXISTS customers_qb_dirty;
CREATE TRIGGER customers_qb_dirty AFTER UPDATE OF name,email,phone,billing_street,billing_unit,billing_city,billing_state,billing_zip ON customers BEGIN
 UPDATE customers SET qb_sync_needed=1,qb_error=NULL WHERE id=NEW.id;
END;
-- A lead becomes a client once there's a quote or a job for them.
CREATE TRIGGER lead_converted_by_quote AFTER INSERT ON quotes BEGIN UPDATE customers SET lead=0 WHERE id=NEW.customer_id AND lead=1; END;
CREATE TRIGGER lead_converted_by_job AFTER INSERT ON jobs BEGIN UPDATE customers SET lead=0 WHERE id=NEW.customer_id AND lead=1; END;
-- A changed site address is looked up on the map again (routes and the day map use the new spot).
CREATE TRIGGER properties_regeocode AFTER UPDATE OF address ON properties WHEN NEW.address IS NOT OLD.address BEGIN
 UPDATE properties SET lat=NULL,lon=NULL,geocoded_at=NULL WHERE id=NEW.id;
END;
