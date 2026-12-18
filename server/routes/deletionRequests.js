import express from 'express'
import { Op } from 'sequelize'
import {
  sequelize,
  User,
  Group,
  Bus,
  Schedule,
  ScheduleRoute,
  BusSchedule,
  BusStaff,
  Ticket,
  Expense,
  ShiftSummary,
  TripStopTime,
} from '../models/index.js'
import { authenticate, requireRole } from '../middleware/auth.js'

/**
 * Deletion requests — superadmin only.
 * When an owner deletes a bus or trip in the mobile app it is only marked (deleted_at) and hidden.
 * Here superadmin can RESTORE it (back in the app) or CONFIRM (deleted for good).
 *
 *   GET  /api/deletion-requests
 *   POST /api/deletion-requests/buses/:id/restore
 *   POST /api/deletion-requests/buses/:id/confirm   (also deletes its tickets, expenses and shift summaries)
 *   POST /api/deletion-requests/trips/:id/restore
 *   POST /api/deletion-requests/trips/:id/confirm   (also deletes its tickets)
 */
const router = express.Router()
router.use(authenticate, requireRole('superadmin'))

const PERSON = ['id', 'full_name', 'phone']

router.get('/', async (req, res) => {
  try {
    const buses = await Bus.unscoped().findAll({
      where: { deletedAt: { [Op.ne]: null } },
      include: [{ model: Group, as: 'group', attributes: ['id', 'name'] }],
      order: [['deletedAt', 'DESC']],
    })
    const trips = await Schedule.unscoped().findAll({
      where: { deletedAt: { [Op.ne]: null } },
      order: [['deletedAt', 'DESC']],
    })
    const userIds = [...new Set([...buses, ...trips].map((x) => x.deletedBy).filter(Boolean))]
    const users = userIds.length ? await User.findAll({ where: { id: { [Op.in]: userIds } }, attributes: PERSON }) : []
    const userById = Object.fromEntries(users.map((u) => [u.id, { id: u.id, name: u.full_name, phone: u.phone }]))
    const groupIds = [...new Set(trips.map((t) => t.groupId).filter(Boolean))]
    const groups = groupIds.length ? await Group.findAll({ where: { id: { [Op.in]: groupIds } }, attributes: ['id', 'name'] }) : []
    const groupById = Object.fromEntries(groups.map((g) => [g.id, g.name]))

    const busRows = []
    for (const b of buses) {
      const [tickets, expenses, shifts] = await Promise.all([
        Ticket.count({ where: { busId: b.id } }),
        Expense.unscoped().count({ where: { busId: b.id } }),
        ShiftSummary.count({ where: { busId: b.id } }),
      ])
      busRows.push({
        id: b.id,
        regNumber: b.regNumber,
        displayName: b.displayName,
        busId: b.busId,
        group: b.group ? { id: b.group.id, name: b.group.name } : null,
        deletedAt: b.deletedAt,
        deletedBy: userById[b.deletedBy] || null,
        records: { tickets, expenses, shifts },
      })
    }
    const tripRows = []
    for (const t of trips) {
      tripRows.push({
        id: t.id,
        name: t.name,
        startTime: t.startTime,
        endTime: t.endTime,
        group: t.groupId ? { id: t.groupId, name: groupById[t.groupId] || null } : null,
        deletedAt: t.deletedAt,
        deletedBy: userById[t.deletedBy] || null,
        records: { tickets: await Ticket.count({ where: { tripId: t.id } }) },
      })
    }
    res.json({ buses: busRows, trips: tripRows })
  } catch (err) {
    console.error('Deletion requests list error:', err)
    res.status(500).json({ message: 'Could not load deletion requests.' })
  }
})

router.post('/buses/:id/restore', async (req, res) => {
  const bus = await Bus.unscoped().findOne({ where: { id: req.params.id, deletedAt: { [Op.ne]: null } } })
  if (!bus) return res.status(404).json({ message: 'Deletion request not found.' })
  await bus.update({ deletedAt: null, deletedBy: null, isActive: true })
  res.json({ ok: true })
})

router.post('/buses/:id/confirm', async (req, res) => {
  const bus = await Bus.unscoped().findOne({ where: { id: req.params.id, deletedAt: { [Op.ne]: null } } })
  if (!bus) return res.status(404).json({ message: 'Deletion request not found.' })
  const t = await sequelize.transaction()
  try {
    // Trips that only this bus runs (and that belong to its fleet) go with it; shared trips just lose this bus
    const links = await BusSchedule.findAll({ where: { busId: bus.id }, transaction: t })
    for (const link of links) {
      const others = await BusSchedule.count({ where: { scheduleId: link.scheduleId, busId: { [Op.ne]: bus.id } }, transaction: t })
      const trip = await Schedule.unscoped().findByPk(link.scheduleId, { transaction: t })
      await link.destroy({ transaction: t })
      if (trip && !others && trip.groupId && trip.groupId === bus.groupId) {
        await deleteTrip(trip, t)
      }
    }
    await BusStaff.destroy({ where: { busId: bus.id }, transaction: t })
    await Ticket.destroy({ where: { busId: bus.id }, transaction: t })
    await Expense.unscoped().destroy({ where: { busId: bus.id }, transaction: t })
    await ShiftSummary.destroy({ where: { busId: bus.id }, transaction: t })
    await bus.destroy({ transaction: t })
    await t.commit()
    res.json({ ok: true })
  } catch (err) {
    await t.rollback().catch(() => {})
    console.error('Confirm bus deletion error:', err)
    res.status(500).json({ message: 'Could not delete the bus.' })
  }
})

router.post('/trips/:id/restore', async (req, res) => {
  const trip = await Schedule.unscoped().findOne({ where: { id: req.params.id, deletedAt: { [Op.ne]: null } } })
  if (!trip) return res.status(404).json({ message: 'Deletion request not found.' })
  await trip.update({ deletedAt: null, deletedBy: null })
  res.json({ ok: true })
})

router.post('/trips/:id/confirm', async (req, res) => {
  const trip = await Schedule.unscoped().findOne({ where: { id: req.params.id, deletedAt: { [Op.ne]: null } } })
  if (!trip) return res.status(404).json({ message: 'Deletion request not found.' })
  const t = await sequelize.transaction()
  try {
    await deleteTrip(trip, t)
    await t.commit()
    res.json({ ok: true })
  } catch (err) {
    await t.rollback().catch(() => {})
    console.error('Confirm trip deletion error:', err)
    res.status(500).json({ message: 'Could not delete the trip.' })
  }
})

async function deleteTrip(trip, transaction) {
  await Ticket.destroy({ where: { tripId: trip.id }, transaction })
  await Expense.unscoped().update({ tripId: null }, { where: { tripId: trip.id }, transaction })
  await TripStopTime.destroy({ where: { tripId: trip.id }, transaction })
  await ScheduleRoute.destroy({ where: { scheduleId: trip.id }, transaction })
  await BusSchedule.destroy({ where: { scheduleId: trip.id }, transaction })
  await trip.destroy({ transaction })
}

export default router
