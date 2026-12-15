-- ADDITIVE ONLY. Run on the server BEFORE deploying the code that uses it:
--   sudo -u postgres psql -d xoogo -v ON_ERROR_STOP=1 < /root/migrateBusGroupSalary.sql
-- 1. A bus group name per bus (e.g. "Vaishnavi Travels", "Kochi Link"). Empty = the fleet name.
ALTER TABLE buses ADD COLUMN IF NOT EXISTS bus_group VARCHAR(120);
-- 2. "Salary" as an expense type (Daily bata already exists as 'batta').
ALTER TYPE "enum_expenses_category" ADD VALUE IF NOT EXISTS 'salary';
-- 3. Deletion requests: an owner's "Delete" in the app only marks the bus / trip.
--    Superadmin confirms (deletes for good) or restores it on the website.
ALTER TABLE buses ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMPTZ;
ALTER TABLE buses ADD COLUMN IF NOT EXISTS deleted_by UUID;
ALTER TABLE trips ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMPTZ;
ALTER TABLE trips ADD COLUMN IF NOT EXISTS deleted_by UUID;
