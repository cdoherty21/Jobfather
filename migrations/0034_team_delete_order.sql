-- Removing a worker: the account is marked deleted (it can't sign in and leaves the team list), but their name stays
-- on past timesheets and jobs so payroll and job history are kept. Owners can't be deleted.
-- list_position: owners shown first in this order (lower first); everyone else after them.
ALTER TABLE users ADD COLUMN deleted_at TEXT;
ALTER TABLE users ADD COLUMN list_position INTEGER;
