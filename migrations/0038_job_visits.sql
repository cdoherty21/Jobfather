-- More than one date/time on a job (one job, several visits). The job's own scheduled_start/end is visit 1; rows here
-- are visits 2, 3… in order. gcal_event: this visit has its own Google Calendar event. Additive only.
CREATE TABLE job_visits(id TEXT PRIMARY KEY, job_id TEXT NOT NULL REFERENCES jobs(id), starts_at TEXT NOT NULL, ends_at TEXT NOT NULL,
 all_day INTEGER NOT NULL DEFAULT 0 CHECK(all_day IN (0,1)), position INTEGER NOT NULL DEFAULT 0, gcal_event INTEGER NOT NULL DEFAULT 0,
 created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, CHECK(ends_at>starts_at));
CREATE INDEX job_visits_job ON job_visits(job_id);
CREATE INDEX job_visits_start ON job_visits(starts_at);
