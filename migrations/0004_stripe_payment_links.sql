ALTER TABLE invoices ADD COLUMN stripe_link_id TEXT;
ALTER TABLE invoices ADD COLUMN stripe_link_url TEXT;
ALTER TABLE invoices ADD COLUMN stripe_link_amount INTEGER;
CREATE INDEX invoices_stripe_link ON invoices(stripe_link_id) WHERE stripe_link_id IS NOT NULL;
