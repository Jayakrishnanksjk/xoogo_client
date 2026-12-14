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
} from '../models/index.js'
import { authenticate, requireRole } from '../middleware/auth.js'
import { generateBusId } from './buses.js'
import { createRouteStops, formatStops, routeInclude } from './routes.js'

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

const withFleet = (handler) => async (req, res) => {
  try {
    const group = await fleetFor(req)
    if (!group) return res.status(404).json({ message: 'No fleet found for this account.' })
    req.fleet = group
    return await handler(req, res)
  } catch (err) {
    console.error(`Mobile fleet ${req.method} ${req.path} error:`, err)
    const msg = err?.name === 'SequelizeUniqueConstraintError' ? 'That already exists.' : 'Something went wrong. Please try again.'
    return res.status(err?.name === 'SequelizeUniqueConstraintError' ? 409 : 500).json({ message: msg })
  }
}

async function fleetBus(req, id) {
  return Bus.findOne({ where: { id, groupId: req.fleet.id } })
}

// Routes usable by this fleet: its own + shared routes already used by its buses
async function fleetRouteIds(groupId) {
  const own = await Route.findAll({ where: { groupId }, attributes: ['id'], raw: true })
  const used = await Bus.findAll({ where: { groupId, routeId: { [Op.ne]: null } }, attributes: ['routeId'], raw: true })
  return [...new Set([...own.map((r) => r.id), ...used.map((b) => b.routeId)])]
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
    ],
    order: [['startTime', 'ASC']],
  })

  const staff = await User.findAll({
    where: { group_id: g.id, role: { [Op.in]: STAFF_ROLES } },
    attributes: PERSON,
    include: [{ model: BusStaff, as: 'busAssignments', attributes: ['id', 'busId'] }],
    order: [['role', 'ASC'], ['full_name', 'ASC']],
  })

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
      buses: (t.buses || []).filter((b) => buses.some((fb) => fb.id === b.id)),
    })),
    staff: staff.map((u) => ({ ...u.toJSON(), busIds: (u.busAssignments || []).map((a) => a.busId), busAssignments: undefined })),
  })
}))

// ── fleet name ──────────────────────────────────────────────
router.patch('/group', withFleet(async (req, res) => {
  if (ownerOnly(req, res)) return
  const name = String(req.body?.name || '').trim()
  if (name.length < 2) return res.status(400).json({ message: 'Enter a fleet name.' })
  if (name !== req.fleet.name && (await Group.count({ where: { name } }))) {
    return res.status(409).json({ message: 'Another fleet already uses this name.' })
  }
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
  const routeId = req.body?.routeId || null
  if (!(await checkFleetRoute(req, routeId))) return res.status(400).json({ message: 'Route not found in your fleet.' })

  let busId = generateBusId(regNumber)
  if (await Bus.count({ where: { busId } })) busId = crypto.randomBytes(3).toString('hex').toUpperCase()

  const bus = await Bus.create({
    regNumber,
    displayName: String(req.body?.displayName || '').trim() || null,
    busType: String(req.body?.busType || '').trim() || 'Non-AC',
    simNumber: String(req.body?.simNumber || '').trim() || '-',
    contactName: req.user.full_name,
    contactNumber: req.user.phone || '-',
    groupId: req.fleet.id,
    routeId,
    busId,
    status: 'offline',
  })
  res.status(201).json({ bus })
}))

router.patch('/buses/:id', withFleet(async (req, res) => {
  if (ownerOnly(req, res)) return
  const bus = await fleetBus(req, req.params.id)
  if (!bus) return res.status(404).json({ message: 'Bus not found in your fleet.' })
  const b = req.body || {}
  if (b.routeId !== undefined) {
    if (!(await checkFleetRoute(req, b.routeId || null))) return res.status(400).json({ message: 'Route not found in your fleet.' })
    bus.routeId = b.routeId || null
  }
  if (b.displayName !== undefined) bus.displayName = String(b.displayName || '').trim() || null
  if (b.busType) bus.busType = String(b.busType).trim()
  if (b.simNumber) bus.simNumber = String(b.simNumber).trim()
  await bus.save()
  res.json({ bus })
}))

// ── routes & stops ──────────────────────────────────────────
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

// Stop search across the shared stop database (reuse existing stops before creating new ones)
router.get('/stops/search', withFleet(async (req, res) => {
  const q = String(req.query.q || '').trim()
  if (q.length < 2) return res.json({ stops: [] })
  // Stops from the shared Nool stop database. Names starting with the text come
  // first, then other matches; Malayalam names are searched too.
  const like = `%${q}%`
  const stops = await Stop.findAll({
    where: { [Op.or]: [{ name: { [Op.iLike]: like } }, { nameMl: { [Op.iLike]: like } }] },
    attributes: ['id', 'name', 'nameMl', 'latitude', 'longitude', 'district', 'state'],
    order: [
      [sequelize.literal(`CASE WHEN "Stop"."name" ILIKE ${sequelize.escape(`${q}%`)} THEN 0 ELSE 1 END`), 'ASC'],
      ['name', 'ASC'],
    ],
    limit: 25,
  })
  res.json({ stops })
}))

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
}))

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

// ── dashboard (owner / manager) ─────────────────────────────
// Days are India days (IST), so early-morning tickets count on the right date.
const IST_OFFSET_MS = 330 * 60 * 1000
const todayIST = () => new Date(Date.now() + IST_OFFSET_MS).toISOString().slice(0, 10)
const istRange = (d) => ({ start: new Date(`${d}T00:00:00.000+05:30`), end: new Date(`${d}T23:59:59.999+05:30`) })
const istDay = (ts) => new Date(new Date(ts).getTime() + IST_OFFSET_MS).toISOString().slice(0, 10)
const validDate = (d) => (/^\d{4}-\d{2}-\d{2}$/.test(String(d || '')) ? d : todayIST())
const num = (v) => parseFloat(v) || 0

router.get('/dashboard', withFleet(async (req, res) => {
  const date = validDate(req.query.date)
  const buses = await Bus.findAll({
    where: { groupId: req.fleet.id },
    include: [{ model: Route, as: 'route', attributes: ['id', 'name'] }],
    order: [['regNumber', 'ASC']],
  })
  const busIds = buses.map((b) => b.id)

  // 7-day window ending on the selected date (for the date picker)
  const days = []
  for (let i = 6; i >= 0; i--) {
    const d = new Date(`${date}T12:00:00+05:30`)
    d.setDate(d.getDate() - i)
    days.push(istDay(d))
  }
  const windowStart = istRange(days[0]).start
  const { start, end } = istRange(date)

  const [tickets, expenses] = busIds.length
    ? await Promise.all([
        Ticket.findAll({
          where: { busId: { [Op.in]: busIds }, paymentStatus: 'paid', issuedAt: { [Op.between]: [windowStart, end] } },
          attributes: ['busId', 'fareAmount', 'paymentMethod', 'passengerCount', 'issuedAt'],
          raw: true,
        }),
        Expense.findAll({
          where: { busId: { [Op.in]: busIds }, recordedAt: { [Op.between]: [windowStart, end] } },
          include: [{ model: User, as: 'recorder', attributes: ['id', 'full_name'] }],
          order: [['recordedAt', 'DESC']],
        }),
      ])
    : [[], []]

  const blank = () => ({ collection: 0, cash: 0, upi: 0, tickets: 0, passengers: 0, expenses: 0 })
  const perBus = Object.fromEntries(busIds.map((id) => [id, { ...blank(), lastTicketAt: null }]))
  const perDay = Object.fromEntries(days.map((d) => [d, blank()]))

  for (const t of tickets) {
    const day = istDay(t.issuedAt)
    const amt = num(t.fareAmount)
    const pd = perDay[day]
    if (pd) {
      pd.collection += amt
      pd[t.paymentMethod === 'upi' ? 'upi' : 'cash'] += amt
      pd.tickets += 1
      pd.passengers += t.passengerCount || 1
    }
    if (day === date) {
      const b = perBus[t.busId]
      b.collection += amt
      b[t.paymentMethod === 'upi' ? 'upi' : 'cash'] += amt
      b.tickets += 1
      b.passengers += t.passengerCount || 1
      if (!b.lastTicketAt || new Date(t.issuedAt) > new Date(b.lastTicketAt)) b.lastTicketAt = t.issuedAt
    }
  }
  const dayExpenses = []
  for (const e of expenses) {
    const day = istDay(e.recordedAt)
    if (perDay[day]) perDay[day].expenses += num(e.amount)
    if (day === date) {
      perBus[e.busId].expenses += num(e.amount)
      dayExpenses.push(e)
    }
  }

  const totals = perDay[date]
  const regById = Object.fromEntries(buses.map((b) => [b.id, b.regNumber]))
  const ACTIVE_MS = 45 * 60 * 1000

  res.json({
    date,
    today: todayIST(),
    group: { id: req.fleet.id, name: req.fleet.name },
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
  const date = validDate(req.query.date)
  const { start, end } = istRange(date)
  const tickets = await Ticket.findAll({
    where: { busId: bus.id, issuedAt: { [Op.between]: [start, end] } },
    include: [
      { model: Stop, as: 'fromStop', attributes: ['id', 'name'] },
      { model: Stop, as: 'toStop', attributes: ['id', 'name'] },
      { model: User, as: 'issuer', attributes: ['id', 'full_name'] },
    ],
    order: [['issuedAt', 'DESC']],
    limit: 500,
  })
  res.json({
    date,
    bus: { id: bus.id, regNumber: bus.regNumber, displayName: bus.displayName },
    tickets: tickets.map((t) => ({
      id: t.id,
      ticketCode: t.ticketCode,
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
const EXPENSE_CATEGORIES = ['fuel', 'maintenance', 'batta', 'toll', 'other']
router.post('/expenses', withFleet(async (req, res) => {
  const bus = await fleetBus(req, req.body?.busId)
  if (!bus) return res.status(404).json({ message: 'Choose a bus from your fleet.' })
  const amount = num(req.body?.amount)
  if (!(amount > 0)) return res.status(400).json({ message: 'Enter an amount.' })
  const category = EXPENSE_CATEGORIES.includes(req.body?.category) ? req.body.category : 'other'
  const expense = await Expense.create({
    busId: bus.id,
    tripId: null,
    category,
    amount,
    notes: String(req.body?.notes || '').trim() || null,
    recordedBy: req.user.id,
    recordedAt: new Date(),
  })
  res.status(201).json({ expense })
}))

export default router
