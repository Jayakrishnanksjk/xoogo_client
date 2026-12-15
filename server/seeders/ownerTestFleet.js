/**
 * Test fleet for one owner — INSERT ONLY (nothing is updated or deleted).
 *
 * Adds to the owner's fleet (found by the owner's mobile number):
 *   - 4 buses (group "DMS")                        – skipped if the registration already exists
 *   - 1 route Ernakulam → Aluva and its reverse     – uses stops already in the Nool stop list
 *   - 2 trips per bus with stop times               – skipped if the bus already has trips
 *   - 4 people: partner, manager, conductor, driver – skipped if that number already has that role here
 *   - expenses for the last 3 days (fuel, salary, daily bata, other)
 *   - with --with-tickets: sample tickets for the last 3 days, so the dashboard has collections
 *
 *   node seeders/ownerTestFleet.js --phone 9567464013 --dry-run      # show what would be added, write nothing
 *   node seeders/ownerTestFleet.js --phone 9567464013                 # add it
 *   node seeders/ownerTestFleet.js --phone 9567464013 --with-tickets  # add it, with tickets
 *
 * Run AFTER scripts/migrateBusGroupSalary.sql. Everything runs in one transaction:
 * with --dry-run it is rolled back at the end, so the preview is exactly what a real run does.
 */
import dotenv from 'dotenv'
import path from 'path'
import crypto from 'crypto'
import { fileURLToPath } from 'url'
import { Op } from 'sequelize'
import {
  sequelize,
  Group,
  User,
  Bus,
  Stop,
  Route,
  Schedule,
  ScheduleRoute,
  BusSchedule,
  BusStaff,
  TripStopTime,
  Ticket,
  Expense,
} from '../models/index.js'
import { createRouteStops, formatStops, routeInclude } from '../routes/routes.js'
import { generateBusId } from '../routes/buses.js'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
dotenv.config({ path: path.resolve(__dirname, '../.env') })

const args = process.argv.slice(2)
const argVal = (name, def) => {
  const i = args.indexOf(`--${name}`)
  return i >= 0 && args[i + 1] ? args[i + 1] : def
}
const PHONE = String(argVal('phone', '') || '').replace(/\D/g, '').slice(-10)
const DRY_RUN = args.includes('--dry-run')
const WITH_TICKETS = args.includes('--with-tickets')
if (PHONE.length !== 10) {
  console.error('Usage: node seeders/ownerTestFleet.js --phone 9567464013 [--dry-run] [--with-tickets]')
  process.exit(1)
}
const variants = (p) => [p, `+91${p}`, `91${p}`, `0${p}`, `+91 ${p}`]

// Test data (edit here if you want other names / numbers)
const BUSES = [
  { regNumber: 'KL-07-DM-1001', displayName: 'DMS Express', busType: 'Limited stop' },
  { regNumber: 'KL-07-DM-1002', displayName: 'DMS', busType: 'Local' },
  { regNumber: 'KL-07-DM-1003', displayName: 'DMS City Rider', busType: 'City' },
  { regNumber: 'KL-07-DM-1004', displayName: 'DMS', busType: 'Local' },
]
const PEOPLE = [
  { fullName: 'Test Partner', phone: '9000000001', role: 'partner' },
  { fullName: 'Test Manager', phone: '9000000002', role: 'manager', buses: [0, 1] },
  { fullName: 'Test Conductor', phone: '9000000003', role: 'conductor', buses: [0, 1, 2, 3] },
  { fullName: 'Test Driver', phone: '9000000004', role: 'driver', buses: [0, 1, 2, 3] },
]
const STOP_NAMES = ['Ernakulam', 'Kaloor', 'Palarivattom', 'Edappally', 'Kalamassery', 'Aluva']
const TRIP_TIMES = [
  // forward trip, then return trip, per bus (start minutes from midnight)
  [6 * 60, 10 * 60 + 30],
  [7 * 60, 11 * 60 + 30],
  [8 * 60, 12 * 60 + 30],
  [9 * 60, 13 * 60 + 30],
]
const STOP_GAP = 15 // minutes between stops

const hhmm = (m) => `${String(Math.floor(m / 60) % 24).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`
const istDay = (offset) => new Date(Date.now() + 330 * 60000 - offset * 86400000).toISOString().slice(0, 10)
const at = (day, minutes) => new Date(`${day}T${hhmm(minutes)}:00+05:30`)
const log = (...a) => console.log(...a)

async function main() {
  await sequelize.authenticate()
  const t = await sequelize.transaction()
  const counts = { buses: 0, routes: 0, trips: 0, people: 0, links: 0, expenses: 0, tickets: 0 }
  try {
    // ── owner and fleet ──
    const owners = await User.findAll({ where: { phone: { [Op.in]: variants(PHONE) }, role: 'partner' }, transaction: t })
    if (!owners.length) throw new Error(`No owner (partner) account found for ${PHONE}.`)
    let group = null
    let owner = null
    for (const o of owners) {
      group = (await Group.findOne({ where: { ownerId: o.id }, transaction: t })) || (o.group_id ? await Group.findByPk(o.group_id, { transaction: t }) : null)
      if (group) {
        owner = o
        break
      }
    }
    if (!group) throw new Error(`Owner ${PHONE} has no fleet (bus group).`)
    log(`Owner: ${owner.full_name} (${PHONE}) · fleet "${group.name}" (${group.id})`)
    log(DRY_RUN ? 'DRY RUN – nothing will be saved.\n' : 'Adding test data…\n')

    // ── stops (existing ones only) ──
    const stops = []
    for (const name of STOP_NAMES) {
      const s = await Stop.findOne({ where: { name: { [Op.iLike]: name } }, transaction: t })
        || (await Stop.findOne({ where: { name: { [Op.iLike]: `${name}%` } }, order: [['name', 'ASC']], transaction: t }))
      if (s) stops.push(s)
      else log(`  Stop "${name}" not found in Nool stops – left out of the route`)
    }

    // ── routes (forward + return), owned by this fleet ──
    const routes = []
    if (stops.length >= 2) {
      for (const list of [stops, [...stops].reverse()]) {
        const name = `${list[0].name} – ${list[list.length - 1].name} (DMS test)`
        let route = await Route.findOne({ where: { name, groupId: group.id }, transaction: t })
        if (!route) {
          route = await Route.create(
            { name, code: `DMS-T-${crypto.randomBytes(3).toString('hex').toUpperCase()}`, status: 'active', groupId: group.id },
            { transaction: t }
          )
          await createRouteStops(route.id, list.map((s) => ({ id: s.id })), t)
          counts.routes++
          log(`  + route ${name} (${list.length} stops)`)
        } else log(`  = route ${name} already exists`)
        const full = await Route.findByPk(route.id, { include: routeInclude(), transaction: t })
        routes.push({ route, stops: formatStops(full.toJSON()).stops || [] })
      }
    } else log('  Not enough stops found – no routes or trips added')

    // ── buses ──
    const buses = []
    for (const [i, b] of BUSES.entries()) {
      let bus = await Bus.unscoped().findOne({ where: { regNumber: b.regNumber }, transaction: t })
      if (bus) {
        if (bus.groupId !== group.id) {
          log(`  ! ${b.regNumber} exists in another fleet – skipped`)
          continue
        }
        log(`  = bus ${b.regNumber} already exists`)
      } else {
        let busId = generateBusId(b.regNumber)
        if (await Bus.unscoped().count({ where: { busId }, transaction: t })) busId = crypto.randomBytes(3).toString('hex').toUpperCase()
        bus = await Bus.create(
          {
            regNumber: b.regNumber,
            displayName: b.displayName,
            busType: b.busType,
            simNumber: '-',
            contactName: owner.full_name,
            contactNumber: owner.phone || '-',
            groupId: group.id,
            routeId: routes[0]?.route.id || null,
            busId,
            status: 'offline',
            isActive: true,
          },
          { transaction: t }
        )
        counts.buses++
        log(`  + bus ${b.regNumber} · ${b.displayName} · ${b.busType}`)
      }
      buses.push({ bus, index: i })
    }

    // ── trips: forward + return per bus, with stop times ──
    const tripsByBus = new Map()
    for (const { bus, index } of buses) {
      const existing = await BusSchedule.count({ where: { busId: bus.id }, transaction: t })
      if (existing || routes.length < 2) {
        if (existing) log(`  = ${bus.regNumber} already has trips – none added`)
        const links = await BusSchedule.findAll({ where: { busId: bus.id }, transaction: t })
        tripsByBus.set(bus.id, links.map((l) => l.scheduleId))
        continue
      }
      const ids = []
      for (const [dir, { route, stops: rs }] of routes.entries()) {
        const start = TRIP_TIMES[index % TRIP_TIMES.length][dir]
        const end = start + STOP_GAP * (rs.length - 1)
        const trip = await Schedule.create(
          { name: `${rs[0].name} → ${rs[rs.length - 1].name}`, startTime: hhmm(start), endTime: hhmm(end), status: 'active', groupId: group.id },
          { transaction: t }
        )
        await ScheduleRoute.create({ scheduleId: trip.id, routeId: route.id, sequenceOrder: 1 }, { transaction: t })
        for (const [k, s] of rs.entries()) {
          await TripStopTime.create({ tripId: trip.id, stopId: s.id, sequenceOrder: k + 1, arrivalTime: hhmm(start + STOP_GAP * k) }, { transaction: t })
        }
        await BusSchedule.create({ busId: bus.id, scheduleId: trip.id }, { transaction: t })
        ids.push(trip.id)
        counts.trips++
        log(`  + trip ${trip.name} ${hhmm(start)}–${hhmm(end)} on ${bus.regNumber}`)
      }
      tripsByBus.set(bus.id, ids)
    }

    // ── people ──
    const staffByRole = {}
    for (const p of PEOPLE) {
      let user = await User.findOne({ where: { phone: { [Op.in]: variants(p.phone) }, role: p.role, group_id: group.id }, transaction: t })
      if (user) log(`  = ${p.role} ${p.fullName} (${p.phone}) already exists`)
      else {
        user = await User.create(
          {
            full_name: p.fullName,
            email: `${p.phone}.${p.role}.${crypto.randomBytes(3).toString('hex')}@mobile.noolweb.app`,
            phone: p.phone,
            password: crypto.randomBytes(18).toString('base64url'),
            role: p.role,
            status: 'active',
            group_id: group.id,
          },
          { transaction: t }
        )
        counts.people++
        log(`  + ${p.role} ${p.fullName} (${p.phone})`)
      }
      staffByRole[p.role] = user
      for (const bi of p.buses || []) {
        const b = buses.find((x) => x.index === bi)?.bus
        if (!b) continue
        const [, created] = await BusStaff.findOrCreate({
          where: { busId: b.id, userId: user.id },
          defaults: { busId: b.id, userId: user.id, role: p.role },
          transaction: t,
        })
        if (created) counts.links++
        // a bus without a manager gets this one (never replaces an existing manager)
        if (p.role === 'manager' && !b.managedBy) await b.update({ managedBy: user.id }, { transaction: t })
      }
    }

    // ── expenses: last 3 days ──
    const conductor = staffByRole.conductor
    for (let d = 0; d < 3; d++) {
      const day = istDay(d)
      for (const { bus, index } of buses) {
        const rows = [
          { category: 'fuel', amount: 1800 + index * 150 + d * 40, notes: null, by: conductor?.id || owner.id, time: 20 * 60 },
          { category: 'salary', amount: 1200, notes: 'Driver salary', by: owner.id, time: 21 * 60 },
          { category: 'salary', amount: 1000, notes: 'Conductor salary', by: owner.id, time: 21 * 60 + 5 },
          { category: 'batta', amount: 350, notes: 'Driver daily bata', by: owner.id, time: 21 * 60 + 10 },
          { category: 'batta', amount: 300, notes: 'Conductor daily bata', by: owner.id, time: 21 * 60 + 15 },
          { category: 'other', amount: index % 2 ? 150 : 200, notes: index % 2 ? 'Cleaning' : 'Parking', by: owner.id, time: 21 * 60 + 20 },
        ]
        for (const r of rows) {
          const when = at(day, r.time)
          const exists = await Expense.count({
            where: { busId: bus.id, category: r.category, notes: r.notes, recordedAt: when },
            transaction: t,
          })
          if (exists) continue
          await Expense.create(
            { busId: bus.id, tripId: null, category: r.category, amount: r.amount, notes: r.notes, recordedBy: r.by, recordedAt: when },
            { transaction: t }
          )
          counts.expenses++
        }
      }
    }
    log(`  + expenses for ${istDay(2)} … ${istDay(0)} (fuel, salary, daily bata, other)`)

    // ── tickets (optional) ──
    if (WITH_TICKETS) {
      const TYPES = ['full', 'full', 'full', 'full', 'full', 'half', 'student', 'full', 'other', 'senior']
      for (let d = 0; d < 3; d++) {
        const day = istDay(d)
        for (const { bus } of buses) {
          for (const tripId of tripsByBus.get(bus.id) || []) {
            const trip = await Schedule.findByPk(tripId, { transaction: t })
            const st = await TripStopTime.findAll({ where: { tripId }, order: [['sequenceOrder', 'ASC']], transaction: t })
            if (st.length < 2 || !trip) continue
            const startMin = Number(String(trip.startTime).slice(0, 2)) * 60 + Number(String(trip.startTime).slice(3, 5))
            for (let n = 0; n < 24; n++) {
              const code = `TEST-${bus.busId}-${day.replace(/-/g, '')}-${tripId.slice(0, 4)}-${String(n).padStart(2, '0')}`
              if (await Ticket.count({ where: { ticketCode: code }, transaction: t })) continue
              const from = n % (st.length - 1)
              const to = Math.min(st.length - 1, from + 1 + (n % 3))
              const type = TYPES[n % TYPES.length]
              const unit = 10 + (to - from) * 8
              const pax = type === 'full' && n % 4 === 0 ? 2 : 1
              const fare = type === 'other' ? 40 : type === 'half' ? Math.ceil(unit / 2) : type === 'student' || type === 'senior' ? Math.ceil(unit / 3) : unit * pax
              await Ticket.create(
                {
                  ticketCode: code,
                  tripId,
                  busId: bus.id,
                  fromStopId: st[from].stopId,
                  toStopId: st[to].stopId,
                  fareAmount: fare,
                  passengerCount: pax,
                  passengerType: type,
                  paymentMethod: n % 3 === 0 ? 'cash' : 'upi',
                  paymentStatus: 'paid',
                  issuedBy: conductor?.id || null,
                  issuedAt: at(day, startMin + from * STOP_GAP + (n % 5)),
                },
                { transaction: t }
              )
              counts.tickets++
            }
          }
        }
      }
      log(`  + sample tickets for ${istDay(2)} … ${istDay(0)}`)
    }

    log(`\nSummary: ${JSON.stringify(counts)}`)
    if (DRY_RUN) {
      await t.rollback()
      log('DRY RUN – rolled back, nothing saved. Run again without --dry-run to add it.')
    } else {
      await t.commit()
      log('Saved.')
    }
  } catch (err) {
    await t.rollback().catch(() => {})
    console.error('Stopped – nothing saved:', err.message)
    process.exitCode = 1
  } finally {
    await sequelize.close()
  }
}

main()
