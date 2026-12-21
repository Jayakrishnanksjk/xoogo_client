import express from 'express'
import { Op, fn, col } from 'sequelize'
import { QueryTypes } from 'sequelize'
import { sequelize, Group, User, Bus } from '../models/index.js'
import { authenticate } from '../middleware/auth.js'
import { stagingReady } from '../lib/dbContext.js'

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

    // Changes from the app waiting for approval (one per save), see /approvals
    let changes = []
    try {
      changes = await sequelize.query(
        `SELECT c.batch_id AS "batchId", MIN(c.created_at) AS at, COUNT(*)::int AS n, MIN(c.summary) AS summary, MAX(g.name) AS "fleetName"
         FROM fleet_change_requests c LEFT JOIN groups g ON g.id = c.group_id
         WHERE c.status = 'pending' GROUP BY c.batch_id ORDER BY MIN(c.created_at) DESC LIMIT 40`,
        { type: QueryTypes.SELECT }
      )
    } catch {
      changes = [] // migration not run yet
    }

    // Owners who signed up and wait for approval (temporary tables)
    let waiting = []
    try {
      if (await stagingReady(sequelize)) {
        waiting = await sequelize.query(
          `SELECT g.id, g.name, g.created_at AS at, u.full_name AS "ownerName", u.phone,
                  (SELECT COUNT(*)::int FROM staging.buses b WHERE b.group_id = g.id) AS buses
           FROM staging.groups g LEFT JOIN staging.users u ON u.id = g.owner_id
           WHERE g.created_at >= :since ORDER BY g.created_at DESC LIMIT 40`,
          { replacements: { since }, type: QueryTypes.SELECT }
        )
      }
    } catch {
      waiting = []
    }

    res.json({
      items: [
        ...waiting.map((g) => ({
          id: `signup-${g.id}`,
          type: 'owner_signup',
          pending: true,
          at: g.at,
          groupId: g.id,
          fleetName: g.name,
          ownerId: null,
          ownerName: g.ownerName || 'New owner',
          phone: g.phone || null,
          buses: g.buses || 0,
        })),
        ...changes.map((c) => ({
          id: `change-${c.batchId}`,
          type: 'change_request',
          at: c.at,
          fleetName: c.fleetName,
          summary: c.summary,
          count: c.n,
        })),
        ...groups.map((g) => ({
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
      ].sort((a, b) => new Date(b.at) - new Date(a.at)),
    })
  } catch (err) {
    console.error('Notifications error:', err)
    res.status(500).json({ message: 'Could not load notifications.' })
  }
})

export default router
