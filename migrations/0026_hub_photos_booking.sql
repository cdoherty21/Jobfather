-- Photos the business chooses to share with the client in their hub. Additive only; nothing is shared by default.
ALTER TABLE job_photos ADD COLUMN shared INTEGER NOT NULL DEFAULT 0 CHECK(shared IN (0,1));
-- Where an online booking came from (shows on the job; the hub booking flow sets it).
ALTER TABLE jobs ADD COLUMN booked_online INTEGER NOT NULL DEFAULT 0 CHECK(booked_online IN (0,1));
