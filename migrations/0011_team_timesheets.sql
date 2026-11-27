-- Team roles, job assignments and timesheets. Additive only.
-- access applies to non-owner accounts: 'office' (everything except team management) or 'crew' (assigned jobs + own time).
ALTER TABLE users ADD COLUMN access TEXT NOT NULL DEFAULT 'office' CHECK(access IN ('office','crew'));
ALTER TABLE users ADD COLUMN hourly_rate_cents INTEGER NOT NULL DEFAULT 0 CHECK(hourly_rate_cents>=0);

CREATE TABLE job_assignments(job_id TEXT NOT NULL REFERENCES jobs(id), user_id TEXT NOT NULL REFERENCES users(id), assigned_by TEXT REFERENCES users(id), assigned_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, PRIMARY KEY(job_id,user_id));
CREATE INDEX job_assignments_user ON job_assignments(user_id);

-- Times are UTC ISO strings (e.g. 2026-11-27T14:05:00.000Z).
CREATE TABLE time_entries(id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id), job_id TEXT REFERENCES jobs(id), started_at TEXT NOT NULL, ended_at TEXT, note TEXT,
 source TEXT NOT NULL DEFAULT 'clock' CHECK(source IN ('clock','manual')), created_by TEXT REFERENCES users(id), approved_at TEXT, approved_by TEXT REFERENCES users(id),
 created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, updated_at TEXT, CHECK(ended_at IS NULL OR ended_at>started_at));
-- One running clock per person.
CREATE UNIQUE INDEX time_entries_one_open ON time_entries(user_id) WHERE ended_at IS NULL;
CREATE INDEX time_entries_started ON time_entries(started_at);
CREATE INDEX time_entries_job ON time_entries(job_id);
