PRAGMA foreign_keys=ON;
CREATE TABLE quote_line_items(id TEXT PRIMARY KEY, quote_id TEXT NOT NULL REFERENCES quotes(id), description TEXT NOT NULL, quantity REAL NOT NULL CHECK(quantity>0 AND quantity<=1000000), unit_price_cents INTEGER NOT NULL CHECK(unit_price_cents>=0), optional INTEGER NOT NULL DEFAULT 0 CHECK(optional IN (0,1)), selected INTEGER NOT NULL DEFAULT 1 CHECK(selected IN (0,1)), position INTEGER NOT NULL DEFAULT 0 CHECK(position>=0), created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP);
CREATE INDEX quote_line_items_quote ON quote_line_items(quote_id,position);
ALTER TABLE payments ADD COLUMN reference TEXT;
