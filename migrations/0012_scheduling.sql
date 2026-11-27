-- Scheduling & dispatch: map coordinates for properties, recurring job series. Additive only.
ALTER TABLE properties ADD COLUMN lat REAL;
ALTER TABLE properties ADD COLUMN lon REAL;
ALTER TABLE properties ADD COLUMN geocoded_at TEXT;   -- set even when lookup finds nothing, so it isn't retried constantly

-- A recurring series creates ordinary jobs ahead of time (see src/schedule.js), so every job feature keeps working.
CREATE TABLE job_series(id TEXT PRIMARY KEY, customer_id TEXT NOT NULL REFERENCES customers(id), property_id TEXT REFERENCES properties(id), quote_id TEXT REFERENCES quotes(id),
 title TEXT NOT NULL, frequency TEXT NOT NULL CHECK(frequency IN ('weekly','biweekly','monthly')), start_date TEXT NOT NULL, time_of_day TEXT, duration_minutes INTEGER NOT NULL DEFAULT 120 CHECK(duration_minutes>0 AND duration_minutes<=1440),
 all_day INTEGER NOT NULL DEFAULT 0 CHECK(all_day IN (0,1)), until_date TEXT, tz TEXT NOT NULL DEFAULT 'America/New_York', crew TEXT NOT NULL DEFAULT '[]',
 active INTEGER NOT NULL DEFAULT 1 CHECK(active IN (0,1)), generated_through TEXT, created_by TEXT REFERENCES users(id), created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, stopped_at TEXT);
CREATE INDEX job_series_customer ON job_series(customer_id);
ALTER TABLE jobs ADD COLUMN series_id TEXT REFERENCES job_series(id);
CREATE INDEX jobs_series ON jobs(series_id);
