-- Owner fleet setup from the mobile app — ADDITIVE ONLY.
-- Adds nullable columns and one new table. No existing rows are changed or removed.
--
-- Run on the server BEFORE deploying the code that uses it:
--   sudo -u postgres psql -d xoogo -v ON_ERROR_STOP=1 -f server/scripts/migrateOwnerFleet.sql
--
-- Safe to run more than once.

BEGIN;

-- 1. Routes and trips can belong to one fleet (group). NULL = shared / created by admin (all existing rows).
ALTER TABLE routes ADD COLUMN IF NOT EXISTS group_id UUID REFERENCES groups(id) ON DELETE SET NULL;
ALTER TABLE trips  ADD COLUMN IF NOT EXISTS group_id UUID REFERENCES groups(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS routes_group_id_idx ON routes (group_id);
CREATE INDEX IF NOT EXISTS trips_group_id_idx  ON trips (group_id);

-- 2. Staff assigned to specific buses (manager / driver / conductor)
CREATE TABLE IF NOT EXISTS bus_staff (
  id         UUID PRIMARY KEY,
  bus_id     UUID NOT NULL REFERENCES buses(id) ON DELETE CASCADE,
  user_id    UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role       VARCHAR(20) NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (bus_id, user_id)
);
CREATE INDEX IF NOT EXISTS bus_staff_user_id_idx ON bus_staff (user_id);

-- 3. The app connects as "xoogo": make sure it owns / can use everything new
ALTER TABLE bus_staff OWNER TO xoogo;
GRANT SELECT, INSERT, UPDATE, DELETE ON bus_staff TO xoogo;

COMMIT;

-- Check (read-only):
--   \d bus_staff
--   SELECT column_name FROM information_schema.columns WHERE table_name IN ('routes','trips') AND column_name = 'group_id';
