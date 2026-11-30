-- Job costs kept in step with another part of the job: 'mileage' (the Mileage route) or 'labor' (timesheets).
-- Typed costs (dump fees, other) have no source. Additive only.
ALTER TABLE expenses ADD COLUMN source TEXT CHECK(source IS NULL OR source IN ('mileage','labor'));
UPDATE expenses SET source='mileage' WHERE id IN (SELECT expense_id FROM job_routes WHERE expense_id IS NOT NULL);
CREATE INDEX expenses_job_source ON expenses(job_id,source);
