-- When a client has no billing address of their own, it defaults to their site address: the first site added fills
-- the empty billing address (a separately entered billing address is never touched). Sites that came from a
-- QuickBooks shipping address don't count, since QuickBooks keeps its own billing address.
-- billing_from_site=1 marks a billing address filled in this way, so a real billing address from QuickBooks replaces
-- it and it's never sent over an existing QuickBooks billing address. Typing a billing address clears the mark.
-- Existing clients are filled in by the "Addresses" background task (older one-line addresses are split first).
ALTER TABLE customers ADD COLUMN billing_from_site INTEGER NOT NULL DEFAULT 0 CHECK(billing_from_site IN (0,1));
CREATE TRIGGER billing_defaults_to_site AFTER INSERT ON properties WHEN NEW.street IS NOT NULL AND NEW.qb_ship=0 BEGIN
 UPDATE customers SET billing_street=NEW.street,billing_unit=NEW.unit,billing_city=NEW.city,billing_state=NEW.state,billing_zip=NEW.zip,billing_from_site=1
  WHERE id=NEW.customer_id AND billing_street IS NULL;
END;
