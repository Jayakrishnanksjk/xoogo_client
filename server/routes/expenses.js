import express from 'express'
import { Op } from 'sequelize'
import { Expense, User, Bus } from '../models/index.js'
import { authenticate } from '../middleware/auth.js'

const router = express.Router()

// POST /api/expenses
router.post('/', authenticate, async (req, res) => {
  try {
    const { busId, tripId, category, amount, notes } = req.body
    if (!busId || amount == null) {
      return res.status(400).json({ message: 'busId and amount are required.' })
    }

    const expense = await Expense.create({
      busId,
      tripId: tripId || null,
      category: category || 'other',
      amount,
      notes: notes || null,
      recordedBy: req.user.id,
      recordedAt: new Date(),
    })

    res.status(201).json({ expense })
  } catch (err) {
    console.error('Create expense error:', err)
    res.status(500).json({ message: 'Failed to record expense.' })
  }
})

// GET /api/expenses?busId=...&date=YYYY-MM-DD
router.get('/', authenticate, async (req, res) => {
  try {
    const where = {}
    if (req.query.busId) where.busId = req.query.busId
    if (req.query.tripId) where.tripId = req.query.tripId
    if (req.query.date) {
      // an India day (IST), so evening expenses count on the right date
      const start = new Date(`${req.query.date}T00:00:00.000+05:30`)
      const end = new Date(`${req.query.date}T23:59:59.999+05:30`)
      where.recordedAt = { [Op.between]: [start, end] }
    }

    const expenses = await Expense.findAll({
      where,
      include: [{ model: User, as: 'recorder', attributes: ['id', 'full_name'] }],
      order: [['recordedAt', 'DESC']],
    })

    res.json({ expenses })
  } catch (err) {
    console.error('Get expenses error:', err)
    res.status(500).json({ message: 'Failed to fetch expenses.' })
  }
})

// DELETE /api/expenses/:id — hides the expense (kept in the database, see deleted_at).
// Allowed for: the person who recorded it, the fleet's owner/partner/manager, or superadmin.
router.delete('/:id', authenticate, async (req, res) => {
  try {
    const expense = await Expense.findByPk(req.params.id)
    if (!expense) return res.status(404).json({ message: 'Expense not found.' })
    const u = req.user
    let allowed = u.role === 'superadmin' || (expense.recordedBy && expense.recordedBy === u.id)
    if (!allowed && ['partner', 'manager', 'admin'].includes(u.role)) {
      const bus = await Bus.unscoped().findByPk(expense.busId, { attributes: ['id', 'groupId'] })
      allowed = Boolean(bus && u.group_id && bus.groupId === u.group_id)
    }
    if (!allowed) return res.status(403).json({ message: 'You can only delete expenses you added.' })
    await expense.update({ deletedAt: new Date(), deletedBy: u.id })
    res.json({ ok: true })
  } catch (err) {
    console.error('Delete expense error:', err)
    res.status(500).json({ message: 'Failed to delete expense.' })
  }
})

export default router
