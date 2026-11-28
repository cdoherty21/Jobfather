-- Junk removal module: vehicles, maintenance, item weight library, job/quote inventory, saved estimates,
-- dump-ticket photos. Additive only. The module can be switched off in Settings (setting 'junk.enabled').
CREATE TABLE vehicles(id TEXT PRIMARY KEY, name TEXT NOT NULL, kind TEXT NOT NULL DEFAULT 'truck' CHECK(kind IN ('truck','trailer','dump_truck','other')),
 capacity_cu_yd REAL CHECK(capacity_cu_yd IS NULL OR capacity_cu_yd>0), capacity_lb INTEGER CHECK(capacity_lb IS NULL OR capacity_lb>0),
 cost_per_mile_cents INTEGER NOT NULL DEFAULT 0 CHECK(cost_per_mile_cents>=0), monthly_fixed_cents INTEGER NOT NULL DEFAULT 0 CHECK(monthly_fixed_cents>=0),
 active INTEGER NOT NULL DEFAULT 1 CHECK(active IN (0,1)), notes TEXT, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE vehicle_maintenance(id TEXT PRIMARY KEY, vehicle_id TEXT NOT NULL REFERENCES vehicles(id), date TEXT NOT NULL, description TEXT NOT NULL, cost_cents INTEGER NOT NULL DEFAULT 0 CHECK(cost_cents>=0),
 odometer INTEGER, next_due_date TEXT, created_by TEXT REFERENCES users(id), created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP);
CREATE INDEX vehicle_maintenance_vehicle ON vehicle_maintenance(vehicle_id,date);
ALTER TABLE jobs ADD COLUMN vehicle_id TEXT REFERENCES vehicles(id);

-- Typical weights/volumes used for estimates; editable. Values are estimates, not measurements.
CREATE TABLE item_library(id TEXT PRIMARY KEY, name TEXT NOT NULL, category TEXT, weight_lb REAL NOT NULL CHECK(weight_lb>=0), volume_cu_yd REAL NOT NULL CHECK(volume_cu_yd>=0),
 surcharge_cents INTEGER NOT NULL DEFAULT 0 CHECK(surcharge_cents>=0), active INTEGER NOT NULL DEFAULT 1 CHECK(active IN (0,1)), created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP);

-- Inventory on a quote (estimate) or a job (what was actually there), with where each item went.
CREATE TABLE inventory_items(id TEXT PRIMARY KEY, parent_type TEXT NOT NULL CHECK(parent_type IN ('quote','job')), parent_id TEXT NOT NULL, name TEXT NOT NULL,
 quantity REAL NOT NULL DEFAULT 1 CHECK(quantity>0), weight_lb REAL, volume_cu_yd REAL, disposition TEXT NOT NULL DEFAULT 'dump' CHECK(disposition IN ('dump','donate','recycle','keep','resell')),
 position INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP);
CREATE INDEX inventory_items_parent ON inventory_items(parent_type,parent_id);

-- The estimate behind a quote (inputs and results), kept for estimated-vs-actual comparisons.
ALTER TABLE quotes ADD COLUMN estimate TEXT;

-- Photo of a dump ticket / receipt attached to an expense.
CREATE TABLE expense_receipts(expense_id TEXT PRIMARY KEY REFERENCES expenses(id), content_type TEXT NOT NULL, size INTEGER NOT NULL, data BLOB NOT NULL, uploaded_by TEXT REFERENCES users(id), created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP);
