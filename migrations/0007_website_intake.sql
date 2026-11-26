-- Quote requests submitted on the website form (Gravity Forms) arrive as requests with their details.
ALTER TABLE requests ADD COLUMN source TEXT NOT NULL DEFAULT 'manual';
ALTER TABLE requests ADD COLUMN location TEXT;
ALTER TABLE requests ADD COLUMN referral TEXT;
ALTER TABLE requests ADD COLUMN sms_consent INTEGER;
ALTER TABLE requests ADD COLUMN photos TEXT;
ALTER TABLE requests ADD COLUMN external_id TEXT;
CREATE UNIQUE INDEX requests_external ON requests(external_id) WHERE external_id IS NOT NULL;
