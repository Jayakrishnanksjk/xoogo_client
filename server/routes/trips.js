import express from 'express'
import { Op } from 'sequelize'
import { Trip, Ticket, Bus, Route, User } from '../models/index.js'
import { authenticate } from '../middleware/auth.js'

const router = express.Router()

// POST /api/trips/start
router.post('/start', authenticate, async (req, res) => {
  try {
    const { busId, routeId, scheduleId, driverId, conductorId, tripNumber, tripLabel } = req.body
    if (!busId) return res.status(400).json({ message: 'busId is required.' })

    const bus = await Bus.findByPk(busId)
    if (!bus) return res.status(404).json({ message: 'Bus not found.' })

    // `Trip` is currently the unified schedules table (no live-run columns).
    // Until a trip-runs table exists, "starting" a trip returns the bus's
    // assigned trip so tickets can reference it. Nothing is written.
    if (!Trip.rawAttributes.busId || !Trip.rawAttributes.startedAt) {
      const assigned = await bus.getSchedules({
        attributes: ['id', 'name', 'startTime', 'endTime', 'status'],
        joinTableAttributes: [],
      })
      const pick = (scheduleId && assigned.find((t) => t.id === scheduleId)) || assigned[0]
      if (!pick) {
        return res.status(409).json({ message: 'No trip is assigned to this bus. Assign a trip in the admin panel.' })
      }
      return res.status(200).json({
        trip: {
          ...pick.toJSON(),
          busId: bus.id,
          routeId: routeId || bus.routeId || null,
          conductorId: conductorId || req.user.id,
          tripLabel: tripLabel || pick.name,
          startedAt: new Date(),
        },
        liveTracking: false,
      })
    }

    const existingLive = await Trip.findOne({ where: { busId, status: 'live' } })
    if (existingLive) {
      return res.status(409).json({ message: 'Bus already has a live trip.', trip: existingLive })
    }

    const trip = await Trip.create({
      busId,
      routeId: routeId || bus.routeId || null,
      scheduleId: scheduleId || null,
      driverId: driverId || null,
      conductorId: conductorId || req.user.id,
      status: 'live',
      startedAt: new Date(),
      tripNumber: tripNumber || null,
      tripLabel: tripLabel || null,
    })

    res.status(201).json({ trip })
  } catch (err) {
    console.error('Start trip error:', err)
    res.status(500).json({ message: 'Failed to start trip.' })
  }
})

// POST /api/trips/:id/end
router.post('/:id/end', authenticate, async (req, res) => {
  try {
    const trip = await Trip.findByPk(req.params.id)
    if (!trip) return res.status(404).json({ message: 'Trip not found.' })
    if (trip.status !== 'live') {
      return res.status(400).json({ message: `Trip is already ${trip.status}.` })
    }

    await trip.update({
      status: req.body.status === 'cancelled' ? 'cancelled' : 'completed',
      endedAt: new Date(),
    })

    res.json({ trip })
  } catch (err) {
    console.error('End trip error:', err)
    res.status(500).json({ message: 'Failed to end trip.' })
  }
})

// GET /api/trips/live
router.get('/live', authenticate, async (req, res) => {
  try {
    // `Trip` is currently the unified schedules table, which has no live-run
    // columns (bus_id, started_at, driver/conductor). Until a trip-runs table
    // exists, report "no live trips" instead of crashing with a 500.
    if (!Trip.rawAttributes.busId || !Trip.rawAttributes.startedAt) {
      return res.json({ trips: [], liveTracking: false })
    }

    const where = { status: 'live' }
    if (req.query.busId) where.busId = req.query.busId

    const trips = await Trip.findAll({
      where,
      include: [
        { model: Bus, as: 'bus', attributes: ['id', 'regNumber', 'displayName', 'busType'] },
        { model: Route, as: 'route', attributes: ['id', 'name', 'code'] },
        { model: User, as: 'driver', attributes: ['id', 'full_name', 'phone'] },
        { model: User, as: 'conductor', attributes: ['id', 'full_name', 'phone'] },
      ],
      order: [['startedAt', 'DESC']],
    })

    const tripIds = trips.map(t => t.id)
    const tickets = tripIds.length > 0
      ? await Ticket.findAll({ where: { tripId: { [Op.in]: tripIds }, paymentStatus: 'paid' } })
      : []

    const statsByTrip = new Map()
    for (const tk of tickets) {
      if (!statsByTrip.has(tk.tripId)) {
        statsByTrip.set(tk.tripId, {
          totalCollection: 0,
          ticketCount: 0,
          passengerCount: 0,
          upiTotal: 0,
          cashTotal: 0,
          passengerTypes: {},
        })
      }
      const st = statsByTrip.get(tk.tripId)
      const amt = parseFloat(tk.fareAmount) || 0
      st.totalCollection += amt
      st.ticketCount += 1
      st.passengerCount += tk.passengerCount || 1
      if (tk.paymentMethod === 'upi') st.upiTotal += amt
      else st.cashTotal += amt
      st.passengerTypes[tk.passengerType] = (st.passengerTypes[tk.passengerType] || 0) + (tk.passengerCount || 1)
    }

    const result = trips.map(t => ({
      ...t.toJSON(),
      stats: statsByTrip.get(t.id) || {
        totalCollection: 0,
        ticketCount: 0,
        passengerCount: 0,
        upiTotal: 0,
        cashTotal: 0,
        passengerTypes: {},
      },
    }))

    res.json({ trips: result })
  } catch (err) {
    console.error('Get live trips error:', err)
    res.status(500).json({ message: 'Failed to fetch live trips.' })
  }
})

export default router
