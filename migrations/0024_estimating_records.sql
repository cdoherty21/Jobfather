-- Disposal facilities with their own rates, a trailer on jobs (truck + trailer), job instructions for the crew,
-- and internal client notes. Additive only.
CREATE TABLE disposal_sites(id TEXT PRIMARY KEY, name TEXT NOT NULL, address TEXT, rate_per_ton_cents INTEGER NOT NULL DEFAULT 0 CHECK(rate_per_ton_cents>=0),
 min_fee_cents INTEGER NOT NULL DEFAULT 0 CHECK(min_fee_cents>=0), miles_from_shop REAL CHECK(miles_from_shop IS NULL OR miles_from_shop>=0), accepts TEXT,
 is_default INTEGER NOT NULL DEFAULT 0 CHECK(is_default IN (0,1)), active INTEGER NOT NULL DEFAULT 1 CHECK(active IN (0,1)), created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP);
ALTER TABLE jobs ADD COLUMN trailer_id TEXT REFERENCES vehicles(id);
ALTER TABLE jobs ADD COLUMN disposal_site_id TEXT REFERENCES disposal_sites(id);
-- Notes for the crew on the job page and their phone (gate codes, stairs, what stays).
ALTER TABLE jobs ADD COLUMN instructions TEXT;
-- Internal notes about a client (never shown to the client).
ALTER TABLE customers ADD COLUMN notes TEXT;
