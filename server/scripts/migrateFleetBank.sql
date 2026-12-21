-- Owner bank account for a fleet (payouts). ADDITIVE ONLY: one new table.
-- The account number is stored encrypted (needs BANK_ENC_KEY in server/.env), plus its last 4 digits.
-- Changing it: support "unlocks" it on the website → the old row is kept as 'replaced', the owner adds a new one.
-- Run BEFORE deploying the code that uses it:
--   sudo -u postgres psql -d xoogo -v ON_ERROR_STOP=1 < server/scripts/migrateFleetBank.sql
BEGIN;
CREATE TABLE IF NOT EXISTS fleet_bank_accounts (
  id            UUID PRIMARY KEY,
  group_id      UUID NOT NULL,
  added_by      UUID,
  holder_name   VARCHAR(120) NOT NULL,
  account_enc   TEXT NOT NULL,
  account_last4 VARCHAR(4) NOT NULL,
  ifsc          VARCHAR(11) NOT NULL,
  bank_name     VARCHAR(160),
  status        VARCHAR(20) NOT NULL DEFAULT 'active',   -- active | replaced
  unlocked_by   UUID,
  unlocked_at   TIMESTAMPTZ,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
-- one active bank account per fleet
CREATE UNIQUE INDEX IF NOT EXISTS fleet_bank_one_active ON fleet_bank_accounts (group_id) WHERE status = 'active';
-- the app connects as 'xoogo': it must own the table (this script runs as postgres)
ALTER TABLE fleet_bank_accounts OWNER TO xoogo;
COMMIT;
