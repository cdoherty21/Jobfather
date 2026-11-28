-- Company branding (logo shown to customers on the hub, documents, emails and payment pages). Additive only;
-- without an uploaded logo the built-in one is used, so nothing changes until an owner uploads one.
CREATE TABLE brand_assets(key TEXT PRIMARY KEY CHECK(key IN ('logo')), content_type TEXT NOT NULL, size INTEGER NOT NULL, data BLOB NOT NULL, updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP);
