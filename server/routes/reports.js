import express from 'express'
import { Op } from 'sequelize'
import { Ticket, Stop } from '../models/index.js'
import { authenticate } from '../middleware/auth.js'

const router = express.Router()

// GET /api/reports/stop-to-stop?busId=...&fromStopId=...&toStopId=...&date=...
router.get('/stop-to-stop', authenticate, async (req, res) => {
  try {
    const { busId, fromStopId, toStopId, date } = req.query
    const where = { paymentStatus: 'paid' }
    if (busId) where.busId = busId
    if (fromStopId) where.fromStopId = fromStopId
    if (toStopId) where.toStopId = toStopId
    if (date) {
      const start = new Date(`${date}T00:00:00.000Z`)
      const end = new Date(`${date}T23:59:59.999Z`)
      where.issuedAt = { [Op.between]: [start, end] }
    }

    const tickets = await Ticket.findAll({
      where,
      include: [
        { model: Stop, as: 'fromStop', attributes: ['id', 'name', 'nameMl'] },
        { model: Stop, as: 'toStop', attributes: ['id', 'name', 'nameMl'] },
      ],
    })

    const grouped = new Map()
    for (const tk of tickets) {
      const key = `${tk.fromStopId}::${tk.toStopId}`
      if (!grouped.has(key)) {
        grouped.set(key, {
          fromStop: tk.fromStop,
          toStop: tk.toStop,
          ticketCount: 0,
          passengerCount: 0,
          totalCollection: 0,
        })
      }
      const entry = grouped.get(key)
      entry.ticketCount += 1
      entry.passengerCount += tk.passengerCount || 1
      entry.totalCollection += parseFloat(tk.fareAmount) || 0
    }

    res.json({ report: Array.from(grouped.values()) })
  } catch (err) {
    console.error('Stop-to-stop report error:', err)
    res.status(500).json({ message: 'Failed to generate stop-to-stop report.' })
  }
})

export default router
