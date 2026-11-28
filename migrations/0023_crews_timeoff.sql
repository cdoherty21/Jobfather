-- Named crews, time off, and custom recurrence rules. Additive only.
CREATE TABLE crews(id TEXT PRIMARY KEY, name TEXT NOT NULL, color TEXT NOT NULL DEFAULT '#c9a24a', active INTEGER NOT NULL DEFAULT 1 CHECK(active IN (0,1)),
 created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE crew_members(crew_id TEXT NOT NULL REFERENCES crews(id), user_id TEXT NOT NULL REFERENCES users(id), PRIMARY KEY(crew_id,user_id));
CREATE INDEX crew_members_user ON crew_members(user_id);
-- The crew a job was booked for (its members are copied into job_assignments, which stays the source of truth).
ALTER TABLE jobs ADD COLUMN crew_id TEXT REFERENCES crews(id);

-- Days someone isn't available. Crew members can request; owners/office approve.
CREATE TABLE time_off(id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id), start_date TEXT NOT NULL, end_date TEXT NOT NULL,
 reason TEXT, status TEXT NOT NULL DEFAULT 'approved' CHECK(status IN ('requested','approved','declined')),
 created_by TEXT REFERENCES users(id), decided_by TEXT REFERENCES users(id), created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
 CHECK(end_date>=start_date));
CREATE INDEX time_off_user ON time_off(user_id,start_date);
CREATE INDEX time_off_dates ON time_off(start_date,end_date);

-- Custom recurrence (JSON): {"every":N,"unit":"day"|"week"|"month","weekdays":[1,4],"nth":2,"weekday":2}.
-- `frequency` keeps a compatible base value for older code.
ALTER TABLE job_series ADD COLUMN rule TEXT;
ALTER TABLE job_series ADD COLUMN crew_id TEXT REFERENCES crews(id);
