-- Stop corrections / merging (master data). ADDITIVE ONLY: adds columns and tables, deletes nothing.
-- Run BEFORE deploying the code that uses it:
--   sudo -u postgres psql -d xoogo -v ON_ERROR_STOP=1 < scripts/migrateStopCorrections.sql
BEGIN;

-- A merged (duplicate) stop is kept, never deleted. It points at the stop it was merged into
-- and is hidden from stop search. Undoing a merge clears these again.
ALTER TABLE stops ADD COLUMN IF NOT EXISTS merged_into_id UUID;
ALTER TABLE stops ADD COLUMN IF NOT EXISTS merged_at TIMESTAMPTZ;
CREATE INDEX IF NOT EXISTS stops_merged_into_id_idx ON stops (merged_into_id);

-- History of every merge, with exactly which rows were moved, so each merge can be undone.
CREATE TABLE IF NOT EXISTS stop_merges (
  id          UUID PRIMARY KEY,
  keep_id     UUID NOT NULL,
  merged_ids  JSONB NOT NULL,            -- ["<stop id>", ...]
  details     JSONB NOT NULL,            -- moved rows per table, skipped rows, names before/after
  merged_by   UUID,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  undone_at   TIMESTAMPTZ,
  undone_by   UUID
);

-- Pairs the admin marked "not the same stop", so they stop showing as possible duplicates.
CREATE TABLE IF NOT EXISTS stop_not_duplicates (
  stop_a      UUID NOT NULL,
  stop_b      UUID NOT NULL,
  created_by  UUID,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (stop_a, stop_b)
);

-- the app connects as 'xoogo': it must own the new tables (this script runs as postgres)
ALTER TABLE stop_merges OWNER TO xoogo;
ALTER TABLE stop_not_duplicates OWNER TO xoogo;

COMMIT;
