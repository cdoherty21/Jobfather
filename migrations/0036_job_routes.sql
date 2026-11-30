-- Mileage on a job: the route driven (stops in order), its road miles and the rate, and the "Fuel & mileage" job
-- cost it created (expense_id, a plain reference so deleting that cost by hand still works). Additive only.
CREATE TABLE job_routes(job_id TEXT PRIMARY KEY REFERENCES jobs(id), stops TEXT NOT NULL, legs TEXT, miles REAL NOT NULL DEFAULT 0 CHECK(miles>=0),
 rate_cents INTEGER NOT NULL DEFAULT 100 CHECK(rate_cents>=0), expense_id TEXT, updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP);
-- Alpco is the usual dump: make sure the system knows it (the default site only if none is set).
INSERT INTO disposal_sites(id,name,address,is_default,active)
 SELECT 'alpco','Alpco','846 Macedon Center Rd, Macedon, NY 14502',CASE WHEN EXISTS (SELECT 1 FROM disposal_sites WHERE is_default=1 AND active=1) THEN 0 ELSE 1 END,1
 WHERE NOT EXISTS (SELECT 1 FROM disposal_sites WHERE lower(name) LIKE 'alpco%');
