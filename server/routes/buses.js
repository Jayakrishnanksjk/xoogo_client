import express from 'express'
import { Op } from 'sequelize'
import { Bus, Group, Route, Schedule, BusSchedule, User, BusStaff, ScheduleRoute, TripStopTime, Stop } from '../models/index.js'
import { formatStops, routeInclude } from './routes.js'
import { authenticate } from '../middleware/auth.js'

export function generateBusId(regNumber) {
  let hash = 5381
  const str = String(regNumber).trim()
  for (let i = 0; i < str.length; i++) {
    hash = ((hash << 5) + hash) + str.charCodeAt(i)
    hash |= 0
  }
  return (hash >>> 0).toString(36).toUpperCase().padStart(6, '0').slice(0, 6)
}

// Safe, non-sensitive user fields for staff listings
const STAFF_ATTRS = ['id', 'full_name', 'email', 'phone', 'role', 'status']

const router = express.Router()

router.use(authenticate)

// GET /api/buses - Get all buses (tenant-isolated for non-superadmins)
router.get('/', async (req, res) => {
  try {
    const { group_id, route_id, status } = req.query
    const whereClause = {}

    if (req.user.role !== 'superadmin') {
      if (!req.user.group_id) {
        return res.json([])
      }
      whereClause.groupId = req.user.group_id
    } else if (group_id) {
      whereClause.groupId = group_id
    }

    if (route_id) whereClause.routeId = route_id
    if (status) whereClause.status = status

    const buses = await Bus.findAll({
      where: whereClause,
      include: [
        { model: Group, as: 'group', attributes: ['id', 'name'] },
        { model: Route, as: 'route', attributes: ['id', 'name'] },
        { model: Schedule, as: 'schedules', attributes: ['id', 'name'], through: { attributes: [] } }
      ],
      order: [['created_at', 'DESC']]
    })
    res.json(buses)
  } catch (error) {
    console.error('List buses error:', error)
    res.status(500).json({ message: 'Internal server error.' })
  }
})

// POST /api/buses - Create a new bus
router.post('/', async (req, res) => {
  try {
    const {
      regNumber,
      groupId,
      simNumber,
      busType,
      contactName,
      contactNumber,
      chassisNumber,
      model,
      routeId,
      busId,
    } = req.body

    const targetGroupId = req.user.role === 'superadmin' ? groupId : req.user.group_id
    if (!targetGroupId) {
      return res.status(403).json({ message: 'User is not assigned to any group.' })
    }

    if (req.user.role !== 'superadmin' && groupId && groupId !== req.user.group_id) {
      return res.status(403).json({ message: 'Cannot assign bus to another group.' })
    }

    if (!regNumber || !targetGroupId || !simNumber || !busType || !contactName || !contactNumber) {
      return res.status(400).json({ message: 'Required fields are missing.' })
    }

    const existing = await Bus.unscoped().findOne({ where: { regNumber } })
    if (existing) {
      return res.status(400).json({ message: 'A bus with this registration number already exists.' })
    }

    const group = await Group.findByPk(targetGroupId)
    if (!group) {
      return res.status(400).json({ message: 'Assigned group not found.' })
    }

    if (routeId) {
      const route = await Route.findByPk(routeId)
      if (!route) {
        return res.status(400).json({ message: 'Assigned route not found.' })
      }
    }

    const bus = await Bus.create({
      regNumber,
      groupId: targetGroupId,
      simNumber,
      busType,
      contactName,
      contactNumber,
      chassisNumber: chassisNumber || null,
      model: model || null,
      routeId: routeId || null,
      busId: busId || generateBusId(regNumber),
      status: 'offline',
    })

    const fullBus = await Bus.findByPk(bus.id, {
      include: [
        { model: Group, as: 'group', attributes: ['id', 'name'] },
        { model: Route, as: 'route', attributes: ['id', 'name'] },
      ]
    })

    res.status(201).json(fullBus)
  } catch (error) {
    console.error('Create bus error:', error)
    res.status(500).json({ message: 'Internal server error.' })
  }
})

// GET /api/buses/:id - Get a bus by ID
router.get('/:id', async (req, res) => {
  try {
    const bus = await Bus.findByPk(req.params.id, {
      include: [
        { model: Group, as: 'group', attributes: ['id', 'name'] },
        { model: Route, as: 'route', attributes: ['id', 'name'] },
        { model: Schedule, as: 'schedules', attributes: ['id', 'name', 'startTime', 'endTime', 'status'], through: { attributes: [] } },
        { model: User, as: 'manager', attributes: STAFF_ATTRS },
      ]
    })
    if (!bus) {
      return res.status(404).json({ message: 'Bus not found.' })
    }

    if (req.user.role !== 'superadmin' && bus.groupId !== req.user.group_id) {
      return res.status(403).json({ message: 'Access denied. You do not have permission to view this bus.' })
    }

    // Drivers / conductors / managers belonging to the bus's group.
    // (No per-bus staff assignment exists yet, so this is group-level.)
    let staff = []
    if (bus.groupId) {
      try {
        staff = await User.findAll({
          where: { group_id: bus.groupId, role: { [Op.in]: ['manager', 'driver', 'conductor'] } },
          attributes: STAFF_ATTRS,
          order: [['role', 'ASC'], ['full_name', 'ASC']],
        })
      } catch (staffErr) {
        console.error('Get bus staff error:', staffErr)
      }
    }

    // Staff assigned to this specific bus (owner fleet setup)
    let assignedStaff = []
    try {
      const links = await BusStaff.findAll({
        where: { busId: bus.id },
        include: [{ model: User, as: 'user', attributes: STAFF_ATTRS }],
      })
      assignedStaff = links.filter((l) => l.user).map((l) => l.user.toJSON())
    } catch (assignErr) {
      console.error('Get bus assigned staff error:', assignErr.message)
    }

    // First and last stop of each assigned trip (saved stop times, else the trip's route)
    const plainBus = bus.toJSON()
    try {
      const ids = (plainBus.schedules || []).map((s) => s.id)
      if (ids.length) {
        const trips = await Schedule.findAll({
          where: { id: { [Op.in]: ids } },
          attributes: ['id'],
          include: [
            { model: ScheduleRoute, as: 'scheduleRoutes', include: [{ model: Route, as: 'route', include: routeInclude() }] },
            { model: TripStopTime, as: 'stopTimes', include: [{ model: Stop, as: 'stop', attributes: ['id', 'name'] }] },
          ],
        })
        const ends = new Map()
        for (const t of trips) {
          const route = t.scheduleRoutes?.[0]?.route
          const routeStops = route ? (formatStops(route.toJSON()).stops || []).map((st) => st.name) : []
          let saved = (t.stopTimes || []).slice().sort((a, b) => a.sequenceOrder - b.sequenceOrder)
          if (routeStops.length) saved = saved.filter((x) => x.sequenceOrder <= routeStops.length)
          const names = (saved.length ? saved.map((x) => x.stop?.name) : routeStops).filter(Boolean)
          if (names.length) ends.set(t.id, { fromStop: names[0], toStop: names[names.length - 1] })
        }
        plainBus.schedules = plainBus.schedules.map((s) => ({ ...s, ...(ends.get(s.id) || {}) }))
      }
    } catch (endsErr) {
      console.error('Get bus trip stops error:', endsErr.message)
    }

    res.json({ ...plainBus, staff, assignedStaff })
  } catch (error) {
    console.error('Get bus error:', error)
    res.status(500).json({ message: 'Internal server error.' })
  }
})

// PATCH /api/buses/:id - Update a bus
router.patch('/:id', async (req, res) => {
  try {
    const bus = await Bus.findByPk(req.params.id)
    if (!bus) {
      return res.status(404).json({ message: 'Bus not found.' })
    }

    if (req.user.role !== 'superadmin' && bus.groupId !== req.user.group_id) {
      return res.status(403).json({ message: 'Access denied. You cannot modify a bus belonging to another group.' })
    }

    const {
      regNumber,
      groupId,
      simNumber,
      busType,
      contactName,
      contactNumber,
      chassisNumber,
      model,
      routeId,
      status,
      busId,
    } = req.body

    if (regNumber && regNumber !== bus.regNumber) {
      const existing = await Bus.unscoped().findOne({ where: { regNumber } })
      if (existing) {
        return res.status(400).json({ message: 'A bus with this registration number already exists.' })
      }
      bus.regNumber = regNumber
    }

    if (groupId) {
      if (req.user.role !== 'superadmin' && groupId !== req.user.group_id) {
        return res.status(403).json({ message: 'Cannot transfer bus to another group.' })
      }
      const group = await Group.findByPk(groupId)
      if (!group) {
        return res.status(400).json({ message: 'Assigned group not found.' })
      }
      bus.groupId = groupId
    }

    if (routeId) {
      const route = await Route.findByPk(routeId)
      if (!route) {
        return res.status(400).json({ message: 'Assigned route not found.' })
      }
      bus.routeId = routeId
    } else if (routeId === null) {
      bus.routeId = null
    }

    if (simNumber) bus.simNumber = simNumber
    if (busType) bus.busType = busType
    if (contactName) bus.contactName = contactName
    if (contactNumber) bus.contactNumber = contactNumber
    if (chassisNumber !== undefined) bus.chassisNumber = chassisNumber
    if (model !== undefined) bus.model = model
    if (status) bus.status = status
    if (busId !== undefined) bus.busId = busId

    await bus.save()

    const fullBus = await Bus.findByPk(bus.id, {
      include: [
        { model: Group, as: 'group', attributes: ['id', 'name'] },
        { model: Route, as: 'route', attributes: ['id', 'name'] },
        { model: Schedule, as: 'schedules', attributes: ['id', 'name'], through: { attributes: [] } }
      ]
    })

    res.json(fullBus)
  } catch (error) {
    console.error('Update bus error:', error)
    res.status(500).json({ message: 'Internal server error.' })
  }
})

// DELETE /api/buses/:id - Delete a bus
router.delete('/:id', async (req, res) => {
  try {
    const bus = await Bus.findByPk(req.params.id)
    if (!bus) {
      return res.status(404).json({ message: 'Bus not found.' })
    }

    if (req.user.role !== 'superadmin' && bus.groupId !== req.user.group_id) {
      return res.status(403).json({ message: 'Access denied. You cannot delete a bus belonging to another group.' })
    }

    await bus.destroy()
    res.json({ success: true, message: 'Bus deleted successfully.' })
  } catch (error) {
    console.error('Delete bus error:', error)
    res.status(500).json({ message: 'Internal server error.' })
  }
})

export default router
