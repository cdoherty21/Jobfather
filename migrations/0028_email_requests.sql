-- 1) Quote requests read from the website form's notification emails in Gmail. The customer's photos point at the
--    Gmail attachment or the website link (loaded when opened), or at a copy in Google Drive when Drive storage is on.
--    They follow the request to its quote and job (quotes.request_id).
-- 2) Optional Google Drive storage for job photos and dump-ticket pictures (drive_id = the file in Drive; the
--    database copy is then emptied). Drive only sees files Jobfather itself created (drive.file permission).
CREATE TABLE request_photos(id TEXT PRIMARY KEY, request_id TEXT NOT NULL REFERENCES requests(id),
 source TEXT NOT NULL CHECK(source IN ('gmail','url','drive')), message_id TEXT, part_id TEXT, url TEXT, drive_id TEXT,
 filename TEXT, content_type TEXT, size INTEGER, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
 CHECK((source='gmail' AND message_id IS NOT NULL AND part_id IS NOT NULL) OR (source='url' AND url IS NOT NULL) OR (source='drive' AND drive_id IS NOT NULL)));
CREATE INDEX request_photos_request ON request_photos(request_id);
ALTER TABLE requests ADD COLUMN email_link TEXT;
ALTER TABLE quotes ADD COLUMN request_id TEXT REFERENCES requests(id);
CREATE INDEX quotes_request ON quotes(request_id) WHERE request_id IS NOT NULL;
ALTER TABLE job_photos ADD COLUMN drive_id TEXT;
ALTER TABLE expense_receipts ADD COLUMN drive_id TEXT;
ALTER TABLE jobs ADD COLUMN drive_folder_id TEXT;
