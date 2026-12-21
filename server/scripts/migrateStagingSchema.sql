-- Temporary storage for owners who signed up in the app and are not approved yet (additive only).
-- Run AFTER scripts/migrateFleetApprovals.sql:
--   sudo -u postgres psql -d xoogo -v ON_ERROR_STOP=1 < server/scripts/migrateStagingSchema.sql
--
-- Creates schema "staging" with empty copies of the fleet tables (same columns, defaults and
-- unique indexes; no foreign keys). Nothing in the main (public) tables is changed.
-- New sign-ups are saved here; approving the owner on the website moves their rows into the main tables.
--
-- NOTE for future migrations: when a column is added to one of these main tables, add it to the
-- staging copy too (ALTER TABLE staging.<table> ADD COLUMN …). The move copies the columns both have.
BEGIN;

CREATE SCHEMA IF NOT EXISTS staging;
ALTER SCHEMA staging OWNER TO xoogo;

CREATE TABLE IF NOT EXISTS staging.groups              (LIKE public.groups              INCLUDING DEFAULTS INCLUDING CONSTRAINTS INCLUDING INDEXES);
CREATE TABLE IF NOT EXISTS staging.users               (LIKE public.users               INCLUDING DEFAULTS INCLUDING CONSTRAINTS INCLUDING INDEXES);
CREATE TABLE IF NOT EXISTS staging.routes              (LIKE public.routes              INCLUDING DEFAULTS INCLUDING CONSTRAINTS INCLUDING INDEXES);
CREATE TABLE IF NOT EXISTS staging.route_stops         (LIKE public.route_stops         INCLUDING DEFAULTS INCLUDING CONSTRAINTS INCLUDING INDEXES);
CREATE TABLE IF NOT EXISTS staging.buses               (LIKE public.buses               INCLUDING DEFAULTS INCLUDING CONSTRAINTS INCLUDING INDEXES);
CREATE TABLE IF NOT EXISTS staging.trips               (LIKE public.trips               INCLUDING DEFAULTS INCLUDING CONSTRAINTS INCLUDING INDEXES);
CREATE TABLE IF NOT EXISTS staging.trip_routes         (LIKE public.trip_routes         INCLUDING DEFAULTS INCLUDING CONSTRAINTS INCLUDING INDEXES);
CREATE TABLE IF NOT EXISTS staging.trip_stop_times     (LIKE public.trip_stop_times     INCLUDING DEFAULTS INCLUDING CONSTRAINTS INCLUDING INDEXES);
CREATE TABLE IF NOT EXISTS staging.bus_trips           (LIKE public.bus_trips           INCLUDING DEFAULTS INCLUDING CONSTRAINTS INCLUDING INDEXES);
CREATE TABLE IF NOT EXISTS staging.bus_staff           (LIKE public.bus_staff           INCLUDING DEFAULTS INCLUDING CONSTRAINTS INCLUDING INDEXES);
CREATE TABLE IF NOT EXISTS staging.tickets             (LIKE public.tickets             INCLUDING DEFAULTS INCLUDING CONSTRAINTS INCLUDING INDEXES);
CREATE TABLE IF NOT EXISTS staging.expenses            (LIKE public.expenses            INCLUDING DEFAULTS INCLUDING CONSTRAINTS INCLUDING INDEXES);
CREATE TABLE IF NOT EXISTS staging.shift_summaries     (LIKE public.shift_summaries     INCLUDING DEFAULTS INCLUDING CONSTRAINTS INCLUDING INDEXES);
CREATE TABLE IF NOT EXISTS staging.fleet_bank_accounts (LIKE public.fleet_bank_accounts INCLUDING DEFAULTS INCLUDING CONSTRAINTS INCLUDING INDEXES);

-- a fleet in staging is waiting for approval
ALTER TABLE staging.groups ALTER COLUMN approval_status SET DEFAULT 'pending';

ALTER TABLE staging.groups              OWNER TO xoogo;
ALTER TABLE staging.users               OWNER TO xoogo;
ALTER TABLE staging.routes              OWNER TO xoogo;
ALTER TABLE staging.route_stops         OWNER TO xoogo;
ALTER TABLE staging.buses               OWNER TO xoogo;
ALTER TABLE staging.trips               OWNER TO xoogo;
ALTER TABLE staging.trip_routes         OWNER TO xoogo;
ALTER TABLE staging.trip_stop_times     OWNER TO xoogo;
ALTER TABLE staging.bus_trips           OWNER TO xoogo;
ALTER TABLE staging.bus_staff           OWNER TO xoogo;
ALTER TABLE staging.tickets             OWNER TO xoogo;
ALTER TABLE staging.expenses            OWNER TO xoogo;
ALTER TABLE staging.shift_summaries     OWNER TO xoogo;
ALTER TABLE staging.fleet_bank_accounts OWNER TO xoogo;

COMMIT;
