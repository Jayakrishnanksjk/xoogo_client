-- Superadmin's team: website accounts with a ready-made role. ADDITIVE ONLY: adds columns.
-- Run BEFORE deploying the code that uses it:
--   sudo -u postgres psql -d xoogo -v ON_ERROR_STOP=1 < server/scripts/migrateTeamAccounts.sql
BEGIN;
ALTER TABLE users ADD COLUMN IF NOT EXISTS admin_role VARCHAR(30);   -- support | data_entry | manager
ALTER TABLE users ADD COLUMN IF NOT EXISTS admin_perms JSONB;        -- { "confirmDeletions": bool, "mergeStops": bool }
ALTER TABLE users ADD COLUMN IF NOT EXISTS created_by UUID;          -- the superadmin who added them
COMMIT;
