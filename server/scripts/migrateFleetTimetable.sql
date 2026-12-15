-- Fleet timetable & bus active flag — ADDITIVE ONLY.
-- Adds one column (default TRUE, so every existing bus stays active) and one new table.
-- No existing rows are changed or removed.
--
-- Run on the server BEFORE deploying the code that uses it:
--   sudo -u postgres psql -d xoogo -v ON_ERROR_STOP=1 < /root/migrateFleetTimetable.sql
--
-- Safe to run more than once.

BEGIN;

-- 1. Business on/off switch for a bus (separate from the device's online/offline status)
ALTER TABLE buses ADD COLUMN IF NOT EXISTS is_active BOOLEAN NOT NULL DEFAULT TRUE;

-- 2. Time at each stop of a trip (the trip's timetable)
CREATE TABLE IF NOT EXISTS trip_stop_times (
  id             UUID PRIMARY KEY,
  trip_id        UUID NOT NULL REFERENCES trips(id) ON DELETE CASCADE,
  stop_id        UUID NOT NULL REFERENCES stops(id) ON DELETE CASCADE,
  sequence_order INTEGER NOT NULL,
  arrival_time   TIME,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at     TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (trip_id, sequence_order)
);
CREATE INDEX IF NOT EXISTS trip_stop_times_trip_id_idx ON trip_stop_times (trip_id);

-- 3. The app connects as "xoogo"
ALTER TABLE trip_stop_times OWNER TO xoogo;

COMMIT;
