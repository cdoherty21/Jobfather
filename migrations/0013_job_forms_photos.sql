-- Job forms / checklists and job photos. Additive only.
CREATE TABLE form_templates(id TEXT PRIMARY KEY, name TEXT NOT NULL, description TEXT, fields TEXT NOT NULL,
 auto_attach INTEGER NOT NULL DEFAULT 0 CHECK(auto_attach IN (0,1)),          -- added to every job automatically
 required INTEGER NOT NULL DEFAULT 0 CHECK(required IN (0,1)),                -- must be finished before a job can be completed
 active INTEGER NOT NULL DEFAULT 1 CHECK(active IN (0,1)), created_by TEXT REFERENCES users(id), created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, updated_at TEXT);

-- A filled-in form keeps its own copy of the questions, so editing a template never changes past answers.
CREATE TABLE job_forms(id TEXT PRIMARY KEY, job_id TEXT NOT NULL REFERENCES jobs(id), template_id TEXT REFERENCES form_templates(id), name TEXT NOT NULL, fields TEXT NOT NULL,
 answers TEXT NOT NULL DEFAULT '{}', required INTEGER NOT NULL DEFAULT 0, status TEXT NOT NULL DEFAULT 'in_progress' CHECK(status IN ('in_progress','completed')),
 completed_by TEXT REFERENCES users(id), completed_at TEXT, updated_by TEXT REFERENCES users(id), updated_at TEXT, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, UNIQUE(job_id,template_id));
CREATE INDEX job_forms_job ON job_forms(job_id);

-- Photos are resized in the browser before upload. Stored in D1 (free) unless an R2 bucket is bound as PHOTOS.
CREATE TABLE job_photos(id TEXT PRIMARY KEY, job_id TEXT NOT NULL REFERENCES jobs(id), kind TEXT NOT NULL DEFAULT 'other' CHECK(kind IN ('before','after','other')), caption TEXT,
 content_type TEXT NOT NULL, size INTEGER NOT NULL, width INTEGER, height INTEGER, storage TEXT NOT NULL DEFAULT 'd1' CHECK(storage IN ('d1','r2')), data BLOB,
 uploaded_by TEXT REFERENCES users(id), created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP);
CREATE INDEX job_photos_job ON job_photos(job_id,created_at);
