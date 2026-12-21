import express from 'express'
import { QueryTypes } from 'sequelize'
import { sequelize } from '../models/index.js'
import { authenticate, requireRole } from '../middleware/auth.js'
import { approveOwner, approveBatch, rejectBatch, APPROVAL_DAYS } from '../lib/fleetApproval.js'
import { stagingReady } from '../lib/dbContext.js'

/**
 * Approvals (superadmin) — /api/fleet-approvals
 *   GET  /                           owners waiting for approval (+ expired ones) and changes waiting from the app
 *   POST /owners/:groupId/approve    approve an owner's fleet (also brings back routes hidden when it expired)
 *   POST /changes/:batchId/approve   apply a change (all requests saved together)
 *   POST /changes/:batchId/reject    { note? } refuse it; nothing is changed
 */
const router = express.Router()
router.use(authenticate, requireRole('superadmin'))
const q = (sql, replacements = {}) => sequelize.query(sql, { replacements, type: QueryTypes.SELECT })

router.get('/', async (req, res) => {
  try {
    // New sign-ups wait in the temporary tables (schema "staging"); older ones may still be in the main tables
    const ownersIn = (sc) =>
      q(
        `SELECT g.id AS "groupId", g.name AS "fleetName", g.approval_status AS status, g.created_at AS "createdAt", g.expired_at AS "expiredAt",
                u.id AS "ownerId", u.full_name AS "ownerName", u.phone, ${sc === 'staging' ? 'true' : 'false'} AS temporary,
                (SELECT COUNT(*)::int FROM ${sc}.buses b WHERE b.group_id = g.id AND b.deleted_at IS NULL) AS buses,
                (SELECT COUNT(*)::int FROM ${sc}.routes r WHERE r.group_id = g.id) AS routes,
                (SELECT COUNT(*)::int FROM ${sc}.tickets t WHERE t.bus_id IN (SELECT id FROM ${sc}.buses WHERE group_id = g.id)) AS tickets
         FROM ${sc}.groups g LEFT JOIN ${sc}.users u ON u.id = g.owner_id
         WHERE g.approval_status IN ('pending', 'expired')
         ORDER BY g.approval_status ASC, g.created_at ASC`
      )
    const owners = [...((await stagingReady(sequelize)) ? await ownersIn('staging') : []), ...(await ownersIn('public'))]
    const days = APPROVAL_DAYS * 24 * 3600 * 1000
    const rows = await q(
      `SELECT c.id, c.batch_id AS "batchId", c.seq, c.kind, c.summary, c.before, c.created_at AS "createdAt",
              c.group_id AS "groupId", g.name AS "fleetName", u.full_name AS "ownerName", u.phone
       FROM fleet_change_requests c
       LEFT JOIN groups g ON g.id = c.group_id
       LEFT JOIN users u ON u.id = c.requested_by
       WHERE c.status = 'pending'
       ORDER BY c.created_at ASC, c.seq ASC`
    )
    const batches = new Map()
    for (const r of rows) {
      if (!batches.has(r.batchId)) {
        batches.set(r.batchId, { batchId: r.batchId, groupId: r.groupId, fleetName: r.fleetName, ownerName: r.ownerName, phone: r.phone, createdAt: r.createdAt, items: [] })
      }
      batches.get(r.batchId).items.push({ id: r.id, kind: r.kind, summary: r.summary, before: r.before })
    }
    const recent = await q(
      `SELECT c.batch_id AS "batchId", MIN(c.summary) AS summary, COUNT(*)::int AS items, MAX(c.status) AS status, MAX(c.note) AS note,
              MAX(c.reviewed_at) AS "reviewedAt", MAX(g.name) AS "fleetName"
       FROM fleet_change_requests c LEFT JOIN groups g ON g.id = c.group_id
       WHERE c.status <> 'pending' AND c.reviewed_at > NOW() - INTERVAL '14 days'
       GROUP BY c.batch_id ORDER BY MAX(c.reviewed_at) DESC LIMIT 30`
    )
    res.json({
      owners: owners.map((o) => ({
        ...o,
        daysLeft: o.status === 'pending' ? Math.max(0, Math.ceil((new Date(o.createdAt).getTime() + days - Date.now()) / 86400000)) : 0,
      })),
      changes: [...batches.values()],
      recent,
    })
  } catch (err) {
    if (/approval_status|fleet_change_requests/.test(err.message)) {
      return res.status(500).json({ message: 'Run scripts/migrateFleetApprovals.sql on the server first.' })
    }
    console.error('Approvals list error:', err)
    res.status(500).json({ message: 'Could not load approvals.' })
  }
})

router.post('/owners/:groupId/approve', async (req, res) => {
  try {
    const r = await approveOwner(req.params.groupId, req.user.id)
    if (!r.ok) return res.status(400).json({ message: r.message })
    res.json(r)
  } catch (err) {
    console.error('Approve owner error:', err)
    res.status(500).json({ message: 'Could not approve this owner.' })
  }
})

router.post('/changes/:batchId/approve', async (req, res) => {
  try {
    const r = await approveBatch(req.params.batchId, req.user.id)
    if (!r.ok) return res.status(400).json(r)
    res.json(r)
  } catch (err) {
    console.error('Approve change error:', err)
    res.status(500).json({ message: 'Could not apply this change.' })
  }
})

router.post('/changes/:batchId/reject', async (req, res) => {
  try {
    const r = await rejectBatch(req.params.batchId, req.user.id, req.body?.note)
    if (!r.ok) return res.status(404).json({ message: 'Nothing waiting in this change.' })
    res.json(r)
  } catch (err) {
    console.error('Reject change error:', err)
    res.status(500).json({ message: 'Could not refuse this change.' })
  }
})

export default router
