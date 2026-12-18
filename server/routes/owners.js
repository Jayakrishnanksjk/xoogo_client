import express from 'express'
import { Op, fn, col } from 'sequelize'
import { User, Group, Bus, Route, Ticket, Schedule, ScheduleRoute, RouteStop } from '../models/index.js'
import { authenticate, requireRole } from '../middleware/auth.js'
import { sequelize } from '../models/index.js'
import { decryptAccount } from '../lib/bankCrypto.js'

/**
 * Owners (role = 'partner', shown as "Bus Owner") — superadmin-only, read-only.
 *
 * Structure used by the mobile app:
 *   Owner ──owns──▶ Group (groups.owner_id) ──▶ Buses (buses.group_id)
 *                                           └─▶ Managers / Drivers / Conductors (users.group_id)
 */
const router = express.Router()
router.use(authenticate, requireRole('superadmin'))

const PERSON_ATTRS = ['id', 'full_name', 'email', 'phone', 'role', 'status', 'last_login_at']
const STAFF_ROLES = ['manager', 'driver', 'conductor']

// Groups that belong to an owner: groups they own + the group they are a member of
async function groupsForOwner(owner) {
  const where = owner.group_id
    ? { [Op.or]: [{ ownerId: owner.id }, { id: owner.group_id }] }
    : { ownerId: owner.id }
  return Group.findAll({ where, order: [['name', 'ASC']] })
}

const todayRange = (date) => {
  const d = date || new Date().toISOString().slice(0, 10)
  return { date: d, start: new Date(`${d}T00:00:00.000Z`), end: new Date(`${d}T23:59:59.999Z`) }
}

// Per-bus collection for a day. Returns null if ticket data can't be read,
// so the rest of the owner page still works.
async function collectionByBus(busIds, date) {
  if (!busIds.length) return {}
  const { start, end } = todayRange(date)
  try {
    const rows = await Ticket.findAll({
      where: { busId: { [Op.in]: busIds }, paymentStatus: 'paid', issuedAt: { [Op.between]: [start, end] } },
      attributes: ['busId', 'paymentMethod', [fn('COUNT', col('id')), 'count'], [fn('SUM', col('fare_amount')), 'total']],
      group: [col('bus_id'), col('payment_method')],
      raw: true,
    })
    const out = {}
    for (const id of busIds) out[id] = { tickets: 0, total: 0, upi: 0, cash: 0 }
    for (const r of rows) {
      const o = out[r.busId]
      if (!o) continue
      const total = parseFloat(r.total) || 0
      o.tickets += parseInt(r.count, 10) || 0
      o.total += total
      if (r.paymentMethod === 'upi') o.upi += total
      else o.cash += total
    }
    return out
  } catch (err) {
    console.error('Owner collection lookup failed:', err.message)
    return null
  }
}

// GET /api/owners — all bus owners with a summary of what they manage
router.get('/', async (req, res) => {
  try {
    const owners = await User.findAll({
      where: { role: 'partner' },
      attributes: [...PERSON_ATTRS, 'group_id', 'createdAt'],
      order: [['full_name', 'ASC']],
    })

    const result = []
    for (const owner of owners) {
      const groups = await groupsForOwner(owner)
      const groupIds = groups.map((g) => g.id)
      const [busCount, staff] = groupIds.length
        ? await Promise.all([
            Bus.count({ where: { groupId: { [Op.in]: groupIds } } }),
            User.findAll({
              where: { group_id: { [Op.in]: groupIds }, role: { [Op.in]: STAFF_ROLES } },
              attributes: ['role'],
              raw: true,
            }),
          ])
        : [0, []]
      const counts = { manager: 0, driver: 0, conductor: 0 }
      for (const s of staff) counts[s.role] = (counts[s.role] || 0) + 1

      result.push({
        ...owner.toJSON(),
        groups: groups.map((g) => ({ id: g.id, name: g.name })),
        busCount,
        staffCounts: counts,
      })
    }

    res.json({ owners: result })
  } catch (err) {
    console.error('List owners error:', err)
    res.status(500).json({ message: 'Failed to fetch owners.' })
  }
})

// GET /api/owners/:id?date=YYYY-MM-DD — one owner with their groups, buses and people
// ── owner's bank account (superadmin only; team members are blocked in lib/adminRoles.js) ──
async function ownerGroupId(id) {
  const owner = await User.findOne({ where: { id, role: 'partner' }, attributes: ['id', 'group_id'] })
  return owner?.group_id || null
}
const BANK_Q = { type: 'SELECT' }

router.get('/:id/bank', async (req, res) => {
  try {
    const g = await ownerGroupId(req.params.id)
    if (!g) return res.status(404).json({ message: 'Owner not found.' })
    const rows = await sequelize.query(
      'SELECT id, holder_name, account_last4, ifsc, bank_name, status, created_at, unlocked_at FROM fleet_bank_accounts WHERE group_id = :g ORDER BY created_at DESC',
      { replacements: { g }, ...BANK_Q }
    )
    const show = (r) => ({ id: r.id, holderName: r.holder_name, last4: r.account_last4, ifsc: r.ifsc, bankName: r.bank_name, status: r.status, addedAt: r.created_at, unlockedAt: r.unlocked_at })
    res.json({ bank: rows.find((r) => r.status === 'active') ? show(rows.find((r) => r.status === 'active')) : null, history: rows.filter((r) => r.status !== 'active').map(show) })
  } catch (err) {
    console.error('Owner bank error:', err)
    res.status(500).json({ message: 'Could not load bank details.' })
  }
})

// Full account number, for paying the owner. Logged on the server.
router.get('/:id/bank/reveal', async (req, res) => {
  try {
    const g = await ownerGroupId(req.params.id)
    if (!g) return res.status(404).json({ message: 'Owner not found.' })
    const [row] = await sequelize.query(
      "SELECT id, account_enc FROM fleet_bank_accounts WHERE group_id = :g AND status = 'active' LIMIT 1",
      { replacements: { g }, ...BANK_Q }
    )
    if (!row) return res.status(404).json({ message: 'No bank account saved.' })
    console.log(`[bank] account ${row.id} revealed by ${req.user.id} at ${new Date().toISOString()}`)
    res.json({ accountNumber: decryptAccount(row.account_enc) })
  } catch (err) {
    console.error('Owner bank reveal error:', err.message)
    res.status(err.status || 500).json({ message: err.status ? err.message : 'Could not read the account number.' })
  }
})

// Let the owner enter new details: the current ones are kept, marked 'replaced'
router.post('/:id/bank/unlock', async (req, res) => {
  try {
    const g = await ownerGroupId(req.params.id)
    if (!g) return res.status(404).json({ message: 'Owner not found.' })
    const [, meta] = await sequelize.query(
      "UPDATE fleet_bank_accounts SET status = 'replaced', unlocked_by = :by, unlocked_at = NOW(), updated_at = NOW() WHERE group_id = :g AND status = 'active'",
      { replacements: { g, by: req.user.id } }
    )
    res.json({ ok: true, unlocked: meta?.rowCount || 0 })
  } catch (err) {
    console.error('Owner bank unlock error:', err)
    res.status(500).json({ message: 'Could not unlock.' })
  }
})

router.get('/:id', async (req, res) => {
  try {
    const owner = await User.findOne({
      where: { id: req.params.id, role: 'partner' },
      attributes: [...PERSON_ATTRS, 'group_id', 'createdAt'],
    })
    if (!owner) return res.status(404).json({ message: 'Owner not found.' })

    const groups = await groupsForOwner(owner)
    const groupIds = groups.map((g) => g.id)

    const [buses, people] = groupIds.length
      ? await Promise.all([
          Bus.findAll({
            where: { groupId: { [Op.in]: groupIds } },
            include: [
              { model: Route, as: 'route', attributes: ['id', 'name', 'code'] },
              { model: User, as: 'manager', attributes: ['id', 'full_name', 'phone'] },
            ],
            order: [['regNumber', 'ASC']],
          }),
          User.findAll({
            where: { group_id: { [Op.in]: groupIds }, role: { [Op.in]: STAFF_ROLES } },
            attributes: [...PERSON_ATTRS, 'group_id'],
            order: [['role', 'ASC'], ['full_name', 'ASC']],
          }),
        ])
      : [[], []]

    const { date } = todayRange(req.query.date)
    const collection = await collectionByBus(buses.map((b) => b.id), date)

    // Routes & trips per group: owned by the group, or used by its buses
    const routesByGroup = {}
    const tripsByGroup = {}
    for (const g of groups) {
      const gBuses = buses.filter((b) => b.groupId === g.id)
      const usedRouteIds = gBuses.map((b) => b.routeId).filter(Boolean)
      try {
        const routes = await Route.findAll({
          where: { [Op.or]: [{ groupId: g.id }, ...(usedRouteIds.length ? [{ id: { [Op.in]: usedRouteIds } }] : [])] },
          attributes: ['id', 'name', 'code', 'groupId'],
          order: [['name', 'ASC']],
        })
        const counts = routes.length
          ? await RouteStop.findAll({
              where: { routeId: { [Op.in]: routes.map((r) => r.id) } },
              attributes: ['routeId', [fn('COUNT', col('id')), 'n']],
              group: [col('route_id')],
              raw: true,
            })
          : []
        routesByGroup[g.id] = routes.map((r) => ({
          id: r.id,
          name: r.name,
          code: r.code,
          owned: r.groupId === g.id,
          stopCount: parseInt(counts.find((c) => c.routeId === r.id)?.n, 10) || 0,
        }))

        const trips = await Schedule.findAll({
          where: { groupId: g.id },
          attributes: ['id', 'name', 'startTime', 'endTime', 'status'],
          include: [
            { model: ScheduleRoute, as: 'scheduleRoutes', attributes: ['id'], include: [{ model: Route, as: 'route', attributes: ['id', 'name'] }] },
            { model: Bus, as: 'buses', attributes: ['id', 'regNumber'], through: { attributes: [] } },
          ],
          order: [['startTime', 'ASC']],
        })
        // plus trips assigned to the group's buses that aren't tagged to the group (admin-created)
        const tagged = new Set(trips.map((t) => t.id))
        const extra = gBuses.length
          ? await Schedule.findAll({
              attributes: ['id', 'name', 'startTime', 'endTime', 'status'],
              include: [
                { model: Bus, as: 'buses', attributes: ['id', 'regNumber'], through: { attributes: [] }, where: { groupId: g.id }, required: true },
                { model: ScheduleRoute, as: 'scheduleRoutes', attributes: ['id'], include: [{ model: Route, as: 'route', attributes: ['id', 'name'] }] },
              ],
            })
          : []
        tripsByGroup[g.id] = [...trips, ...extra.filter((t) => !tagged.has(t.id))].map((t) => ({
          id: t.id,
          name: t.name,
          startTime: t.startTime,
          endTime: t.endTime,
          status: t.status,
          route: t.scheduleRoutes?.[0]?.route || null,
          buses: t.buses || [],
        }))
      } catch (e) {
        console.error('Owner routes/trips lookup failed:', e.message)
        routesByGroup[g.id] = []
        tripsByGroup[g.id] = []
      }
    }

    res.json({
      owner,
      date,
      financeAvailable: collection !== null,
      groups: groups.map((g) => {
        const gBuses = buses.filter((b) => b.groupId === g.id)
        return {
          id: g.id,
          name: g.name,
          code: g.code,
          description: g.description,
          status: g.status,
          isOwned: g.ownerId === owner.id,
          buses: gBuses.map((b) => ({
            id: b.id,
            busId: b.busId,
            regNumber: b.regNumber,
            displayName: b.displayName,
            busType: b.busType,
            status: b.status,
            route: b.route,
            manager: b.manager,
            today: collection ? collection[b.id] : null,
          })),
          people: people.filter((p) => p.group_id === g.id),
          routes: routesByGroup[g.id] || [],
          trips: tripsByGroup[g.id] || [],
        }
      }),
    })
  } catch (err) {
    console.error('Get owner error:', err)
    res.status(500).json({ message: 'Failed to fetch owner.' })
  }
})

export default router
