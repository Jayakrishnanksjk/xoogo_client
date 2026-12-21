/**
 * Demo bus group for one owner — INSERT ONLY (nothing is updated or deleted).
 *
 * Adds to the owner's fleet (found by the owner's mobile number), timed around the moment you run it:
 *   - bus group "Demo Travels" with 5 buses (KL-07-DX-2001 … 2005)
 *   - routes Ernakulam → Aluva and back (stops already in the Nool stop list)
 *   - 5 trips per bus today: 2 completed, 3 pending
 *       · buses 1–3: trip 3 is LIVE now (tickets in the last ~35 min)
 *       · buses 4–5: nothing live, next trip starts in ~30 min
 *   - tickets for the completed and live trips: all types (full/half/student/senior/parcel),
 *     cash and UPI, some printed together (2 Full + 1 Half on one print), late and early starts
 *   - the same 5-trip day for the last 6 days too, so date ranges and weekly charts have data
 *   - expenses: fuel, salary (driver/conductor), daily bata, toll, maintenance, other
 *   - staff: Demo Manager 9000000010, Demo Conductor 9000000011, Demo Driver 9000000012
 *     (log in with OTP 1234 to try the conductor side and the Summary page)
 *
 *   node seeders/demoGroupFleet.js --phone 9567464013 --dry-run   # show what would be added, write nothing
 *   node seeders/demoGroupFleet.js --phone 9567464013             # add it
 *   node seeders/demoGroupFleet.js --phone 9567464013 --live-only # later: fresh live tickets only
 *
 * "Live" means a ticket in the last 45 minutes, so live trips stop showing as live ~45 min after a run.
 * Run again with --live-only to make buses 1–3 live again (adds a few new tickets, changes nothing else).
 *
 * Run between 05:00 and 19:00 India time. Run AFTER scripts/migrateTicketPrintRef.sql.
 * Everything runs in one transaction: with --dry-run it is rolled back at the end.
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
const LIVE_ONLY = args.includes('--live-only')
if (PHONE.length !== 10) {
  console.error('Usage: node seeders/demoGroupFleet.js --phone 9567464013 [--dry-run] [--live-only]')
  process.exit(1)
}
const variants = (p) => [p, `+91${p}`, `91${p}`, `0${p}`, `+91 ${p}`]

// ── Demo data (edit here for other names / numbers) ──
const GROUP_NAME = 'Demo Travels'
const BUSES = [
  { regNumber: 'KL-07-DX-2001', displayName: 'Demo Express', busType: 'Limited stop', live: true },
  { regNumber: 'KL-07-DX-2002', displayName: 'Demo Rider', busType: 'Local', live: true },
  { regNumber: 'KL-07-DX-2003', displayName: 'Demo City', busType: 'City', live: true },
  { regNumber: 'KL-07-DX-2004', displayName: 'Demo Star', busType: 'Local', live: false },
  { regNumber: 'KL-07-DX-2005', displayName: 'Demo Fast', busType: 'Fast passenger', live: false },
]
const PEOPLE = [
  { fullName: 'Demo Manager', phone: '9000000010', role: 'manager', buses: [0, 1, 2, 3, 4] },
  { fullName: 'Demo Conductor', phone: '9000000011', role: 'conductor', buses: [0, 1, 2, 3, 4] },
  { fullName: 'Demo Driver', phone: '9000000012', role: 'driver', buses: [0, 1, 2, 3, 4] },
]
const STOP_NAMES = ['Ernakulam', 'Kaloor', 'Palarivattom', 'Edappally', 'Kalamassery', 'Aluva']
const STOP_GAP = 15 // minutes between stops
const TRIPS_PER_BUS = 5
const PAST_DAYS = 6 // also fill the last 6 days with full days

const pad = (n) => String(n).padStart(2, '0')
const hhmm = (m) => `${pad(Math.floor((((m % 1440) + 1440) % 1440) / 60))}:${pad((((m % 1440) + 1440) % 1440) % 60)}`
const istDay = (offset = 0) => new Date(Date.now() + 330 * 60000 - offset * 86400000).toISOString().slice(0, 10)
const at = (day, minutes) => new Date(`${day}T${hhmm(minutes)}:00+05:30`)
const nowMinIST = () => {
  const d = new Date(Date.now() + 330 * 60000)
  return d.getUTCHours() * 60 + d.getUTCMinutes()
}
const log = (...a) => console.log(...a)
const rnd = (seed) => {
  // small deterministic random, so re-runs make the same plan
  let x = seed >>> 0 || 1
  return () => ((x = (x * 1664525 + 1013904223) >>> 0) / 4294967296)
}

/**
 * Start times (minutes from midnight, IST) of the 5 trips of one bus, planned around `now`.
 * live bus:   trips 1–2 done, trip 3 started ~35 min ago, trips 4–5 later
 * idle bus:   trips 1–2 done (last ticket > 45 min ago), trips 3–5 later
 */
function plan(index, live, now, tripLen) {
  const cycle = tripLen + 15
  if (live) {
    const t3 = now - 35 - index * 4
    return [t3 - 2 * cycle, t3 - cycle, t3, t3 + cycle, t3 + 2 * cycle]
  }
  const t3 = now + 30 + (index - 3) * 15
  const t2 = now - 60 - tripLen - (index - 3) * 10 // ended ~60 min ago
  return [t2 - cycle, t2, t3, t3 + cycle, t3 + 2 * cycle]
}

const TYPE_FARE = (type, unit) =>
  type === 'other' ? 40 : type === 'half' ? Math.ceil(unit / 2) : type === 'student' || type === 'senior' ? Math.ceil(unit / 3) : unit

/** Tickets for one trip run on `day`, from `fromMin` up to `untilMin` (IST minutes). */
async function addTickets({ t, bus, trip, st, day, startMin, untilMin, delay, conductorId, seed, counts, tag }) {
  const r = rnd(seed)
  const lastStop = st.length - 1
  let n = 0
  for (let k = 0; k < lastStop; k++) {
    const stopMin = startMin + delay + k * STOP_GAP
    if (stopMin > untilMin) break
    const prints = 3 + Math.floor(r() * 5) // printed tickets at this stop
    for (let p = 0; p < prints; p++) {
      const minute = stopMin + Math.floor(r() * 4)
      if (minute > untilMin) break
      const to = Math.min(lastStop, k + 1 + Math.floor(r() * (lastStop - k)))
      const unit = 10 + (to - k) * 8
      const method = r() < 0.62 ? 'upi' : 'cash'
      const roll = r()
      // one print can hold several rows (e.g. 2 Full + 1 Half)
      const rows =
        roll < 0.55 ? [['full', 1]]
          : roll < 0.7 ? [['full', 2]]
          : roll < 0.8 ? [['full', 2], ['half', 1]]
          : roll < 0.88 ? [['student', 1]]
          : roll < 0.94 ? [['senior', 1]]
          : [['other', 1]] // parcel
      const printRef = `DEMO-${bus.busId}-${day.replace(/-/g, '')}-${trip.id.slice(0, 4)}-${tag}${pad(n)}`
      for (const [ri, [type, pax]] of rows.entries()) {
        const code = `${printRef}-${ri}`
        if (await Ticket.count({ where: { ticketCode: code }, transaction: t })) continue
        await Ticket.create(
          {
            ticketCode: code,
            printRef,
            tripId: trip.id,
            busId: bus.id,
            fromStopId: st[k].stopId,
            toStopId: st[to].stopId,
            fareAmount: TYPE_FARE(type, unit) * pax,
            passengerCount: pax,
            passengerType: type,
            paymentMethod: method,
            paymentStatus: 'paid',
            issuedBy: conductorId,
            issuedAt: at(day, minute),
          },
          { transaction: t }
        )
        counts.tickets++
      }
      n++
    }
  }
}

async function main() {
  await sequelize.authenticate()
  const now = nowMinIST()
  if (now < 5 * 60 || now > 19 * 60) {
    console.error(`It is ${hhmm(now)} in India. Run this between 05:00 and 19:00 so today's trips fit in the day.`)
    process.exit(1)
  }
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
    log(`Owner: ${owner.full_name} (${PHONE}) · fleet "${group.name}" · now ${hhmm(now)} IST`)
    log(DRY_RUN ? 'DRY RUN – nothing will be saved.\n' : LIVE_ONLY ? 'Adding fresh live tickets…\n' : 'Adding demo data…\n')

    // ── stops (existing ones only) ──
    const stops = []
    for (const name of STOP_NAMES) {
      const s = (await Stop.findOne({ where: { name: { [Op.iLike]: name } }, transaction: t }))
        || (await Stop.findOne({ where: { name: { [Op.iLike]: `${name}%` } }, order: [['name', 'ASC']], transaction: t }))
      if (s) stops.push(s)
      else log(`  Stop "${name}" not found in Nool stops – left out of the route`)
    }
    if (stops.length < 2) throw new Error('Not enough of the Ernakulam–Aluva stops exist in Nool to build a route.')
    const tripLen = STOP_GAP * (stops.length - 1)

    // ── routes (forward + return) ──
    const routes = []
    for (const list of [stops, [...stops].reverse()]) {
      const name = `${list[0].name} – ${list[list.length - 1].name} (Demo)`
      let route = await Route.findOne({ where: { name, groupId: group.id }, transaction: t })
      if (!route) {
        if (LIVE_ONLY) throw new Error('Demo data not found – run once without --live-only first.')
        route = await Route.create(
          { name, code: `DEMO-${crypto.randomBytes(3).toString('hex').toUpperCase()}`, status: 'active', groupId: group.id },
          { transaction: t }
        )
        await createRouteStops(route.id, list.map((s) => ({ id: s.id })), t)
        counts.routes++
        log(`  + route ${name} (${list.length} stops)`)
      } else log(`  = route ${name} already exists`)
      const full = await Route.findByPk(route.id, { include: routeInclude(), transaction: t })
      routes.push({ route, stops: formatStops(full.toJSON()).stops || [] })
    }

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
        if (LIVE_ONLY) continue
        let busId = generateBusId(b.regNumber)
        if (await Bus.unscoped().count({ where: { busId }, transaction: t })) busId = crypto.randomBytes(3).toString('hex').toUpperCase()
        bus = await Bus.create(
          {
            regNumber: b.regNumber,
            displayName: b.displayName,
            busType: b.busType,
            busGroup: GROUP_NAME,
            simNumber: '-',
            contactName: owner.full_name,
            contactNumber: owner.phone || '-',
            groupId: group.id,
            routeId: routes[0].route.id,
            busId,
            status: 'offline',
            isActive: true,
          },
          { transaction: t }
        )
        counts.buses++
        log(`  + bus ${b.regNumber} · ${b.displayName} · group "${GROUP_NAME}"`)
      }
      buses.push({ bus, index: i, live: b.live })
    }

    // ── trips: 5 per bus, alternating direction, timed around now ──
    const tripsByBus = new Map()
    for (const { bus, index, live } of buses) {
      const links = await BusSchedule.findAll({ where: { busId: bus.id }, transaction: t })
      if (links.length) {
        const list = await Schedule.findAll({ where: { id: links.map((l) => l.scheduleId) }, transaction: t })
        list.sort((a, b) => String(a.startTime).localeCompare(String(b.startTime)))
        tripsByBus.set(bus.id, list)
        log(`  = ${bus.regNumber} already has ${list.length} trips`)
        continue
      }
      if (LIVE_ONLY) continue
      const starts = plan(index, live, now, tripLen)
      const list = []
      for (const [k, start] of starts.entries()) {
        const { route, stops: rs } = routes[k % 2]
        const end = start + tripLen
        const trip = await Schedule.create(
          { name: `${rs[0].name} → ${rs[rs.length - 1].name}`, startTime: hhmm(start), endTime: hhmm(end), status: 'active', groupId: group.id },
          { transaction: t }
        )
        await ScheduleRoute.create({ scheduleId: trip.id, routeId: route.id, sequenceOrder: 1 }, { transaction: t })
        for (const [s, stop] of rs.entries()) {
          await TripStopTime.create({ tripId: trip.id, stopId: stop.id, sequenceOrder: s + 1, arrivalTime: hhmm(start + STOP_GAP * s) }, { transaction: t })
        }
        await BusSchedule.create({ busId: bus.id, scheduleId: trip.id }, { transaction: t })
        list.push(trip)
        counts.trips++
        const state = k < 2 ? 'completed' : k === 2 && live ? 'LIVE' : 'pending'
        log(`  + ${bus.regNumber} trip ${k + 1} ${trip.name} ${hhmm(start)}–${hhmm(end)} (${state})`)
      }
      tripsByBus.set(bus.id, list)
    }

    // ── people ──
    const staffByRole = {}
    for (const p of PEOPLE) {
      let user = await User.findOne({ where: { phone: { [Op.in]: variants(p.phone) }, role: p.role, group_id: group.id }, transaction: t })
      if (user) log(`  = ${p.role} ${p.fullName} (${p.phone}) already exists`)
      else if (!LIVE_ONLY) {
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
      if (!user) continue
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
        if (p.role === 'manager' && !b.managedBy) await b.update({ managedBy: user.id }, { transaction: t })
      }
    }
    const conductorId = staffByRole.conductor?.id || null
    const minOf = (hm) => Number(String(hm).slice(0, 2)) * 60 + Number(String(hm).slice(3, 5))
    const stopTimes = async (tripId) => TripStopTime.findAll({ where: { tripId }, order: [['sequenceOrder', 'ASC']], transaction: t })

    // ── tickets ──
    const today = istDay(0)
    if (LIVE_ONLY) {
      // fresh tickets on the running trip (trip 3) of buses 1–3, from 30 min ago until now
      const tag = `L${hhmm(now).replace(':', '')}`
      for (const { bus, index, live } of buses) {
        const trip = (tripsByBus.get(bus.id) || [])[2]
        if (!live || !trip) continue
        const st = await stopTimes(trip.id)
        if (st.length < 2) continue
        await addTickets({ t, bus, trip, st, day: today, startMin: now - 30, untilMin: now - 1, delay: 0, conductorId, seed: now * 7 + index, counts, tag })
        log(`  + live tickets on ${bus.regNumber} · ${trip.name}`)
      }
    } else {
      for (let d = PAST_DAYS; d >= 0; d--) {
        const day = istDay(d)
        for (const { bus, index, live } of buses) {
          const trips = tripsByBus.get(bus.id) || []
          for (const [k, trip] of trips.entries()) {
            // today: only completed trips + the live one; past days: every trip ran
            if (d === 0 && (k > 2 || (k === 2 && !live))) continue
            const st = await stopTimes(trip.id)
            if (st.length < 2) continue
            const startMin = minOf(trip.startTime)
            const delay = [3, -2, 8, 0, 12, 5, -1][(index + k + d) % 7] // late / early starts
            const untilMin = d === 0 ? now - 2 : 24 * 60 - 1
            if (startMin + delay > untilMin || startMin < 0) continue
            await addTickets({ t, bus, trip, st, day, startMin, untilMin, delay, conductorId, seed: (d + 1) * 1000 + index * 50 + k, counts, tag: 'T' })
          }
        }
      }
      log(`  + tickets for ${istDay(PAST_DAYS)} … ${today} (today: 2 completed trips per bus, live trip on buses 1–3)`)

      // ── expenses ──
      const ownerId = owner.id
      for (let d = PAST_DAYS; d >= 0; d--) {
        const day = istDay(d)
        for (const { bus, index } of buses) {
          const rows = [
            { category: 'fuel', amount: 1900 + index * 120 + d * 30, notes: 'Diesel', by: conductorId || ownerId, time: 9 * 60 + 10 },
            { category: 'toll', amount: 85, notes: 'Toll', by: conductorId || ownerId, time: 11 * 60 },
            { category: 'salary', amount: 1200, notes: 'Driver salary', by: ownerId, time: 20 * 60 },
            { category: 'salary', amount: 1000, notes: 'Conductor salary', by: ownerId, time: 20 * 60 + 5 },
            { category: 'batta', amount: 350, notes: 'Driver daily bata', by: ownerId, time: 20 * 60 + 10 },
            { category: 'batta', amount: 300, notes: 'Conductor daily bata', by: ownerId, time: 20 * 60 + 15 },
          ]
          if ((index + d) % 3 === 0) rows.push({ category: 'maintenance', amount: 650 + index * 50, notes: 'Brake check', by: ownerId, time: 14 * 60 })
          if ((index + d) % 2 === 0) rows.push({ category: 'other', amount: 150, notes: 'Cleaning', by: ownerId, time: 13 * 60 })
          for (const r of rows) {
            if (d === 0 && r.time > now) continue // nothing in the future today
            const when = at(day, r.time)
            const exists = await Expense.count({ where: { busId: bus.id, category: r.category, notes: r.notes, recordedAt: when }, transaction: t })
            if (exists) continue
            await Expense.create(
              { busId: bus.id, tripId: null, category: r.category, amount: r.amount, notes: r.notes, recordedBy: r.by, recordedAt: when },
              { transaction: t }
            )
            counts.expenses++
          }
        }
      }
      log(`  + expenses for ${istDay(PAST_DAYS)} … ${today}`)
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
