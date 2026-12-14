import express from 'express'
import { Op, fn, col } from 'sequelize'
import { User, Group, Bus, Route, Ticket } from '../models/index.js'
import { authenticate, requireRole } from '../middleware/auth.js'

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
        }
      }),
    })
  } catch (err) {
    console.error('Get owner error:', err)
    res.status(500).json({ message: 'Failed to fetch owner.' })
  }
})

export default router
