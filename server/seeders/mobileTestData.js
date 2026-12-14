/**
 * Mobile-app test data seeder — INSERT ONLY.
 *
 * Fills a bus group with sample tickets and expenses so the admin
 * Bus Details / Owner pages have finance data to show.
 *
 *   node seeders/mobileTestData.js --group "DMS"              # seed 3 days
 *   node seeders/mobileTestData.js --group "DMS" --days 7
 *   node seeders/mobileTestData.js --group "DMS" --dry-run    # show what would be inserted
 *
 * Safety:
 *  - Never deletes or updates existing rows.
 *  - The ONLY write to an existing row: if the group has no owner (owner_id is empty),
 *    it is linked to a test owner account. A group that already has an owner is left alone.
 *  - Re-running is safe: tickets use fixed codes (SEED-<busId>-<date>-<n>) and expenses are
 *    skipped if the same seeded entry already exists for that bus/day.
 */
import dotenv from 'dotenv'
import path from 'path'
import { fileURLToPath } from 'url'
import { Op } from 'sequelize'
import {
  sequelize,
  Group,
  User,
  Bus,
  Stop,
  RouteStop,
  Schedule,
  Ticket,
  Expense,
} from '../models/index.js'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
dotenv.config({ path: path.resolve(__dirname, '../.env') })

// ── args ───────────────────────────────────────────────────
const args = process.argv.slice(2)
const argVal = (name, def) => {
  const i = args.indexOf(`--${name}`)
  return i >= 0 && args[i + 1] ? args[i + 1] : def
}
const GROUP_NAME = argVal('group', null)
const DAYS = Math.max(1, Math.min(30, parseInt(argVal('days', '3'), 10) || 3))
const DRY_RUN = args.includes('--dry-run')
const TICKETS_PER_DAY = 12

if (!GROUP_NAME) {
  console.error('Usage: node seeders/mobileTestData.js --group "<group name>" [--days 3] [--dry-run]')
  process.exit(1)
}

// Deterministic pseudo-random so re-runs produce identical rows
function rng(seed) {
  let h = 2166136261
  for (let i = 0; i < seed.length; i++) {
    h ^= seed.charCodeAt(i)
    h = Math.imul(h, 16777619)
  }
  return () => {
    h ^= h << 13
    h ^= h >>> 17
    h ^= h << 5
    return ((h >>> 0) % 100000) / 100000
  }
}

const ymd = (d) => d.toISOString().slice(0, 10)
const slug = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')

const stats = { owner: 'unchanged', tickets: 0, ticketsSkipped: 0, expenses: 0, expensesSkipped: 0, busesSkipped: [] }

async function ensureOwner(group) {
  if (group.ownerId) {
    const owner = await User.findByPk(group.ownerId, { attributes: ['id', 'full_name', 'email'] })
    console.log(`Owner: already set → ${owner?.full_name || group.ownerId} (left unchanged)`)
    return
  }
  const email = `owner@${slug(group.name)}.test`
  console.log(`Owner: group has none → ${DRY_RUN ? 'would create/link' : 'linking'} ${email}`)
  if (DRY_RUN) return
  const [owner, created] = await User.findOrCreate({
    where: { email },
    defaults: {
      full_name: `${group.name} Owner`,
      email,
      role: 'partner',
      status: 'active',
      password: 'Owner@1234',
      group_id: group.id,
    },
  })
  // Fill the empty owner_id only (guarded so an existing owner can never be overwritten)
  await Group.update({ ownerId: owner.id }, { where: { id: group.id, ownerId: null } })
  stats.owner = created ? 'created + linked' : 'linked existing user'
}

async function seedBus(bus, conductors, managers) {
  const label = `${bus.regNumber}${bus.displayName ? ` (${bus.displayName})` : ''}`
  const trip = bus.schedules?.[0]
  if (!trip) {
    stats.busesSkipped.push(`${label}: no trip assigned`)
    return
  }
  if (!bus.routeId) {
    stats.busesSkipped.push(`${label}: no route assigned`)
    return
  }
  const routeStops = await RouteStop.findAll({
    where: { routeId: bus.routeId },
    include: [{ model: Stop, as: 'stop', attributes: ['id', 'name'] }],
    order: [['sequenceOrder', 'ASC']],
  })
  const stops = routeStops.map((rs) => rs.stop).filter(Boolean)
  if (stops.length < 2) {
    stats.busesSkipped.push(`${label}: route has fewer than 2 stops`)
    return
  }

  const [sh, sm] = String(trip.startTime || '08:00:00').split(':').map(Number)
  const busCode = bus.busId || bus.id.slice(0, 6)
  console.log(`\n${label} — trip "${trip.name}", ${stops.length} stops`)

  for (let d = DAYS - 1; d >= 0; d--) {
    const day = new Date()
    day.setUTCDate(day.getUTCDate() - d)
    const dayStr = ymd(day)
    const rand = rng(`${bus.id}:${dayStr}`)
    let dayTickets = 0
    let dayTotal = 0

    for (let n = 1; n <= TICKETS_PER_DAY; n++) {
      const ticketCode = `SEED-${busCode}-${dayStr.replace(/-/g, '')}-${String(n).padStart(2, '0')}`
      const fromIdx = Math.floor(rand() * (stops.length - 1))
      const toIdx = fromIdx + 1 + Math.floor(rand() * (stops.length - 1 - fromIdx))
      const passengerType = rand() < 0.75 ? 'full' : 'half'
      const passengerCount = 1 + (rand() < 0.2 ? 1 : 0)
      const unit = 10 + (toIdx - fromIdx) * 8
      const fareAmount = (passengerType === 'half' ? Math.ceil(unit / 2) : unit) * passengerCount
      const paymentMethod = rand() < 0.5 ? 'upi' : 'cash'
      // spread tickets across the trip (IST start time → UTC)
      const issuedAt = new Date(`${dayStr}T00:00:00.000Z`)
      issuedAt.setUTCMinutes((sh || 8) * 60 + (sm || 0) - 330 + n * 4)
      const conductor = conductors.length ? conductors[n % conductors.length] : null

      const row = {
        ticketCode,
        tripId: trip.id,
        busId: bus.id,
        fromStopId: stops[fromIdx].id,
        toStopId: stops[toIdx].id,
        fareAmount,
        passengerCount,
        passengerType,
        paymentMethod,
        paymentStatus: 'paid',
        upiTxnRef: paymentMethod === 'upi' ? `SEEDUPI${busCode}${dayStr.replace(/-/g, '')}${n}` : null,
        issuedBy: conductor?.id || null,
        issuedAt,
      }

      if (DRY_RUN) {
        const exists = await Ticket.findOne({ where: { ticketCode }, attributes: ['id'] })
        exists ? stats.ticketsSkipped++ : stats.tickets++
      } else {
        const [, created] = await Ticket.findOrCreate({ where: { ticketCode }, defaults: row })
        created ? stats.tickets++ : stats.ticketsSkipped++
      }
      dayTickets++
      dayTotal += fareAmount
    }

    // Expenses: fuel + driver batta per day
    const recorder = conductors[0] || managers[0] || null
    const dayExpenses = [
      { category: 'fuel', amount: 1800 + Math.round(rand() * 6) * 100, notes: `[seed] Diesel refill` },
      { category: 'batta', amount: 500, notes: `[seed] Driver & conductor batta` },
    ]
    for (const ex of dayExpenses) {
      const start = new Date(`${dayStr}T00:00:00.000Z`)
      const end = new Date(`${dayStr}T23:59:59.999Z`)
      const exists = await Expense.findOne({
        where: { busId: bus.id, notes: ex.notes, recordedAt: { [Op.between]: [start, end] } },
        attributes: ['id'],
      })
      if (exists) {
        stats.expensesSkipped++
        continue
      }
      stats.expenses++
      if (!DRY_RUN) {
        const recordedAt = new Date(`${dayStr}T06:30:00.000Z`)
        await Expense.create({
          busId: bus.id,
          tripId: trip.id,
          category: ex.category,
          amount: ex.amount,
          notes: ex.notes,
          recordedBy: recorder?.id || null,
          recordedAt,
        })
      }
    }
    console.log(`  ${dayStr}: ${dayTickets} tickets (₹${dayTotal}), 2 expenses`)
  }
}

async function main() {
  await sequelize.authenticate()
  console.log(`Connected. ${DRY_RUN ? 'DRY RUN — nothing will be written.' : 'Insert-only mode.'}`)

  const group = await Group.findOne({ where: { name: GROUP_NAME } })
  if (!group) throw new Error(`Group "${GROUP_NAME}" not found.`)
  console.log(`Group: ${group.name} (${group.id})`)

  await ensureOwner(group)

  const people = await User.findAll({
    where: { group_id: group.id, role: { [Op.in]: ['manager', 'conductor'] } },
    attributes: ['id', 'full_name', 'role'],
    order: [['full_name', 'ASC']],
  })
  const conductors = people.filter((p) => p.role === 'conductor')
  const managers = people.filter((p) => p.role === 'manager')

  const buses = await Bus.findAll({
    where: { groupId: group.id },
    include: [{ model: Schedule, as: 'schedules', attributes: ['id', 'name', 'startTime'], through: { attributes: [] } }],
    order: [['regNumber', 'ASC']],
  })
  if (!buses.length) throw new Error(`Group "${group.name}" has no buses.`)

  for (const bus of buses) await seedBus(bus, conductors, managers)

  console.log('\n──────── Summary ────────')
  console.log(`Owner:     ${DRY_RUN && stats.owner === 'unchanged' && !group.ownerId ? 'would be created/linked' : stats.owner}`)
  console.log(`Tickets:   ${stats.tickets} ${DRY_RUN ? 'would be inserted' : 'inserted'}, ${stats.ticketsSkipped} already existed`)
  console.log(`Expenses:  ${stats.expenses} ${DRY_RUN ? 'would be inserted' : 'inserted'}, ${stats.expensesSkipped} already existed`)
  if (stats.busesSkipped.length) console.log(`Skipped buses:\n  - ${stats.busesSkipped.join('\n  - ')}`)
  console.log('Nothing was deleted or overwritten.')
}

main()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error('\nSeed failed:', err.message)
    if (err.parent?.message) console.error('Database said:', err.parent.message)
    process.exit(1)
  })
