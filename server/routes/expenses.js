import express from 'express'
import { Op } from 'sequelize'
import { Expense, User } from '../models/index.js'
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
      const start = new Date(`${req.query.date}T00:00:00.000Z`)
      const end = new Date(`${req.query.date}T23:59:59.999Z`)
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

export default router
