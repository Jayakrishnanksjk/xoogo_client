-- App accounts can't sign in to the Nool website. ADDITIVE: adds one column and marks
-- existing app accounts; nothing is deleted. Run BEFORE deploying the code that uses it:
--   sudo -u postgres psql -d xoogo -v ON_ERROR_STOP=1 < server/scripts/migrateAppOnlyUsers.sql
BEGIN;
ALTER TABLE users ADD COLUMN IF NOT EXISTS app_only BOOLEAN NOT NULL DEFAULT FALSE;

-- Existing app accounts: made by the app (placeholder email), or in a fleet that was created from the app.
UPDATE users SET app_only = TRUE
 WHERE role <> 'superadmin'
   AND app_only = FALSE
   AND (email ILIKE '%@mobile.noolweb.app'
        OR group_id IN (SELECT id FROM groups WHERE description = 'Created from the mobile app'));

-- Shows who is now app-only (check this list before deploying)
SELECT role, COUNT(*) AS app_only_accounts FROM users WHERE app_only GROUP BY role ORDER BY role;
COMMIT;
