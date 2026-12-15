-- Allow two fleets (groups) to have the same name. NO rows are deleted.
--  1. Removes the "one fleet per name" uniqueness rule on groups.name (the rule only — the names stay).
--  2. Renames the fleet "DMS (ea65)" back to "DMS" (that one row), and its buses named "DMS (ea65)".
--
-- Run on the server:
--   sudo -u postgres psql -d xoogo -v ON_ERROR_STOP=1 < /root/allowSameFleetNames.sql

BEGIN;

-- Show what will change
SELECT conname AS unique_rule_to_remove
FROM pg_constraint
WHERE conrelid = 'groups'::regclass AND contype = 'u'
  AND conkey = ARRAY[(SELECT attnum FROM pg_attribute WHERE attrelid = 'groups'::regclass AND attname = 'name')]::smallint[];

DO $$
DECLARE r record;
BEGIN
  -- unique constraints on exactly (name)
  FOR r IN
    SELECT conname FROM pg_constraint
    WHERE conrelid = 'groups'::regclass AND contype = 'u'
      AND conkey = ARRAY[(SELECT attnum FROM pg_attribute WHERE attrelid = 'groups'::regclass AND attname = 'name')]::smallint[]
  LOOP
    EXECUTE format('ALTER TABLE groups DROP CONSTRAINT %I', r.conname);
    RAISE NOTICE 'Removed uniqueness rule %', r.conname;
  END LOOP;
  -- stand-alone unique indexes on exactly (name)
  FOR r IN
    SELECT i.relname AS idx FROM pg_index x
    JOIN pg_class i ON i.oid = x.indexrelid
    WHERE x.indrelid = 'groups'::regclass AND x.indisunique AND NOT x.indisprimary
      AND x.indkey::text = (SELECT attnum::text FROM pg_attribute WHERE attrelid = 'groups'::regclass AND attname = 'name')
      AND NOT EXISTS (SELECT 1 FROM pg_constraint c WHERE c.conindid = x.indexrelid)
  LOOP
    EXECUTE format('DROP INDEX %I', r.idx);
    RAISE NOTICE 'Removed unique index %', r.idx;
  END LOOP;
END $$;

-- Buses that copied the old fleet name as their bus name ("Same as group name") get the clean name too
UPDATE buses SET display_name = 'DMS', updated_at = NOW()
WHERE display_name = 'DMS (ea65)' AND group_id = (SELECT id FROM groups WHERE name = 'DMS (ea65)');

UPDATE groups SET name = 'DMS', updated_at = NOW() WHERE name = 'DMS (ea65)';

SELECT id, name, owner_id FROM groups WHERE name LIKE 'DMS%' ORDER BY created_at;

COMMIT;
