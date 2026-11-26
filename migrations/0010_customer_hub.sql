-- Customer Hub: secure client links, online quote approval with e-signature, deposits, quote history.
-- Additive only: existing quotes keep working; new columns default to "not used".

-- Expiring, revocable links. Only a SHA-256 hash of the token is stored.
CREATE TABLE hub_links(id TEXT PRIMARY KEY, customer_id TEXT NOT NULL REFERENCES customers(id), token_hash TEXT NOT NULL UNIQUE, created_by TEXT REFERENCES users(id), created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, expires_at TEXT NOT NULL, revoked_at TEXT, last_used_at TEXT);
CREATE INDEX hub_links_customer ON hub_links(customer_id);

ALTER TABLE quotes ADD COLUMN message TEXT;                          -- note to the client shown in the hub
ALTER TABLE quotes ADD COLUMN deposit_cents INTEGER NOT NULL DEFAULT 0 CHECK(deposit_cents>=0);
ALTER TABLE quotes ADD COLUMN valid_until TEXT;                      -- set when sent
ALTER TABLE quotes ADD COLUMN sent_at TEXT;
ALTER TABLE quotes ADD COLUMN viewed_at TEXT;                        -- first time the client opened it
ALTER TABLE quotes ADD COLUMN responded_at TEXT;                     -- approved / declined / changes requested
ALTER TABLE quotes ADD COLUMN client_note TEXT;                      -- decline reason or requested changes
ALTER TABLE quotes ADD COLUMN changes_requested INTEGER NOT NULL DEFAULT 0 CHECK(changes_requested IN (0,1));
ALTER TABLE quotes ADD COLUMN version INTEGER NOT NULL DEFAULT 1;

-- Electronic signature evidence, frozen at the moment of approval.
CREATE TABLE quote_signatures(id TEXT PRIMARY KEY, quote_id TEXT NOT NULL REFERENCES quotes(id), version INTEGER NOT NULL, signer_name TEXT NOT NULL, signed_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, ip TEXT, user_agent TEXT, terms TEXT, total_cents INTEGER NOT NULL, deposit_cents INTEGER NOT NULL DEFAULT 0, items TEXT NOT NULL, document_hash TEXT NOT NULL);
CREATE INDEX quote_signatures_quote ON quote_signatures(quote_id);

-- Timeline: sent, viewed, approved, declined, changes requested, revised, deposit paid.
CREATE TABLE quote_events(id INTEGER PRIMARY KEY AUTOINCREMENT, quote_id TEXT NOT NULL REFERENCES quotes(id), kind TEXT NOT NULL, detail TEXT, actor TEXT, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP);
CREATE INDEX quote_events_quote ON quote_events(quote_id,id);

-- Earlier versions of a quote, saved when a sent quote is revised.
CREATE TABLE quote_revisions(id TEXT PRIMARY KEY, quote_id TEXT NOT NULL REFERENCES quotes(id), version INTEGER NOT NULL, snapshot TEXT NOT NULL, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, UNIQUE(quote_id,version));

-- Deposits paid online before an invoice exists. Applied to the invoice as a payment when it is created.
CREATE TABLE quote_deposits(id TEXT PRIMARY KEY, quote_id TEXT NOT NULL REFERENCES quotes(id), amount_cents INTEGER NOT NULL CHECK(amount_cents>0), provider TEXT NOT NULL DEFAULT 'stripe', external_id TEXT UNIQUE, applied_invoice_id TEXT REFERENCES invoices(id), created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP);
CREATE INDEX quote_deposits_quote ON quote_deposits(quote_id);

CREATE TRIGGER apply_deposits_to_invoice AFTER INSERT ON invoices BEGIN
 INSERT OR IGNORE INTO payments(id,invoice_id,amount_cents,provider,external_id,reference)
  SELECT 'deposit:'||d.id,NEW.id,d.amount_cents,d.provider,d.external_id,'Deposit' FROM quote_deposits d JOIN jobs j ON j.quote_id=d.quote_id WHERE j.id=NEW.job_id AND d.applied_invoice_id IS NULL;
 UPDATE quote_deposits SET applied_invoice_id=NEW.id WHERE applied_invoice_id IS NULL AND quote_id=(SELECT quote_id FROM jobs WHERE id=NEW.job_id);
END;
-- An invoice marked sent that already has payments (deposits) goes straight to partially paid / paid.
CREATE TRIGGER invoice_sent_with_payments AFTER UPDATE OF status ON invoices WHEN NEW.status='sent' AND EXISTS (SELECT 1 FROM payments WHERE invoice_id=NEW.id) BEGIN
 UPDATE invoices SET status=CASE WHEN (SELECT sum(amount_cents) FROM payments WHERE invoice_id=NEW.id)>=NEW.total_cents THEN 'paid' ELSE 'partial' END WHERE id=NEW.id;
END;
