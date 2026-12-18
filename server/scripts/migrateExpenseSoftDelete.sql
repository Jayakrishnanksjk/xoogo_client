-- Deleting an expense in the app only hides it (ADDITIVE ONLY: no data is removed).
-- Run BEFORE deploying the code that uses it:
--   sudo -u postgres psql -d xoogo -v ON_ERROR_STOP=1 < server/scripts/migrateExpenseSoftDelete.sql
BEGIN;
ALTER TABLE expenses ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMPTZ;
ALTER TABLE expenses ADD COLUMN IF NOT EXISTS deleted_by UUID;
COMMIT;
