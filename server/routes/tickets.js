import express from 'express'
import crypto from 'crypto'
import { Ticket, Stop, Trip } from '../models/index.js'
import { authenticate } from '../middleware/auth.js'

const router = express.Router()

// POST /api/tickets
router.post('/', authenticate, async (req, res) => {
  try {
    const {
      tripId,
      busId,
      fromStopId,
      toStopId,
      fareAmount,
      passengerCount,
      passengerType,
      paymentMethod,
      paymentStatus,
      upiTxnRef,
      printRef,
    } = req.body

    if (!tripId || !busId || !fromStopId || !toStopId || fareAmount == null) {
      return res.status(400).json({ message: 'tripId, busId, fromStopId, toStopId, and fareAmount are required.' })
    }

    const ticketCode = `TK-${Date.now().toString(36).toUpperCase()}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`

    const ticket = await Ticket.create({
      ticketCode,
      tripId,
      busId,
      fromStopId,
      toStopId,
      fareAmount,
      passengerCount: passengerCount || 1,
      passengerType: passengerType || 'full',
      paymentMethod: paymentMethod || 'cash',
      paymentStatus: paymentStatus || 'paid',
      upiTxnRef: upiTxnRef || null,
      printRef: printRef ? String(printRef).slice(0, 64) : null,
      issuedBy: req.user.id,
      issuedAt: new Date(),
    })

    res.status(201).json({ ticket })
  } catch (err) {
    console.error('Create ticket error:', err)
    res.status(500).json({ message: 'Failed to issue ticket.' })
  }
})

// GET /api/tickets?tripId=...
router.get('/', authenticate, async (req, res) => {
  try {
    const where = {}
    if (req.query.tripId) where.tripId = req.query.tripId
    if (req.query.busId) where.busId = req.query.busId

    const tickets = await Ticket.findAll({
      where,
      include: [
        { model: Stop, as: 'fromStop', attributes: ['id', 'name', 'nameMl'] },
        { model: Stop, as: 'toStop', attributes: ['id', 'name', 'nameMl'] },
      ],
      order: [['issuedAt', 'DESC']],
    })

    res.json({ tickets })
  } catch (err) {
    console.error('Get tickets error:', err)
    res.status(500).json({ message: 'Failed to fetch tickets.' })
  }
})

// POST /api/tickets/verify
router.post('/verify', authenticate, async (req, res) => {
  try {
    const { ticketCode } = req.body
    if (!ticketCode) return res.status(400).json({ message: 'ticketCode is required.' })

    const ticket = await Ticket.findOne({
      where: { ticketCode },
      include: [
        { model: Stop, as: 'fromStop', attributes: ['id', 'name', 'nameMl'] },
        { model: Stop, as: 'toStop', attributes: ['id', 'name', 'nameMl'] },
        { model: Trip, as: 'trip', attributes: ['id', 'name', 'status'] },
      ],
    })

    if (!ticket) return res.status(404).json({ valid: false, message: 'Ticket not found.' })

    const alreadyScanned = Boolean(ticket.scannedAt)
    if (!alreadyScanned) {
      await ticket.update({ scannedAt: new Date() })
    }

    res.json({
      valid: ticket.paymentStatus === 'paid',
      alreadyScanned,
      ticket,
    })
  } catch (err) {
    console.error('Verify ticket error:', err)
    res.status(500).json({ message: 'Failed to verify ticket.' })
  }
})

export default router
