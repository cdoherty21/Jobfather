-- Change tracking for QuickBooks sync. New and edited records are flagged; the sync clears the flag.
ALTER TABLE customers ADD COLUMN qb_sync_needed INTEGER NOT NULL DEFAULT 1;
ALTER TABLE expenses ADD COLUMN qb_id TEXT;
ALTER TABLE expenses ADD COLUMN qb_error TEXT;
ALTER TABLE expenses ADD COLUMN qb_sync_needed INTEGER NOT NULL DEFAULT 1;
ALTER TABLE invoices ADD COLUMN qb_sync_needed INTEGER NOT NULL DEFAULT 0;
CREATE INDEX customers_qb_pending ON customers(qb_sync_needed) WHERE qb_sync_needed=1;
CREATE INDEX expenses_qb_pending ON expenses(qb_sync_needed) WHERE qb_sync_needed=1;
CREATE INDEX customers_qb_id ON customers(qb_id) WHERE qb_id IS NOT NULL;
CREATE TRIGGER customers_qb_dirty AFTER UPDATE OF name,email,phone ON customers BEGIN UPDATE customers SET qb_sync_needed=1,qb_error=NULL WHERE id=NEW.id; END;
CREATE TRIGGER expenses_qb_dirty AFTER UPDATE OF category,amount_cents,weight_lb ON expenses BEGIN UPDATE expenses SET qb_sync_needed=1,qb_error=NULL WHERE id=NEW.id; END;
CREATE TRIGGER invoices_qb_dirty AFTER UPDATE OF total_cents,status ON invoices WHEN NEW.qb_id IS NOT NULL AND (NEW.total_cents<>OLD.total_cents OR (NEW.status='void' AND OLD.status<>'void')) BEGIN UPDATE invoices SET qb_sync_needed=1,qb_error=NULL WHERE id=NEW.id; END;
