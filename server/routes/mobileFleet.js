import express from 'express'
import crypto from 'crypto'
import { Op } from 'sequelize'
import {
  sequelize,
  User,
  Group,
  Bus,
  Route,
  Stop,
  Schedule,
  ScheduleRoute,
  BusSchedule,
  BusStaff,
  Ticket,
  Expense,
  TripStopTime,
  RouteStop,
} from '../models/index.js'
import { authenticate, requireRole } from '../middleware/auth.js'
import { generateBusId } from './buses.js'
import { createRouteStops, formatStops, routeInclude } from './routes.js'
import { similarStops, confidentMatch } from '../lib/stopNames.js'
import { encryptAccount, cleanAccountNumber, validAccountNumber, cleanIfsc, validIfsc } from '../lib/bankCrypto.js'
import { approvalOf, mustQueue, queueChange, changesFor } from '../lib/fleetApproval.js'
import { isStaging, inPublic } from '../lib/dbContext.js'

/**
 * Owner fleet setup from the mobile app — /api/mobile/fleet
 * Everything is scoped to the signed-in owner's fleet (group).
 *
 *   GET    /                       fleet overview (group, buses, routes, trips, staff)
 *   PATCH  /group                  { name }
 *   POST   /buses                  { regNumber, displayName?, busType?, simNumber?, routeId? }
 *   PATCH  /buses/:id              { displayName?, busType?, simNumber?, routeId? }
 *   POST   /routes                 { name, stops: [{ id } | { name, latitude, longitude }] }
 *   POST   /trips                  { name, startTime?, endTime?, routeId, busIds? }
 *   POST   /staff                  { fullName, phone, role, busIds? }
 *   POST   /buses/:id/staff        { userId }
 *   DELETE /buses/:id/staff/:userId   (removes the assignment link only, never the person)
 *   POST   /people                { fullName, phone, roles[], busIds?, status? }
 *   PATCH  /people/:phone         same fields; a role switched off makes that account inactive (never deleted)
 */
const router = express.Router()
router.use(authenticate, requireRole('partner', 'manager'))

const STAFF_ROLES = ['manager', 'driver', 'conductor']
const PERSON = ['id', 'full_name', 'phone', 'role', 'status']
const normalizePhone = (p) => String(p || '').replace(/\D/g, '').slice(-10)
const ownerOnly = (req, res) => {
  if (req.user.role !== 'partner') {
    res.status(403).json({ message: 'Only the fleet owner can change fleet setup.' })
    return true
  }
  return false
}

// The fleet this user works on: the group they own (or belong to, for managers)
async function fleetFor(req) {
  const wanted = req.query.groupId || req.body?.groupId
  if (req.user.role === 'partner') {
    const where = wanted
      ? { id: wanted, ownerId: req.user.id }
      : { [Op.or]: [{ id: req.user.group_id || null, ownerId: req.user.id }, { ownerId: req.user.id }] }
    const g = await Group.findOne({ where, order: [['created_at', 'ASC']] })
    if (g) return g
    // owner whose group was created before owner_id existed
    if (!wanted && req.user.group_id) return Group.findByPk(req.user.group_id)
    return null
  }
  return req.user.group_id ? Group.findByPk(req.user.group_id) : null
}

// gateKind: once the owner's account is approved, this change waits for superadmin approval (lib/fleetApproval.js)
const withFleet = (handler, gateKind = null) => async (req, res) => {
  try {
    const group = await fleetFor(req)
    if (!group) return res.status(404).json({ message: 'No fleet found for this account.' })
    req.fleet = group
    req.approval = await approvalOf(group)
    if (req.approval.status === 'expired') {
      return res.status(403).json({
        code: 'account_expired',
        message: 'Your Nool account wasn’t approved within 15 days. Contact Nool support to continue.',
      })
    }
    if (gateKind && (await mustQueue(req))) return await queueChange(gateKind, req, res)
    return await handler(req, res)
  } catch (err) {
    console.error(`Mobile fleet ${req.method} ${req.path} error:`, err)
    const msg = err?.name === 'SequelizeUniqueConstraintError' ? 'That already exists.' : 'Something went wrong. Please try again.'
    return res.status(err?.name === 'SequelizeUniqueConstraintError' ? 409 : 500).json({ message: msg })
  }
}

// Bus group label: stored only when it differs from the fleet name
const cleanGroup = (v, fleetName) => {
  const s = String(v || '').trim().slice(0, 120)
  return !s || s === fleetName ? null : s
}

async function fleetBus(req, id) {
  return Bus.findOne({ where: { id, groupId: req.fleet.id } })
}

// Routes usable by this fleet: its own + shared routes already used by its buses
async function fleetRouteIds(groupId) {
  const own = await Route.findAll({ where: { groupId }, attributes: ['id'], raw: true })
  const fleetBuses = await Bus.findAll({ where: { groupId }, attributes: ['id', 'routeId'], raw: true })
  const used = fleetBuses.filter((b) => b.routeId).map((b) => b.routeId)
  // Routes of trips assigned to this fleet's buses (e.g. by superadmin on the website)
  let tripRoutes = []
  if (fleetBuses.length) {
    const links = await BusSchedule.findAll({ where: { busId: { [Op.in]: fleetBuses.map((b) => b.id) } }, attributes: ['scheduleId'], raw: true })
    const tripIds = [...new Set(links.map((l) => l.scheduleId))]
    if (tripIds.length) {
      tripRoutes = (await ScheduleRoute.findAll({ where: { scheduleId: { [Op.in]: tripIds } }, attributes: ['routeId'], raw: true })).map((r) => r.routeId)
    }
  }
  return [...new Set([...own.map((r) => r.id), ...used, ...tripRoutes])]
}

// ── overview ────────────────────────────────────────────────
router.get('/', withFleet(async (req, res) => {
  const g = req.fleet
  const buses = await Bus.findAll({
    where: { groupId: g.id },
    include: [
      { model: Route, as: 'route', attributes: ['id', 'name', 'code'] },
      { model: Schedule, as: 'schedules', attributes: ['id', 'name', 'startTime', 'endTime', 'status'], through: { attributes: [] } },
      { model: BusStaff, as: 'staffAssignments', include: [{ model: User, as: 'user', attributes: PERSON }] },
    ],
    order: [['regNumber', 'ASC']],
  })

  const routeIds = await fleetRouteIds(g.id)
  const routes = routeIds.length
    ? await Route.findAll({ where: { id: { [Op.in]: routeIds } }, include: routeInclude(), order: [['name', 'ASC']] })
    : []

  const busTripIds = buses.flatMap((b) => b.schedules.map((s) => s.id))
  const trips = await Schedule.findAll({
    where: { [Op.or]: [{ groupId: g.id }, ...(busTripIds.length ? [{ id: { [Op.in]: busTripIds } }] : [])] },
    include: [
      { model: ScheduleRoute, as: 'scheduleRoutes', include: [{ model: Route, as: 'route', attributes: ['id', 'name'] }] },
      { model: Bus, as: 'buses', attributes: ['id', 'regNumber'], through: { attributes: [] } },
      { model: TripStopTime, as: 'stopTimes', include: [{ model: Stop, as: 'stop', attributes: ['id', 'name'] }] },
    ],
    order: [['startTime', 'ASC']],
  })

  const staff = await User.findAll({
    where: { group_id: g.id, role: { [Op.in]: STAFF_ROLES } },
    attributes: PERSON,
    include: [{ model: BusStaff, as: 'busAssignments', attributes: ['id', 'busId'] }],
    order: [['role', 'ASC'], ['full_name', 'ASC']],
  })

  // Timeline for each trip: saved stop times, else the route's stops without times
  const routeStopsById = Object.fromEntries(
    routes.map((r) => [r.id, (formatStops(r.toJSON()).stops || []).map((st) => ({ stopId: st.id, name: st.name, time: null }))])
  )
  const timelineFor = (t) => {
    const routeStops = routeStopsById[t.scheduleRoutes?.[0]?.route?.id] || []
    let saved = (t.stopTimes || []).slice().sort((a, b) => a.sequenceOrder - b.sequenceOrder)
    // If the trip's route was changed to a shorter one, older rows past its end are ignored
    if (routeStops.length) saved = saved.filter((x) => x.sequenceOrder <= routeStops.length)
    if (saved.length) return saved.map((x) => ({ stopId: x.stopId, name: x.stop?.name || '—', time: x.arrivalTime }))
    return routeStops
  }

  res.json({
    group: { id: g.id, name: g.name, code: g.code },
    buses: buses.map((b) => ({
      id: b.id,
      busId: b.busId,
      regNumber: b.regNumber,
      displayName: b.displayName,
      busType: b.busType,
      simNumber: b.simNumber,
      status: b.status,
      route: b.route,
      managedBy: b.managedBy,
      isActive: b.isActive !== false,
      busGroup: b.busGroup || g.name,
      trips: b.schedules,
      staff: b.staffAssignments.filter((a) => a.user).map((a) => ({ ...a.user.toJSON(), assignedRole: a.role })),
    })),
    routes: routes.map((r) => {
      const plain = formatStops(r.toJSON())
      return { id: plain.id, name: plain.name, code: plain.code, owned: plain.groupId === g.id, stops: plain.stops || [] }
    }),
    trips: trips.map((t) => ({
      id: t.id,
      name: t.name,
      startTime: t.startTime,
      endTime: t.endTime,
      status: t.status,
      route: t.scheduleRoutes?.[0]?.route || null,
      owned: t.groupId === g.id,
      buses: (t.buses || []).filter((b) => buses.some((fb) => fb.id === b.id)),
      stops: timelineFor(t),
    })),
    staff: staff.map((u) => ({ ...u.toJSON(), busIds: (u.busAssignments || []).map((a) => a.busId), busAssignments: undefined })),
    people: await peopleFor(g, req.user.id),
    me: { id: req.user.id, role: req.user.role, isOwner: g.ownerId === req.user.id },
    approval: { status: req.approval.status, daysLeft: req.approval.daysLeft },
    changes: await changesFor(g.id),
  })
}))

// ── fleet name ──────────────────────────────────────────────
router.patch('/group', withFleet(async (req, res) => {
  if (ownerOnly(req, res)) return
  const name = String(req.body?.name || '').trim()
  if (name.length < 2) return res.status(400).json({ message: 'Enter a fleet name.' })
  req.fleet.name = name
  await req.fleet.save({ fields: ['name'] })
  res.json({ group: { id: req.fleet.id, name: req.fleet.name } })
}))

// ── buses ───────────────────────────────────────────────────
async function checkFleetRoute(req, routeId) {
  if (!routeId) return true
  const ids = await fleetRouteIds(req.fleet.id)
  return ids.includes(routeId)
}

router.post('/buses', withFleet(async (req, res) => {
  if (ownerOnly(req, res)) return
  const regNumber = String(req.body?.regNumber || '').trim().toUpperCase().replace(/\s+/g, '-')
  if (regNumber.length < 4) return res.status(400).json({ message: 'Enter the bus registration number.' })
  if (await Bus.count({ where: { regNumber } })) {
    return res.status(409).json({ message: 'A bus with this registration number already exists.' })
  }
  if (isStaging() && (await inPublic(() => Bus.unscoped().count({ where: { regNumber } })))) {
    return res.status(409).json({ message: 'This bus is already registered in Nool. Check the registration number or contact Nool support.' })
  }
  if (await Bus.unscoped().count({ where: { regNumber } })) {
    return res.status(409).json({ message: 'A deleted bus with this registration number is waiting for Nool to confirm the deletion. Contact Nool support to restore it.' })
  }
  const routeId = req.body?.routeId || null
  if (!(await checkFleetRoute(req, routeId))) return res.status(400).json({ message: 'Route not found in your fleet.' })

  let busId = generateBusId(regNumber)
  if (await Bus.unscoped().count({ where: { busId } })) busId = crypto.randomBytes(3).toString('hex').toUpperCase()

  const bus = await Bus.create({
    regNumber,
    displayName: String(req.body?.displayName || '').trim() || null,
    busGroup: cleanGroup(req.body?.busGroup, req.fleet.name),
    busType: String(req.body?.busType || '').trim() || 'Non-AC',
    simNumber: String(req.body?.simNumber || '').trim() || '-',
    contactName: req.user.full_name,
    contactNumber: req.user.phone || '-',
    groupId: req.fleet.id,
    routeId,
    busId,
    status: 'offline',
    isActive: req.body?.isActive !== false,
  })
  res.status(201).json({ bus })
}, 'bus_new'))

router.patch('/buses/:id', withFleet(async (req, res) => {
  if (ownerOnly(req, res)) return
  const bus = await fleetBus(req, req.params.id)
  if (!bus) return res.status(404).json({ message: 'Bus not found in your fleet.' })
  const b = req.body || {}
  if (b.routeId !== undefined) {
    if (!(await checkFleetRoute(req, b.routeId || null))) return res.status(400).json({ message: 'Route not found in your fleet.' })
    bus.routeId = b.routeId || null
  }
  if (b.regNumber !== undefined) {
    const reg = String(b.regNumber || '').trim().toUpperCase().replace(/\s+/g, '-')
    if (reg.length < 4) return res.status(400).json({ message: 'Enter the bus registration number.' })
    if (reg !== bus.regNumber && (await Bus.unscoped().count({ where: { regNumber: reg } }))) {
      return res.status(409).json({ message: 'A bus with this registration number already exists.' })
    }
    if (reg !== bus.regNumber && isStaging() && (await inPublic(() => Bus.unscoped().count({ where: { regNumber: reg } })))) {
      return res.status(409).json({ message: 'This bus is already registered in Nool. Check the registration number or contact Nool support.' })
    }
    bus.regNumber = reg
  }
  if (typeof b.isActive === 'boolean') bus.isActive = b.isActive
  if (b.displayName !== undefined) bus.displayName = String(b.displayName || '').trim() || null
  if (b.busGroup !== undefined) bus.busGroup = cleanGroup(b.busGroup, req.fleet.name)
  if (b.busType) bus.busType = String(b.busType).trim()
  if (b.simNumber) bus.simNumber = String(b.simNumber).trim()
  await bus.save()
  res.json({ bus })
}, 'bus_edit'))

// ── routes & stops ──────────────────────────────────────────
// Delete a bus from the app = a deletion request. The bus is hidden everywhere at once (app and website),
// nothing is removed. Superadmin confirms (deletes for good) or restores it on the website.
router.delete('/buses/:id', withFleet(async (req, res) => {
  if (ownerOnly(req, res)) return
  const bus = await fleetBus(req, req.params.id)
  if (!bus) return res.status(404).json({ message: 'Bus not found in your fleet.' })
  await bus.update({ deletedAt: new Date(), deletedBy: req.user.id, isActive: false })
  res.json({ ok: true })
}, 'bus_delete'))

router.post('/routes', withFleet(async (req, res) => {
  if (ownerOnly(req, res)) return
  const name = String(req.body?.name || '').trim()
  const stops = Array.isArray(req.body?.stops) ? req.body.stops : []
  if (name.length < 2) return res.status(400).json({ message: 'Enter a route name.' })
  if (stops.length < 2) return res.status(400).json({ message: 'A route needs at least 2 stops.' })
  for (const s of stops) {
    const hasCoords = Number.isFinite(Number(s.latitude ?? s.lat)) && Number.isFinite(Number(s.longitude ?? s.lng))
    if (!s.id && !(s.name && hasCoords)) {
      return res.status(400).json({ message: `Stop "${s.name || '?'}" needs a location.` })
    }
  }

  const prefix = (req.fleet.code || req.fleet.name || 'FLT').replace(/[^A-Za-z0-9]/g, '').slice(0, 6).toUpperCase() || 'FLT'
  const code = `${prefix}-${Date.now().toString(36).toUpperCase()}`

  const t = await sequelize.transaction()
  try {
    const route = await Route.create({ name, code, status: 'active', groupId: req.fleet.id }, { transaction: t })
    const entries = await createRouteStops(route.id, stops, t)
    if (entries.length < 2) throw Object.assign(new Error('Could not save stops'), { status: 400 })
    await t.commit()
    const full = await Route.findByPk(route.id, { include: routeInclude() })
    const plain = formatStops(full.toJSON())
    res.status(201).json({ route: { id: plain.id, name: plain.name, code: plain.code, owned: true, stops: plain.stops || [] } })
  } catch (err) {
    await t.rollback().catch(() => {})
    if (err.status === 400) return res.status(400).json({ message: 'Could not save the stops for this route.' })
    throw err
  }
}))

// ── bank account (owner) ─────────────────────────────────────
// The app only ever gets the last 4 digits. Once saved it is locked: to change it the owner
// contacts support, who unlocks it on the website (the old details are kept, marked 'replaced').
const bankView = (r) =>
  r ? { holderName: r.holder_name, last4: r.account_last4, ifsc: r.ifsc, bankName: r.bank_name, addedAt: r.created_at } : null

router.get('/bank', withFleet(async (req, res) => {
  if (ownerOnly(req, res)) return
  const [row] = await sequelize.query(
    "SELECT * FROM fleet_bank_accounts WHERE group_id = :g AND status = 'active' LIMIT 1",
    { replacements: { g: req.fleet.id }, type: 'SELECT' }
  )
  res.json({ bank: bankView(row) })
}))

router.post('/bank', withFleet(async (req, res) => {
  if (ownerOnly(req, res)) return
  const holderName = String(req.body?.holderName || '').trim().replace(/\s+/g, ' ').slice(0, 120)
  const account = cleanAccountNumber(req.body?.accountNumber)
  const ifsc = cleanIfsc(req.body?.ifsc)
  const bankName = String(req.body?.bankName || '').trim().slice(0, 160) || null
  if (holderName.length < 2) return res.status(400).json({ message: 'Enter the account holder’s name as in the bank.' })
  if (!validAccountNumber(account)) return res.status(400).json({ message: 'Enter a valid account number (9 to 18 digits).' })
  if (!validIfsc(ifsc)) return res.status(400).json({ message: 'Enter a valid IFSC code, e.g. HDFC0001234.' })
  const [existing] = await sequelize.query(
    "SELECT id FROM fleet_bank_accounts WHERE group_id = :g AND status = 'active' LIMIT 1",
    { replacements: { g: req.fleet.id }, type: 'SELECT' }
  )
  if (existing) return res.status(409).json({ message: 'Your bank account is already saved. To change it, please contact support.' })
  let enc
  try {
    enc = encryptAccount(account)
  } catch (err) {
    return res.status(err.status || 500).json({ message: err.message })
  }
  await sequelize.query(
    `INSERT INTO fleet_bank_accounts (id, group_id, added_by, holder_name, account_enc, account_last4, ifsc, bank_name, status, created_at, updated_at)
     VALUES (:id, :g, :by, :holder, :enc, :last4, :ifsc, :bank, 'active', NOW(), NOW())`,
    {
      replacements: {
        id: crypto.randomUUID(), g: req.fleet.id, by: req.user.id, holder: holderName,
        enc, last4: account.slice(-4), ifsc, bank: bankName,
      },
    }
  )
  res.status(201).json({ bank: { holderName, last4: account.slice(-4), ifsc, bankName, addedAt: new Date() } })
}))

// Import a route: search Nool routes (shared ones + this fleet's own) by route name or any stop on it.
// "aluva" finds routes named "... Aluva" and routes that stop at Aluva; spellings like "aluvaa" work too.
router.get('/routes/search', withFleet(async (req, res) => {
  const q = String(req.query.q || '').trim()
  if (q.length < 2) return res.json({ routes: [] })
  // An owner waiting for approval works in the temporary tables: Nool's shared routes are in the main ones
  if (isStaging()) {
    const [shared, own] = [await inPublic(() => searchRoutes(req, q)), await searchRoutes(req, q)]
    const seen = new Set()
    const out = [...own, ...shared].filter((r) => !seen.has(r.id) && seen.add(r.id))
    return res.json({ routes: out.slice(0, 30) })
  }
  res.json({ routes: await searchRoutes(req, q) })
}))

async function searchRoutes(req, q) {
  const like = `%${q}%`

  const direct = await Stop.findAll({
    where: { mergedIntoId: null, [Op.or]: [{ name: { [Op.iLike]: like } }, { nameMl: { [Op.iLike]: like } }] },
    attributes: ['id'],
    limit: 300,
    raw: true,
  })
  let similar = []
  try {
    similar = await similarStops(q, { limit: 20, exclude: new Set(direct.map((s) => s.id)) })
  } catch (err) {
    console.error('Route search similar stops:', err.message)
  }
  const stopIds = [...direct.map((s) => s.id), ...similar.map((s) => s.id)]
  const viaStops = stopIds.length
    ? (await RouteStop.findAll({ where: { stopId: { [Op.in]: stopIds } }, attributes: ['routeId'], raw: true })).map((r) => r.routeId)
    : []

  const mine = await fleetRouteIds(req.fleet.id)
  const routes = await Route.findAll({
    where: {
      status: 'active',
      [Op.and]: [
        { [Op.or]: [{ groupId: null }, { groupId: req.fleet.id }, { id: { [Op.in]: mine.length ? mine : [null] } }] },
        {
          [Op.or]: [
            { name: { [Op.iLike]: like } },
            { code: { [Op.iLike]: like } },
            ...(viaStops.length ? [{ id: { [Op.in]: [...new Set(viaStops)] } }] : []),
          ],
        },
      ],
    },
    include: routeInclude(),
    limit: 60,
  })

  const matchIds = new Set(stopIds)
  const qLow = q.toLowerCase()
  const out = routes
    .map((r) => {
      const plain = formatStops(r.toJSON())
      const stops = (plain.stops || []).map((st) => ({ id: st.id, name: st.name, nameMl: st.name_ml || st.nameMl || null, latitude: st.latitude, longitude: st.longitude }))
      const matched = stops.filter((st) => matchIds.has(st.id)).map((st) => st.name)
      const nameHit = String(plain.name || '').toLowerCase().includes(qLow)
      const endHit = stops.length && (matchIds.has(stops[0].id) || matchIds.has(stops[stops.length - 1].id))
      return {
        id: plain.id,
        name: plain.name,
        code: plain.code,
        owned: plain.groupId === req.fleet.id || mine.includes(plain.id),
        stops,
        matched: [...new Set(matched)].slice(0, 3),
        rank: (nameHit ? 0 : endHit ? 1 : 2) + (stops.length < 2 ? 5 : 0),
      }
    })
    .filter((r) => r.stops.length >= 2)
    .sort((a, b) => a.rank - b.rank || Number(b.owned) - Number(a.owned) || String(a.name).localeCompare(String(b.name)))
    .slice(0, 30)
    .map(({ rank, ...r }) => r)
  return out
}

// Stop search across the shared stop database (reuse existing stops before creating new ones)
router.get('/stops/search', withFleet(async (req, res) => {
  const q = String(req.query.q || '').trim()
  if (q.length < 2) return res.json({ stops: [] })
  // Stops from the shared Nool stop database. Names starting with the text come
  // first, then other matches; Malayalam names are searched too.
  const like = `%${q}%`
  const stops = await Stop.findAll({
    where: { mergedIntoId: null, [Op.or]: [{ name: { [Op.iLike]: like } }, { nameMl: { [Op.iLike]: like } }] },
    attributes: ['id', 'name', 'nameMl', 'latitude', 'longitude', 'district', 'state'],
    order: [
      [sequelize.literal(`CASE WHEN "Stop"."name" ILIKE ${sequelize.escape(`${q}%`)} THEN 0 ELSE 1 END`), 'ASC'],
      ['name', 'ASC'],
    ],
    limit: 25,
  })
  // Spelled differently? ("palarivatom" -> "Palarivattom") — shown as "Did you mean"
  let similar = []
  try {
    similar = (await similarStops(q, { limit: 8, exclude: new Set(stops.map((s) => s.id)) })).map((s) => ({
      id: s.id, name: s.name, nameMl: s.nameMl, latitude: s.latitude, longitude: s.longitude, district: s.district, state: s.state, similar: true,
    }))
  } catch (err) {
    console.error('Similar stop search:', err.message)
  }
  res.json({ stops: [...stops.map((s) => s.toJSON()), ...similar] })
}))

// Trips with their stop-by-stop timeline (saved stop times, else the route's stops)
async function tripTimelines(tripIds) {
  const trips = await Schedule.findAll({
    where: { id: { [Op.in]: tripIds } },
    include: [
      { model: ScheduleRoute, as: 'scheduleRoutes', include: [{ model: Route, as: 'route', include: routeInclude() }] },
      { model: TripStopTime, as: 'stopTimes', include: [{ model: Stop, as: 'stop', attributes: ['id', 'name'] }] },
    ],
    order: [['startTime', 'ASC']],
  })
  return trips.map((t) => {
    const route = t.scheduleRoutes?.[0]?.route
    const routeStops = route ? (formatStops(route.toJSON()).stops || []).map((st) => ({ stopId: st.id, name: st.name, time: null })) : []
    let saved = (t.stopTimes || []).slice().sort((a, b) => a.sequenceOrder - b.sequenceOrder)
    if (routeStops.length) saved = saved.filter((x) => x.sequenceOrder <= routeStops.length)
    const stops = saved.length ? saved.map((x) => ({ stopId: x.stopId, name: x.stop?.name || '—', time: x.arrivalTime })) : routeStops
    return {
      id: t.id, name: t.name, startTime: t.startTime, endTime: t.endTime, status: t.status,
      route: route ? { id: route.id, name: route.name } : null, stops,
    }
  })
}

// ── trips ───────────────────────────────────────────────────
const timeOk = (v) => !v || /^([01]?\d|2[0-3]):[0-5]\d(:[0-5]\d)?$/.test(String(v))

router.post('/trips', withFleet(async (req, res) => {
  if (ownerOnly(req, res)) return
  const name = String(req.body?.name || '').trim()
  const { startTime, endTime, routeId } = req.body || {}
  const busIds = Array.isArray(req.body?.busIds) ? req.body.busIds : []
  if (name.length < 2) return res.status(400).json({ message: 'Enter a trip name.' })
  if (!timeOk(startTime) || !timeOk(endTime)) return res.status(400).json({ message: 'Use HH:MM for times.' })
  if (!routeId || !(await checkFleetRoute(req, routeId))) return res.status(400).json({ message: 'Choose a route from your fleet.' })
  const buses = busIds.length ? await Bus.findAll({ where: { id: { [Op.in]: busIds }, groupId: req.fleet.id } }) : []
  if (buses.length !== busIds.length) return res.status(400).json({ message: 'One of the buses is not in your fleet.' })

  const t = await sequelize.transaction()
  try {
    const trip = await Schedule.create(
      { name, status: 'active', startTime: startTime || null, endTime: endTime || null, groupId: req.fleet.id },
      { transaction: t }
    )
    await ScheduleRoute.create({ scheduleId: trip.id, routeId, sequenceOrder: 1 }, { transaction: t })
    await saveStopTimes(trip.id, routeId, req.body?.stopTimes, t)
    for (const bus of buses) {
      await BusSchedule.create({ busId: bus.id, scheduleId: trip.id }, { transaction: t })
      // Give the bus this route if it has none yet (never overwrites an existing route)
      if (!bus.routeId) await bus.update({ routeId }, { transaction: t })
    }
    await t.commit()
    res.status(201).json({ trip })
  } catch (err) {
    await t.rollback().catch(() => {})
    throw err
  }
}, 'trip_new'))

// Save the time at each stop. `times` is a list aligned with the route's stop order:
// [{ stopId, time: 'HH:MM' | null }]. Rows are upserted by position (never deleted).
async function saveStopTimes(tripId, routeId, times, transaction) {
  if (!Array.isArray(times) || !times.length) return
  const route = await Route.findByPk(routeId, { include: routeInclude(), transaction })
  const raw = route ? route.toJSON() : null
  if (!raw?.stops?.length) return // legacy routes have no linked stop rows to time
  const stops = formatStops(raw).stops || []
  for (let i = 0; i < stops.length; i++) {
    const entry = times[i] || {}
    const time = entry.time && timeOk(entry.time) ? entry.time : null
    const existing = await TripStopTime.findOne({ where: { tripId, sequenceOrder: i + 1 }, transaction })
    if (existing) await existing.update({ stopId: stops[i].id, arrivalTime: time }, { transaction })
    else await TripStopTime.create({ tripId, stopId: stops[i].id, sequenceOrder: i + 1, arrivalTime: time }, { transaction })
  }
}

// Edit a trip: name, times, timetable, or switch it active / inactive (no deleting)
router.patch('/trips/:id', withFleet(async (req, res) => {
  if (ownerOnly(req, res)) return
  const trip = await Schedule.findOne({
    where: { id: req.params.id },
    include: [
      { model: ScheduleRoute, as: 'scheduleRoutes' },
      { model: Bus, as: 'buses', attributes: ['id', 'groupId'], through: { attributes: [] } },
    ],
  })
  const inFleet = trip && (trip.groupId === req.fleet.id || (trip.buses || []).some((b) => b.groupId === req.fleet.id))
  if (!inFleet) return res.status(404).json({ message: 'Trip not found in your fleet.' })
  const b = req.body || {}
  if (b.name !== undefined) {
    const name = String(b.name || '').trim()
    if (name.length < 2) return res.status(400).json({ message: 'Enter a trip name.' })
    trip.name = name
  }
  if (b.startTime !== undefined) {
    if (!timeOk(b.startTime)) return res.status(400).json({ message: 'Use HH:MM for times.' })
    trip.startTime = b.startTime || null
  }
  if (b.endTime !== undefined) {
    if (!timeOk(b.endTime)) return res.status(400).json({ message: 'Use HH:MM for times.' })
    trip.endTime = b.endTime || null
  }
  if (b.status === 'active' || b.status === 'inactive') trip.status = b.status
  // Moving the trip to another route of this fleet (its stops changed)
  let newRouteId = null
  if (b.routeId && b.routeId !== trip.scheduleRoutes?.[0]?.routeId) {
    if (!(await checkFleetRoute(req, b.routeId))) return res.status(400).json({ message: 'Route not found in your fleet.' })
    newRouteId = b.routeId
  }
  const t = await sequelize.transaction()
  try {
    await trip.save({ transaction: t })
    if (newRouteId) {
      const link = trip.scheduleRoutes?.[0]
      if (link) await link.update({ routeId: newRouteId }, { transaction: t })
      else await ScheduleRoute.create({ scheduleId: trip.id, routeId: newRouteId, sequenceOrder: 1 }, { transaction: t })
    }
    const routeId = newRouteId || trip.scheduleRoutes?.[0]?.routeId
    if (routeId && Array.isArray(b.stopTimes)) await saveStopTimes(trip.id, routeId, b.stopTimes, t)
    await t.commit()
  } catch (err) {
    await t.rollback().catch(() => {})
    throw err
  }
  res.json({ trip })
}, 'trip_edit'))

// Delete a trip from the app. With ?busId= and other buses on the trip, it is only taken off that bus.
// Otherwise it becomes a deletion request: hidden at once, superadmin confirms or restores it on the website.
router.delete('/trips/:id', withFleet(async (req, res) => {
  if (ownerOnly(req, res)) return
  const trip = await Schedule.findOne({
    where: { id: req.params.id },
    include: [{ model: Bus, as: 'buses', attributes: ['id', 'groupId'], through: { attributes: [] } }],
  })
  const fleetBuses = (trip?.buses || []).filter((b) => b.groupId === req.fleet.id)
  if (!trip || (trip.groupId !== req.fleet.id && !fleetBuses.length)) return res.status(404).json({ message: 'Trip not found in your fleet.' })
  const busId = req.query.busId
  const otherBuses = (trip.buses || []).filter((b) => b.id !== busId)
  if (busId && otherBuses.length) {
    if (!fleetBuses.some((b) => b.id === busId)) return res.status(404).json({ message: 'Bus not found on this trip.' })
    await BusSchedule.destroy({ where: { busId, scheduleId: trip.id } }) // link only
    return res.json({ ok: true, removedFromBus: true })
  }
  if (trip.groupId !== req.fleet.id) {
    // A shared trip set up by Nool: only take it off this fleet's buses
    await BusSchedule.destroy({ where: { scheduleId: trip.id, busId: { [Op.in]: fleetBuses.map((b) => b.id) } } })
    return res.json({ ok: true, removedFromBus: true })
  }
  await trip.update({ deletedAt: new Date(), deletedBy: req.user.id })
  res.json({ ok: true, deleted: true })
}, 'trip_delete'))

// "Copy as return trip": the same stops in reverse order. Reuses an existing reverse route if there is one.
router.post('/routes/:id/reverse', withFleet(async (req, res) => {
  if (ownerOnly(req, res)) return
  const ids = await fleetRouteIds(req.fleet.id)
  if (!ids.includes(req.params.id)) return res.status(404).json({ message: 'Route not found in your fleet.' })
  const src = await Route.findByPk(req.params.id, { include: routeInclude() })
  const stops = formatStops(src.toJSON()).stops || []
  if (stops.length < 2) return res.status(400).json({ message: 'This route has fewer than 2 stops.' })
  const reversedIds = stops.map((st) => st.id).reverse()

  // Look for an existing fleet route with exactly these stops in this order
  const candidates = await Route.findAll({ where: { id: { [Op.in]: ids } }, include: routeInclude() })
  for (const c of candidates) {
    const cs = formatStops(c.toJSON()).stops || []
    if (cs.length === reversedIds.length && cs.every((st, i) => st.id === reversedIds[i])) {
      const plain = formatStops(c.toJSON())
      return res.json({ route: { id: plain.id, name: plain.name, code: plain.code, owned: plain.groupId === req.fleet.id, stops: plain.stops || [] }, created: false })
    }
  }

  const parts = String(src.name).split(/\s+[-–→]\s+/)
  const name = parts.length === 2 ? `${parts[1]} – ${parts[0]}` : `${stops[stops.length - 1].name} – ${stops[0].name}`
  const prefix = (req.fleet.code || req.fleet.name || 'FLT').replace(/[^A-Za-z0-9]/g, '').slice(0, 6).toUpperCase() || 'FLT'
  const t = await sequelize.transaction()
  try {
    const route = await Route.create({ name, code: `${prefix}-${Date.now().toString(36).toUpperCase()}`, status: 'active', groupId: req.fleet.id }, { transaction: t })
    await createRouteStops(route.id, reversedIds.map((id) => ({ id })), t)
    await t.commit()
    const full = await Route.findByPk(route.id, { include: routeInclude() })
    const plain = formatStops(full.toJSON())
    res.status(201).json({ route: { id: plain.id, name: plain.name, code: plain.code, owned: true, stops: plain.stops || [] }, created: true })
  } catch (err) {
    await t.rollback().catch(() => {})
    throw err
  }
}))

// "Add many stops": match pasted names against the Nool stop database
router.post('/stops/match', withFleet(async (req, res) => {
  const names = (Array.isArray(req.body?.names) ? req.body.names : [])
    .map((n) => String(n || '').trim())
    .filter(Boolean)
    .slice(0, 60)
  const results = []
  for (const name of names) {
    let stop = await Stop.findOne({ where: { mergedIntoId: null, name: { [Op.iLike]: name } }, attributes: ['id', 'name', 'district'] })
    if (!stop) {
      // same name, different spelling ("Palarivatom" = "Palarivattom")
      stop = await confidentMatch(name).catch(() => null)
    }
    if (!stop) {
      stop = await Stop.findOne({
        where: { mergedIntoId: null, [Op.or]: [{ name: { [Op.iLike]: `${name}%` } }, { nameMl: { [Op.iLike]: name } }] },
        attributes: ['id', 'name', 'district'],
        order: [['name', 'ASC']],
      })
    }
    results.push({ input: name, stop: stop ? { id: stop.id, name: stop.name, district: stop.district } : null })
  }
  res.json({ results })
}))

router.post('/trips/:id/buses', withFleet(async (req, res) => {
  if (ownerOnly(req, res)) return
  const trip = await Schedule.findOne({ where: { id: req.params.id, groupId: req.fleet.id } })
  if (!trip) return res.status(404).json({ message: 'Trip not found in your fleet.' })
  const bus = await fleetBus(req, req.body?.busId)
  if (!bus) return res.status(404).json({ message: 'Bus not found in your fleet.' })
  const exists = await BusSchedule.count({ where: { busId: bus.id, scheduleId: trip.id } })
  if (!exists) await BusSchedule.create({ busId: bus.id, scheduleId: trip.id })
  res.json({ ok: true })
}, 'trip_bus'))

// ── staff ───────────────────────────────────────────────────
async function assign(bus, user) {
  const [link] = await BusStaff.findOrCreate({
    where: { busId: bus.id, userId: user.id },
    defaults: { busId: bus.id, userId: user.id, role: user.role },
  })
  if (user.role === 'manager' && bus.managedBy !== user.id) await bus.update({ managedBy: user.id })
  return link
}

router.post('/staff', withFleet(async (req, res) => {
  if (ownerOnly(req, res)) return
  const fullName = String(req.body?.fullName || '').trim()
  const phone = normalizePhone(req.body?.phone)
  const role = String(req.body?.role || '').toLowerCase()
  const busIds = Array.isArray(req.body?.busIds) ? req.body.busIds : []
  if (fullName.length < 2) return res.status(400).json({ message: 'Enter the person’s name.' })
  if (phone.length !== 10) return res.status(400).json({ message: 'Enter a valid 10-digit mobile number.' })
  if (!STAFF_ROLES.includes(role)) return res.status(400).json({ message: 'Role must be manager, driver or conductor.' })

  const dup = await User.findOne({
    where: { group_id: req.fleet.id, role, phone: { [Op.in]: [phone, `+91${phone}`, `91${phone}`] } },
    attributes: ['id'],
  })
  if (dup) return res.status(409).json({ message: `This number is already a ${role} in your fleet.` })

  const buses = busIds.length ? await Bus.findAll({ where: { id: { [Op.in]: busIds }, groupId: req.fleet.id } }) : []

  const user = await User.create({
    full_name: fullName,
    email: `${phone}.${role}.${crypto.randomBytes(3).toString('hex')}@mobile.noolweb.app`,
    phone,
    // Staff sign in to the app with phone + OTP; this password is never used.
    password: crypto.randomBytes(18).toString('base64url'),
    app_only: true,
    role,
    status: 'active',
    group_id: req.fleet.id,
  })
  for (const bus of buses) await assign(bus, user)

  res.status(201).json({ staff: { id: user.id, full_name: user.full_name, phone: user.phone, role: user.role, status: user.status, busIds: buses.map((b) => b.id) } })
}))

router.post('/buses/:id/staff', withFleet(async (req, res) => {
  if (ownerOnly(req, res)) return
  const bus = await fleetBus(req, req.params.id)
  if (!bus) return res.status(404).json({ message: 'Bus not found in your fleet.' })
  const user = await User.findOne({ where: { id: req.body?.userId, group_id: req.fleet.id, role: { [Op.in]: STAFF_ROLES } } })
  if (!user) return res.status(404).json({ message: 'Staff member not found in your fleet.' })
  await assign(bus, user)
  res.json({ ok: true })
}))

router.delete('/buses/:id/staff/:userId', withFleet(async (req, res) => {
  if (ownerOnly(req, res)) return
  const bus = await fleetBus(req, req.params.id)
  if (!bus) return res.status(404).json({ message: 'Bus not found in your fleet.' })
  // Removes only the assignment link; the staff member's account stays.
  await BusStaff.destroy({ where: { busId: bus.id, userId: req.params.userId } })
  if (bus.managedBy === req.params.userId) await bus.update({ managedBy: null })
  res.json({ ok: true })
}))

// ── people (staff page) ─────────────────────────────────────
// A "person" is every account in this fleet with the same mobile number: one user row per role
// (that is how phone login offers a role picker). Roles are switched on/off with the row's
// status — rows are never deleted.
const PEOPLE_ROLES = ['partner', ...STAFF_ROLES]

async function fleetUserRows(g) {
  return User.findAll({
    where: {
      role: { [Op.in]: PEOPLE_ROLES },
      [Op.or]: [{ group_id: g.id }, ...(g.ownerId ? [{ id: g.ownerId }] : [])],
    },
    attributes: PERSON,
    include: [{ model: BusStaff, as: 'busAssignments', attributes: ['busId'] }],
    order: [['full_name', 'ASC']],
  })
}

async function peopleFor(g, meId) {
  const rows = await fleetUserRows(g)
  const byPhone = new Map()
  for (const u of rows) {
    const key = normalizePhone(u.phone) || u.id
    if (!byPhone.has(key)) byPhone.set(key, [])
    byPhone.get(key).push(u)
  }
  const people = []
  for (const [key, list] of byPhone) {
    const active = list.filter((u) => u.status === 'active')
    const main = active[0] || list[0]
    const shown = active.length ? active : list
    const busIds = [...new Set(shown.filter((u) => STAFF_ROLES.includes(u.role)).flatMap((u) => (u.busAssignments || []).map((a) => a.busId)))]
    const managed = [...new Set(shown.filter((u) => u.role === 'manager').flatMap((u) => (u.busAssignments || []).map((a) => a.busId)))]
    people.push({
      key,
      fullName: main.full_name,
      phone: key.length === 10 ? key : main.phone,
      status: active.length ? 'active' : 'inactive',
      roles: [...new Set((active.length ? active : list).map((u) => u.role))].sort(
        (a, b) => PEOPLE_ROLES.indexOf(a) - PEOPLE_ROLES.indexOf(b)
      ),
      accounts: list.map((u) => ({ id: u.id, role: u.role, status: u.status })),
      primary: list.some((u) => u.id === g.ownerId),
      isMe: list.some((u) => u.id === meId),
      busIds,
      managedBusIds: managed,
    })
  }
  // primary partner first, then active people, then by name
  people.sort((a, b) => (b.primary - a.primary) || (a.status === b.status ? 0 : a.status === 'active' ? -1 : 1) || a.fullName.localeCompare(b.fullName))
  return people
}

// Link a staff row to exactly these buses (adds missing links, removes extra links — links only)
async function syncBusLinks(req, user, busIds) {
  const wanted = new Set(busIds)
  const current = await BusStaff.findAll({ where: { userId: user.id } })
  for (const link of current) {
    if (!wanted.has(link.busId)) {
      const bus = await fleetBus(req, link.busId)
      if (!bus) continue // a bus outside this fleet: leave it alone
      await BusStaff.destroy({ where: { busId: bus.id, userId: user.id } })
      if (bus.managedBy === user.id) await bus.update({ managedBy: null })
    }
  }
  const buses = wanted.size ? await Bus.findAll({ where: { id: { [Op.in]: [...wanted] }, groupId: req.fleet.id } }) : []
  for (const bus of buses) await assign(bus, user)
}

function readPersonBody(body) {
  const b = body || {}
  return {
    fullName: b.fullName !== undefined ? String(b.fullName || '').trim() : undefined,
    phone: b.phone !== undefined ? normalizePhone(b.phone) : undefined,
    roles: Array.isArray(b.roles) ? [...new Set(b.roles.map((r) => String(r).toLowerCase()))] : undefined,
    busIds: Array.isArray(b.busIds) ? b.busIds.map(String) : undefined,
    status: b.status === 'inactive' ? 'inactive' : b.status === 'active' ? 'active' : undefined,
  }
}

async function savePerson(req, res, existingKey) {
  const g = req.fleet
  const input = readPersonBody(req.body)
  const rows = await fleetUserRows(g)
  const mine = existingKey ? rows.filter((u) => (normalizePhone(u.phone) || u.id) === existingKey) : []
  if (existingKey && !mine.length) return res.status(404).json({ message: 'Person not found in your fleet.' })
  const isPrimary = mine.some((u) => u.id === g.ownerId)

  const fullName = input.fullName ?? mine[0]?.full_name ?? ''
  const phone = input.phone ?? existingKey
  if (fullName.length < 2) return res.status(400).json({ message: 'Enter the person’s name.' })
  if (!phone || phone.length !== 10) return res.status(400).json({ message: 'Enter a valid 10-digit mobile number.' })

  const currentRoles = mine.filter((u) => u.status === 'active').map((u) => u.role)
  let roles = input.roles ?? currentRoles
  if (roles.some((r) => !PEOPLE_ROLES.includes(r))) return res.status(400).json({ message: 'Unknown role.' })
  if (isPrimary && !roles.includes('partner')) roles = ['partner', ...roles] // the primary partner always stays a partner
  if (!roles.length) return res.status(400).json({ message: 'Select at least one role.' })

  let status = input.status ?? (existingKey ? (currentRoles.length ? 'active' : 'inactive') : 'active')
  if (status === 'inactive' && (isPrimary || mine.some((u) => u.id === req.user.id))) {
    return res.status(400).json({ message: isPrimary ? 'The primary partner can’t be made inactive.' : 'You can’t make yourself inactive.' })
  }

  if (phone !== existingKey) {
    // New number (or number change): it must not already be someone else in this fleet
    const clash = rows.find((u) => normalizePhone(u.phone) === phone)
    if (clash) return res.status(409).json({ message: `${clash.full_name} already uses this number in your fleet. Edit them instead.` })
    if (isPrimary) return res.status(400).json({ message: 'The primary partner’s number is their login and can’t be changed here.' })
  }

  const t = await sequelize.transaction()
  try {
    const byRole = Object.fromEntries(mine.map((u) => [u.role, u]))
    for (const role of PEOPLE_ROLES) {
      let row = byRole[role]
      const on = roles.includes(role)
      if (on) {
        const rowStatus = status
        if (row) {
          await row.update({ full_name: fullName, phone, status: rowStatus }, { transaction: t })
        } else {
          row = await User.create(
            {
              full_name: fullName,
              email: `${phone}.${role}.${crypto.randomBytes(3).toString('hex')}@mobile.noolweb.app`,
              phone,
              // Sign-in is phone + OTP; this password is never used.
              password: crypto.randomBytes(18).toString('base64url'),
              app_only: true,
              role,
              status: rowStatus,
              group_id: g.id,
            },
            { transaction: t }
          )
        }
        byRole[role] = row
      } else if (row) {
        // Role switched off: keep the account, just make it inactive
        if (row.id === g.ownerId) continue
        await row.update({ full_name: fullName, phone, status: 'inactive' }, { transaction: t })
      }
    }
    await t.commit()

    // Bus links for staff roles (links only; tickets and history are untouched)
    if (input.busIds !== undefined || input.roles !== undefined || input.status !== undefined) {
      const busIds = input.busIds ?? [...new Set(mine.flatMap((u) => (u.busAssignments || []).map((a) => a.busId)))]
      for (const role of STAFF_ROLES) {
        const row = byRole[role]
        if (!row) continue
        // An inactive person keeps their bus links (hidden until they're active again);
        // a role that was switched off loses its links.
        if (status === 'inactive' && roles.includes(role)) continue
        await syncBusLinks(req, row, roles.includes(role) ? busIds : [])
      }
    }
  } catch (err) {
    await t.rollback().catch(() => {})
    throw err
  }
  const people = await peopleFor(g, req.user.id)
  res.status(existingKey ? 200 : 201).json({ person: people.find((p) => p.key === phone) || null })
}

router.post('/people', withFleet(async (req, res) => {
  if (ownerOnly(req, res)) return
  return savePerson(req, res, null)
}))

router.patch('/people/:key', withFleet(async (req, res) => {
  if (ownerOnly(req, res)) return
  return savePerson(req, res, normalizePhone(req.params.key) || req.params.key)
}))

// ── dashboard (owner / manager) ─────────────────────────────
// Days are India days (IST), so early-morning tickets count on the right date.
const IST_OFFSET_MS = 330 * 60 * 1000
const todayIST = () => new Date(Date.now() + IST_OFFSET_MS).toISOString().slice(0, 10)
const istRange = (d) => ({ start: new Date(`${d}T00:00:00.000+05:30`), end: new Date(`${d}T23:59:59.999+05:30`) })
const istDay = (ts) => new Date(new Date(ts).getTime() + IST_OFFSET_MS).toISOString().slice(0, 10)
const validDate = (d) => (/^\d{4}-\d{2}-\d{2}$/.test(String(d || '')) ? d : todayIST())
const num = (v) => parseFloat(v) || 0

// Period filter used by the dashboard and bus pages:
//   ?date=YYYY-MM-DD                      one day (old style)
//   ?from=YYYY-MM-DD&to=YYYY-MM-DD        a date range (max 366 days)
//   &tf=HH:MM&tt=HH:MM                    only that time of day on each day (IST), e.g. 18:00–20:00.
//                                         tf > tt means overnight (22:00–02:00).
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/
const HM_RE = /^([01]\d|2[0-3]):[0-5]\d$/
const hmToMin = (v) => Number(v.slice(0, 2)) * 60 + Number(v.slice(3, 5))
function periodOf(q = {}) {
  let from = DAY_RE.test(String(q.from || '')) ? q.from : null
  let to = DAY_RE.test(String(q.to || '')) ? q.to : null
  if (!from && !to) from = to = validDate(q.date)
  else {
    from = from || to
    to = to || from
  }
  if (from > to) [from, to] = [to, from]
  const today = todayIST()
  if (to > today) to = today
  if (from > to) from = to
  if ((Date.parse(to) - Date.parse(from)) / 86400000 > 366) from = istDay(Date.parse(`${to}T12:00:00+05:30`) - 366 * 86400000)
  let timeFrom = HM_RE.test(String(q.tf || '')) ? q.tf : null
  let timeTo = HM_RE.test(String(q.tt || '')) ? q.tt : null
  if (!timeFrom || !timeTo || timeFrom === timeTo) timeFrom = timeTo = null
  return { from, to, timeFrom, timeTo }
}
const istMinutes = (ts) => {
  const d = new Date(new Date(ts).getTime() + IST_OFFSET_MS)
  return d.getUTCHours() * 60 + d.getUTCMinutes()
}
// Is this moment inside the period's daily time window (if it has one)?
function inWindow(p, ts) {
  if (!p.timeFrom) return true
  const m = istMinutes(ts)
  const a = hmToMin(p.timeFrom)
  const b = hmToMin(p.timeTo)
  return a < b ? m >= a && m < b : m >= a || m < b
}
function daysBetween(from, to) {
  const out = []
  const d = new Date(`${from}T12:00:00+05:30`)
  while (istDay(d) <= to && out.length < 400) {
    out.push(istDay(d))
    d.setDate(d.getDate() + 1)
  }
  return out
}

router.get('/dashboard', withFleet(async (req, res) => {
  const period = periodOf(req.query)
  const date = period.to
  const single = period.from === period.to && !period.timeFrom
  const buses = await Bus.findAll({
    where: { groupId: req.fleet.id },
    include: [{ model: Route, as: 'route', attributes: ['id', 'name'] }],
    order: [['regNumber', 'ASC']],
  })
  const busIds = buses.map((b) => b.id)

  // One day: a 7-day list ending on it (for the day list). A period: every day in it.
  let days = []
  if (single) {
    for (let i = 6; i >= 0; i--) {
      const d = new Date(`${date}T12:00:00+05:30`)
      d.setDate(d.getDate() - i)
      days.push(istDay(d))
    }
  } else days = daysBetween(period.from, period.to)
  const windowStart = istRange(days[0]).start
  const { end } = istRange(period.to)
  const inPeriod = (day) => day >= period.from && day <= period.to

  const [tickets, expenses] = busIds.length
    ? await Promise.all([
        Ticket.findAll({
          where: { busId: { [Op.in]: busIds }, paymentStatus: 'paid', issuedAt: { [Op.between]: [windowStart, end] } },
          attributes: ['busId', 'tripId', 'fareAmount', 'paymentMethod', 'passengerCount', 'issuedAt', 'printRef'],
          raw: true,
        }),
        Expense.findAll({
          where: { busId: { [Op.in]: busIds }, recordedAt: { [Op.between]: [windowStart, end] } },
          include: [{ model: User, as: 'recorder', attributes: ['id', 'full_name'] }],
          order: [['recordedAt', 'DESC']],
        }),
      ])
    : [[], []]

  const blank = () => ({ collection: 0, cash: 0, upi: 0, tickets: 0, passengers: 0, expenses: 0, upiTickets: 0, cashTickets: 0 })
  const perBus = Object.fromEntries(busIds.map((id) => [id, { ...blank(), lastTicketAt: null, tripIds: new Set() }]))
  const perDay = Object.fromEntries(days.map((d) => [d, blank()]))

  const totals = blank()
  // rows of one printed ticket (same printRef, e.g. Full ×2 + Half ×1) count as one ticket
  const seenPrint = new Set()
  for (const t of tickets) {
    if (!inWindow(period, t.issuedAt)) continue
    const day = istDay(t.issuedAt)
    const amt = num(t.fareAmount)
    const one = t.printRef ? (seenPrint.has(t.printRef) ? 0 : 1) : 1
    if (t.printRef) seenPrint.add(t.printRef)
    const pd = perDay[day]
    if (pd) {
      pd.collection += amt
      pd[t.paymentMethod === 'upi' ? 'upi' : 'cash'] += amt
      pd[t.paymentMethod === 'upi' ? 'upiTickets' : 'cashTickets'] += one
      pd.tickets += one
      pd.passengers += t.passengerCount || 1
    }
    if (inPeriod(day)) {
      totals.collection += amt
      totals[t.paymentMethod === 'upi' ? 'upi' : 'cash'] += amt
      totals[t.paymentMethod === 'upi' ? 'upiTickets' : 'cashTickets'] += one
      totals.tickets += one
      totals.passengers += t.passengerCount || 1
      const b = perBus[t.busId]
      b.collection += amt
      b[t.paymentMethod === 'upi' ? 'upi' : 'cash'] += amt
      b[t.paymentMethod === 'upi' ? 'upiTickets' : 'cashTickets'] += one
      if (t.tripId) b.tripIds.add(t.tripId)
      b.tickets += one
      b.passengers += t.passengerCount || 1
      if (!b.lastTicketAt || new Date(t.issuedAt) > new Date(b.lastTicketAt)) b.lastTicketAt = t.issuedAt
    }
  }
  const dayExpenses = []
  for (const e of expenses) {
    if (!inWindow(period, e.recordedAt)) continue
    const day = istDay(e.recordedAt)
    if (perDay[day]) perDay[day].expenses += num(e.amount)
    if (inPeriod(day)) {
      totals.expenses += num(e.amount)
      perBus[e.busId].expenses += num(e.amount)
      dayExpenses.push(e)
    }
  }

  const regById = Object.fromEntries(buses.map((b) => [b.id, b.regNumber]))
  const ACTIVE_MS = 45 * 60 * 1000

  res.json({
    date,
    period,
    today: todayIST(),
    group: { id: req.fleet.id, name: req.fleet.name },
    approval: { status: req.approval.status, daysLeft: req.approval.daysLeft },
    changes: await changesFor(req.fleet.id),
    totals: { ...totals, profit: totals.collection - totals.expenses },
    days: days.map((d) => ({ date: d, ...perDay[d], profit: perDay[d].collection - perDay[d].expenses })),
    buses: buses.map((b) => ({
      id: b.id,
      busId: b.busId,
      regNumber: b.regNumber,
      displayName: b.displayName,
      busType: b.busType,
      route: b.route,
      ...perBus[b.id],
      tripIds: undefined,
      trips: perBus[b.id].tripIds.size,
      busGroup: b.busGroup || req.fleet.name,
      isActive: b.isActive !== false,
      profit: perBus[b.id].collection - perBus[b.id].expenses,
      active: Boolean(perBus[b.id].lastTicketAt && Date.now() - new Date(perBus[b.id].lastTicketAt) < ACTIVE_MS),
    })),
    expenses: dayExpenses.map((e) => ({
      id: e.id,
      busId: e.busId,
      regNumber: regById[e.busId],
      category: e.category,
      amount: num(e.amount),
      notes: e.notes,
      recordedAt: e.recordedAt,
      recordedBy: e.recorder?.full_name || null,
    })),
  })
}))

// Tickets for one bus on one day
router.get('/buses/:id/tickets', withFleet(async (req, res) => {
  const bus = await fleetBus(req, req.params.id)
  if (!bus) return res.status(404).json({ message: 'Bus not found in your fleet.' })
  const period = periodOf(req.query)
  const date = period.to
  const { start } = istRange(period.from)
  const { end } = istRange(period.to)
  const allTickets = await Ticket.findAll({
    where: { busId: bus.id, issuedAt: { [Op.between]: [start, end] } },
    include: [
      { model: Stop, as: 'fromStop', attributes: ['id', 'name'] },
      { model: Stop, as: 'toStop', attributes: ['id', 'name'] },
      { model: User, as: 'issuer', attributes: ['id', 'full_name'] },
    ],
    order: [['issuedAt', 'DESC']],
    limit: 20000,
  })
  const tickets = allTickets.filter((t) => inWindow(period, t.issuedAt))

  // Trips of this bus (assigned, plus any it sold tickets on today) with their stop timelines
  const links = await BusSchedule.findAll({ where: { busId: bus.id }, attributes: ['scheduleId'], raw: true })
  const tripIds = [...new Set([...links.map((l) => l.scheduleId), ...tickets.map((t) => t.tripId).filter(Boolean)])]
  const trips = tripIds.length ? await tripTimelines(tripIds) : []

  // Staff assigned to this bus
  const staffLinks = await BusStaff.findAll({
    where: { busId: bus.id },
    include: [{ model: User, as: 'user', attributes: ['id', 'full_name', 'phone', 'role', 'status'] }],
  })
  const staff = staffLinks
    .filter((l) => l.user && l.user.status === 'active')
    .map((l) => ({ id: l.user.id, fullName: l.user.full_name, phone: l.user.phone, role: l.user.role }))

  const expenses = (
    await Expense.findAll({
      where: { busId: bus.id, recordedAt: { [Op.between]: [start, end] } },
      include: [{ model: User, as: 'recorder', attributes: ['id', 'full_name'] }],
      order: [['recordedAt', 'DESC']],
    })
  ).filter((e) => inWindow(period, e.recordedAt))

  res.json({
    date,
    period,
    bus: {
      id: bus.id, busId: bus.busId, regNumber: bus.regNumber, displayName: bus.displayName,
      busGroup: bus.busGroup || req.fleet.name, isActive: bus.isActive !== false, status: bus.status,
    },
    trips,
    staff,
    expenses: expenses.map((e) => ({
      id: e.id, category: e.category, amount: num(e.amount), notes: e.notes,
      recordedAt: e.recordedAt, recordedBy: e.recorder?.full_name || null,
    })),
    tickets: tickets.map((t) => ({
      id: t.id,
      tripId: t.tripId,
      fromStopId: t.fromStopId,
      toStopId: t.toStopId,
      issuedById: t.issuedBy,
      ticketCode: t.ticketCode,
      printRef: t.printRef || null,
      from: t.fromStop?.name || '—',
      to: t.toStop?.name || '—',
      passengerType: t.passengerType,
      passengerCount: t.passengerCount,
      fareAmount: num(t.fareAmount),
      paymentMethod: t.paymentMethod,
      paymentStatus: t.paymentStatus,
      issuedAt: t.issuedAt,
      issuedBy: t.issuer?.full_name || null,
    })),
  })
}))

// Owner / manager records an expense for a bus
const EXPENSE_CATEGORIES = ['fuel', 'maintenance', 'batta', 'toll', 'other', 'salary']
router.post('/expenses', withFleet(async (req, res) => {
  const amount = num(req.body?.amount)
  if (!(amount > 0)) return res.status(400).json({ message: 'Enter an amount.' })
  const category = EXPENSE_CATEGORIES.includes(req.body?.category) ? req.body.category : 'other'
  const notes = String(req.body?.notes || '').trim() || null
  // "All buses": the amount is shared equally across the fleet's active buses
  if (req.body?.busId === 'all') {
    const buses = await Bus.findAll({ where: { groupId: req.fleet.id, isActive: true }, order: [['regNumber', 'ASC']] })
    if (!buses.length) return res.status(400).json({ message: 'Add a bus first.' })
    const paise = Math.round(amount * 100)
    const share = Math.floor(paise / buses.length)
    const created = []
    const t = await sequelize.transaction()
    try {
      for (let i = 0; i < buses.length; i++) {
        const part = (share + (i < paise - share * buses.length ? 1 : 0)) / 100
        created.push(await Expense.create({
          busId: buses[i].id, tripId: null, category, amount: part,
          notes: notes ? `${notes} (shared)` : 'Shared across all buses',
          recordedBy: req.user.id, recordedAt: new Date(),
        }, { transaction: t }))
      }
      await t.commit()
    } catch (err) {
      await t.rollback().catch(() => {})
      throw err
    }
    return res.status(201).json({ expenses: created })
  }
  const bus = await fleetBus(req, req.body?.busId)
  if (!bus) return res.status(404).json({ message: 'Choose a bus from your fleet.' })
  const expense = await Expense.create({
    busId: bus.id,
    tripId: null,
    category,
    amount,
    notes,
    recordedBy: req.user.id,
    recordedAt: new Date(),
  })
  res.status(201).json({ expense })
}))

export default router
