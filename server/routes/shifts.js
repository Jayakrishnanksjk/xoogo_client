import express from 'express'
import { Op } from 'sequelize'
import { ShiftSummary, Ticket, Expense } from '../models/index.js'
import { authenticate } from '../middleware/auth.js'

const router = express.Router()

async function computeShiftTotals(busId, date) {
  const start = new Date(`${date}T00:00:00.000Z`)
  const end = new Date(`${date}T23:59:59.999Z`)

  const tickets = await Ticket.findAll({
    where: { busId, paymentStatus: 'paid', issuedAt: { [Op.between]: [start, end] } },
  })
  const expenses = await Expense.findAll({
    where: { busId, recordedAt: { [Op.between]: [start, end] } },
  })

  let totalCollection = 0
  let upiTotal = 0
  let cashTotal = 0
  for (const tk of tickets) {
    const amt = parseFloat(tk.fareAmount) || 0
    totalCollection += amt
    if (tk.paymentMethod === 'upi') upiTotal += amt
    else cashTotal += amt
  }

  const totalExpenses = expenses.reduce((sum, e) => sum + (parseFloat(e.amount) || 0), 0)
  const netCashHandover = cashTotal - totalExpenses

  return {
    totalCollection,
    upiTotal,
    cashTotal,
    totalExpenses,
    netCashHandover,
    ticketsIssued: tickets.length,
  }
}

// GET /api/shifts/summary?busId=...&date=YYYY-MM-DD
router.get('/summary', authenticate, async (req, res) => {
  try {
    const { busId } = req.query
    const date = req.query.date || new Date().toISOString().slice(0, 10)
    if (!busId) return res.status(400).json({ message: 'busId is required.' })

    const existing = await ShiftSummary.findOne({ where: { busId, date } })
    const computed = await computeShiftTotals(busId, date)

    res.json({
      busId,
      date,
      ...computed,
      shift: existing || null,
    })
  } catch (err) {
    console.error('Get shift summary error:', err)
    res.status(500).json({ message: 'Failed to fetch shift summary.' })
  }
})

// POST /api/shifts/close
router.post('/close', authenticate, async (req, res) => {
  try {
    const { busId, conductorId } = req.body
    const date = req.body.date || new Date().toISOString().slice(0, 10)
    if (!busId) return res.status(400).json({ message: 'busId is required.' })

    const totals = await computeShiftTotals(busId, date)
    const [shift, created] = await ShiftSummary.findOrCreate({
      where: { busId, date },
      defaults: {
        busId,
        conductorId: conductorId || req.user.id,
        date,
        ...totals,
        closedAt: new Date(),
        status: 'closed',
      },
    })

    if (!created) {
      await shift.update({
        ...totals,
        conductorId: conductorId || shift.conductorId || req.user.id,
        closedAt: new Date(),
        status: 'closed',
      })
    }

    res.json({ shift })
  } catch (err) {
    console.error('Close shift error:', err)
    res.status(500).json({ message: 'Failed to close shift.' })
  }
})

export default router
