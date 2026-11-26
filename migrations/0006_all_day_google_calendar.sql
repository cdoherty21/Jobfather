-- All-day jobs and two-way-safe push of scheduled jobs to Google Calendar.
-- All-day jobs store scheduled_start/scheduled_end as UTC midnights of the calendar dates (end is exclusive, like Google).
ALTER TABLE jobs ADD COLUMN all_day INTEGER NOT NULL DEFAULT 0 CHECK(all_day IN (0,1));
ALTER TABLE jobs ADD COLUMN gcal_sync_needed INTEGER NOT NULL DEFAULT 0;
ALTER TABLE jobs ADD COLUMN gcal_event INTEGER NOT NULL DEFAULT 0;
ALTER TABLE jobs ADD COLUMN gcal_error TEXT;
CREATE INDEX jobs_gcal_pending ON jobs(gcal_sync_needed) WHERE gcal_sync_needed=1;
CREATE TRIGGER jobs_gcal_new AFTER INSERT ON jobs WHEN NEW.scheduled_start IS NOT NULL BEGIN UPDATE jobs SET gcal_sync_needed=1 WHERE id=NEW.id; END;
CREATE TRIGGER jobs_gcal_dirty AFTER UPDATE OF title,scheduled_start,scheduled_end,status,all_day,property_id ON jobs BEGIN UPDATE jobs SET gcal_sync_needed=1,gcal_error=NULL WHERE id=NEW.id; END;
CREATE TRIGGER customers_gcal_dirty AFTER UPDATE OF name,phone ON customers BEGIN UPDATE jobs SET gcal_sync_needed=1 WHERE customer_id=NEW.id AND (scheduled_start IS NOT NULL OR gcal_event=1); END;
CREATE TRIGGER properties_gcal_dirty AFTER UPDATE OF address ON properties BEGIN UPDATE jobs SET gcal_sync_needed=1 WHERE property_id=NEW.id AND (scheduled_start IS NOT NULL OR gcal_event=1); END;
