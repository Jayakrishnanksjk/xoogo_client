import express from 'express'
import { Op, fn, col } from 'sequelize'
import { Group, User, Bus } from '../models/index.js'
import { authenticate } from '../middleware/auth.js'

/**
 * Website notifications (top-bar bell).
 *   GET /api/notifications   → { items: [...] }
 * Superadmin: new owners who signed up through the mobile app (last 60 days, newest first),
 * with how far they got (buses added). Everyone else gets an empty list for now.
 */
const router = express.Router()

router.get('/', authenticate, async (req, res) => {
  try {
    if (req.user.role !== 'superadmin') return res.json({ items: [] })

    const since = new Date(Date.now() - 60 * 24 * 3600 * 1000)
    const groups = await Group.findAll({
      where: { description: 'Created from the mobile app', createdAt: { [Op.gte]: since } },
      include: [{ model: User, as: 'owner', attributes: ['id', 'full_name', 'phone', 'status'] }],
      order: [['createdAt', 'DESC']],
      limit: 40,
    })
    const ids = groups.map((g) => g.id)
    const busCounts = ids.length
      ? await Bus.findAll({
          where: { groupId: { [Op.in]: ids } },
          attributes: ['groupId', [fn('COUNT', col('id')), 'n']],
          group: ['groupId'],
          raw: true,
        })
      : []
    const buses = Object.fromEntries(busCounts.map((r) => [r.groupId, Number(r.n) || 0]))

    res.json({
      items: groups.map((g) => ({
        id: `signup-${g.id}`,
        type: 'owner_signup',
        at: g.createdAt,
        groupId: g.id,
        fleetName: g.name,
        ownerId: g.owner?.id || g.ownerId || null,
        ownerName: g.owner?.full_name || 'New owner',
        phone: g.owner?.phone || null,
        buses: buses[g.id] || 0,
      })),
    })
  } catch (err) {
    console.error('Notifications error:', err)
    res.status(500).json({ message: 'Could not load notifications.' })
  }
})

export default router
