-- Migration for Mobile App support & renaming schedules -> trips (Preserves all existing data)

-- 1. Rename existing schedule tables to trips
ALTER TABLE IF EXISTS schedules RENAME TO trips;
ALTER TABLE IF EXISTS schedule_routes RENAME TO trip_routes;
ALTER TABLE IF EXISTS bus_schedules RENAME TO bus_trips;

-- 2. Extend user roles enum
ALTER TYPE "enum_users_role" ADD VALUE IF NOT EXISTS 'driver';
ALTER TYPE "enum_users_role" ADD VALUE IF NOT EXISTS 'conductor';
ALTER TYPE "enum_users_role" ADD VALUE IF NOT EXISTS 'manager';

-- 3. Add nullable columns to buses
ALTER TABLE buses
  ADD COLUMN IF NOT EXISTS managed_by UUID REFERENCES users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS display_name VARCHAR(255);

-- 4. Create ENUMs for new tables
DO $$ BEGIN
  CREATE TYPE "enum_tickets_passenger_type" AS ENUM ('full', 'half', 'student', 'senior', 'other');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE "enum_tickets_payment_method" AS ENUM ('upi', 'cash');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE "enum_tickets_payment_status" AS ENUM ('pending', 'paid', 'failed');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE "enum_expenses_category" AS ENUM ('fuel', 'maintenance', 'batta', 'toll', 'other');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE "enum_shift_summaries_status" AS ENUM ('open', 'closed', 'verified');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- 5. Create tickets table (referencing renamed trips table)
CREATE TABLE IF NOT EXISTS tickets (
  id UUID PRIMARY KEY,
  ticket_code VARCHAR(255) NOT NULL UNIQUE,
  trip_id UUID NOT NULL REFERENCES trips(id) ON DELETE CASCADE,
  bus_id UUID NOT NULL REFERENCES buses(id) ON DELETE CASCADE,
  from_stop_id UUID NOT NULL REFERENCES stops(id),
  to_stop_id UUID NOT NULL REFERENCES stops(id),
  fare_amount DECIMAL(10, 2) NOT NULL,
  passenger_count INTEGER NOT NULL DEFAULT 1,
  passenger_type "enum_tickets_passenger_type" NOT NULL DEFAULT 'full',
  payment_method "enum_tickets_payment_method" NOT NULL DEFAULT 'cash',
  payment_status "enum_tickets_payment_status" NOT NULL DEFAULT 'paid',
  upi_txn_ref VARCHAR(255),
  issued_by UUID REFERENCES users(id) ON DELETE SET NULL,
  issued_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  scanned_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 6. Create expenses table
CREATE TABLE IF NOT EXISTS expenses (
  id UUID PRIMARY KEY,
  bus_id UUID NOT NULL REFERENCES buses(id) ON DELETE CASCADE,
  trip_id UUID REFERENCES trips(id) ON DELETE SET NULL,
  category "enum_expenses_category" NOT NULL DEFAULT 'other',
  amount DECIMAL(10, 2) NOT NULL,
  notes TEXT,
  recorded_by UUID REFERENCES users(id) ON DELETE SET NULL,
  recorded_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 7. Create shift_summaries table
CREATE TABLE IF NOT EXISTS shift_summaries (
  id UUID PRIMARY KEY,
  bus_id UUID NOT NULL REFERENCES buses(id) ON DELETE CASCADE,
  conductor_id UUID REFERENCES users(id) ON DELETE SET NULL,
  date DATE NOT NULL,
  total_collection DECIMAL(12, 2) NOT NULL DEFAULT 0,
  upi_total DECIMAL(12, 2) NOT NULL DEFAULT 0,
  cash_total DECIMAL(12, 2) NOT NULL DEFAULT 0,
  total_expenses DECIMAL(12, 2) NOT NULL DEFAULT 0,
  net_cash_handover DECIMAL(12, 2) NOT NULL DEFAULT 0,
  tickets_issued INTEGER NOT NULL DEFAULT 0,
  closed_at TIMESTAMPTZ,
  status "enum_shift_summaries_status" NOT NULL DEFAULT 'open',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
