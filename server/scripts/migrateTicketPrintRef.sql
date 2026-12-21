-- One printed ticket with several passenger types (e.g. Full x2 + Half x1) is stored as one row
-- per type. print_ref links those rows so the app can show them as one ticket.
-- ADDITIVE ONLY: one new column + index. Old tickets simply have no print_ref.
-- Run BEFORE deploying the code that uses it:
--   sudo -u postgres psql -d xoogo -v ON_ERROR_STOP=1 < server/scripts/migrateTicketPrintRef.sql
BEGIN;
ALTER TABLE tickets ADD COLUMN IF NOT EXISTS print_ref VARCHAR(64);
CREATE INDEX IF NOT EXISTS tickets_print_ref_idx ON tickets (print_ref);
COMMIT;
