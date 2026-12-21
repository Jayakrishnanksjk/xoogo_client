-- Owner approval + "changes wait for approval" (additive only: nothing is changed or deleted)
--   sudo -u postgres psql -d xoogo -v ON_ERROR_STOP=1 < server/scripts/migrateFleetApprovals.sql
--
-- Existing fleets count as approved (DEFAULT 'approved'), so from now on their bus/trip/stop changes
-- from the app wait for superadmin approval. New owners who sign up in the app start as 'pending'.
BEGIN;

ALTER TABLE groups ADD COLUMN IF NOT EXISTS approval_status VARCHAR(16) NOT NULL DEFAULT 'approved';
ALTER TABLE groups ADD COLUMN IF NOT EXISTS approved_at TIMESTAMPTZ;
ALTER TABLE groups ADD COLUMN IF NOT EXISTS approved_by UUID;
ALTER TABLE groups ADD COLUMN IF NOT EXISTS expired_at TIMESTAMPTZ;

-- set when a fleet's routes are hidden because the owner wasn't approved in time (cleared on approval)
ALTER TABLE routes ADD COLUMN IF NOT EXISTS hidden_at TIMESTAMPTZ;

CREATE TABLE IF NOT EXISTS fleet_change_requests (
  id            UUID PRIMARY KEY,
  group_id      UUID NOT NULL,
  batch_id      VARCHAR(64) NOT NULL,
  seq           INTEGER NOT NULL DEFAULT 1,
  kind          VARCHAR(24) NOT NULL,
  method        VARCHAR(8) NOT NULL,
  path          TEXT NOT NULL,
  body          JSONB,
  target_type   VARCHAR(16),
  target_id     TEXT,
  summary       TEXT,
  before        JSONB,
  status        VARCHAR(16) NOT NULL DEFAULT 'pending',
  requested_by  UUID,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  reviewed_by   UUID,
  reviewed_at   TIMESTAMPTZ,
  note          TEXT,
  result        JSONB
);
CREATE INDEX IF NOT EXISTS fleet_change_requests_group_idx ON fleet_change_requests (group_id, status);
CREATE INDEX IF NOT EXISTS fleet_change_requests_batch_idx ON fleet_change_requests (batch_id);
ALTER TABLE fleet_change_requests OWNER TO xoogo;

COMMIT;
