// Database updates the app applies to itself, so a deploy needs no separate database step (the deploy token can't
// change the database). Each entry mirrors a file in migrations/ exactly — test/selfmigrate.test.js checks they give
// the same schema — and is applied once, in one transaction, the first time a new version runs; it's then recorded
// in d1_migrations so `wrangler d1 migrations apply` treats it as done. Additive changes only.
export const SELF_MIGRATIONS=[{
 name:'0035_imported_history.sql',
 applied:"SELECT 1 FROM sqlite_master WHERE type='table' AND name='job_income'",
 statements:[
  "ALTER TABLE jobs ADD COLUMN imported INTEGER NOT NULL DEFAULT 0 CHECK(imported IN (0,1))",
  "ALTER TABLE invoices ADD COLUMN imported INTEGER NOT NULL DEFAULT 0 CHECK(imported IN (0,1))",
  "ALTER TABLE invoices ADD COLUMN qb_skip INTEGER NOT NULL DEFAULT 0 CHECK(qb_skip IN (0,1))",
  "ALTER TABLE payments ADD COLUMN imported INTEGER NOT NULL DEFAULT 0 CHECK(imported IN (0,1))",
  "ALTER TABLE payments ADD COLUMN qb_skip INTEGER NOT NULL DEFAULT 0 CHECK(qb_skip IN (0,1))",
  "ALTER TABLE properties ADD COLUMN service_only INTEGER NOT NULL DEFAULT 0 CHECK(service_only IN (0,1))",
  "DROP TRIGGER IF EXISTS billing_defaults_to_site",
  `CREATE TRIGGER billing_defaults_to_site AFTER INSERT ON properties WHEN NEW.street IS NOT NULL AND NEW.qb_ship=0 AND NEW.service_only=0 BEGIN
 UPDATE customers SET billing_street=NEW.street,billing_unit=NEW.unit,billing_city=NEW.city,billing_state=NEW.state,billing_zip=NEW.zip,billing_from_site=1
  WHERE id=NEW.customer_id AND billing_street IS NULL;
END`,
  `CREATE TABLE job_income(id TEXT PRIMARY KEY, job_id TEXT NOT NULL REFERENCES jobs(id), kind TEXT NOT NULL DEFAULT 'scrap' CHECK(kind IN ('scrap','other')),
 amount_cents INTEGER NOT NULL CHECK(amount_cents>0), note TEXT, imported INTEGER NOT NULL DEFAULT 0 CHECK(imported IN (0,1)), created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP)`,
  "CREATE INDEX job_income_job ON job_income(job_id)",
  "CREATE INDEX job_income_created ON job_income(created_at)",
 ],
},{
 name:'0036_job_routes.sql',
 applied:"SELECT 1 FROM sqlite_master WHERE type='table' AND name='job_routes'",
 statements:[
  `CREATE TABLE job_routes(job_id TEXT PRIMARY KEY REFERENCES jobs(id), stops TEXT NOT NULL, legs TEXT, miles REAL NOT NULL DEFAULT 0 CHECK(miles>=0),
 rate_cents INTEGER NOT NULL DEFAULT 100 CHECK(rate_cents>=0), expense_id TEXT, updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP)`,
  `INSERT INTO disposal_sites(id,name,address,is_default,active)
 SELECT 'alpco','Alpco','846 Macedon Center Rd, Macedon, NY 14502',CASE WHEN EXISTS (SELECT 1 FROM disposal_sites WHERE is_default=1 AND active=1) THEN 0 ELSE 1 END,1
 WHERE NOT EXISTS (SELECT 1 FROM disposal_sites WHERE lower(name) LIKE 'alpco%')`,
 ],
},{
 name:'0037_expense_source.sql',
 applied:"SELECT 1 FROM sqlite_master WHERE type='index' AND name='expenses_job_source'",
 statements:[
  "ALTER TABLE expenses ADD COLUMN source TEXT CHECK(source IS NULL OR source IN ('mileage','labor'))",
  "UPDATE expenses SET source='mileage' WHERE id IN (SELECT expense_id FROM job_routes WHERE expense_id IS NOT NULL)",
  "CREATE INDEX expenses_job_source ON expenses(job_id,source)",
 ],
},{
 name:'0038_job_visits.sql',
 applied:"SELECT 1 FROM sqlite_master WHERE type='table' AND name='job_visits'",
 statements:[
  `CREATE TABLE job_visits(id TEXT PRIMARY KEY, job_id TEXT NOT NULL REFERENCES jobs(id), starts_at TEXT NOT NULL, ends_at TEXT NOT NULL,
 all_day INTEGER NOT NULL DEFAULT 0 CHECK(all_day IN (0,1)), position INTEGER NOT NULL DEFAULT 0, gcal_event INTEGER NOT NULL DEFAULT 0,
 created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, CHECK(ends_at>starts_at))`,
  "CREATE INDEX job_visits_job ON job_visits(job_id)",
  "CREATE INDEX job_visits_start ON job_visits(starts_at)",
 ],
}];

const ready=new WeakMap();
// Called before requests and scheduled tasks; after the first success for a database it costs nothing.
export function ensureSchema(env){
 if(!env?.DB)return Promise.resolve();
 if(!ready.has(env.DB))ready.set(env.DB,apply(env).catch(e=>{ready.delete(env.DB);throw e;}));
 return ready.get(env.DB);
}
async function apply(env){
 const D=env.DB;
 for(const m of SELF_MIGRATIONS){
  if(await D.prepare(m.applied).first())continue;
  const list=m.statements.map(s=>D.prepare(s));
  if(await D.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='d1_migrations'").first())
   list.push(D.prepare('INSERT INTO d1_migrations(name) SELECT ? WHERE NOT EXISTS (SELECT 1 FROM d1_migrations WHERE name=?)').bind(m.name,m.name));
  try{await D.batch(list);}
  catch(e){if(!await D.prepare(m.applied).first())throw e;}// another request applied it at the same moment
 }
}
