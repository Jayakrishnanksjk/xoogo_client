import express from 'express'
import { Op, QueryTypes } from 'sequelize'
import { sequelize, Stop } from '../models/index.js'
import { authenticate, requireRole } from '../middleware/auth.js'
import { duplicateGroups, similarStops } from '../lib/stopNames.js'
import { mergeStops, undoMerge, usageCounts, summarize } from '../lib/stopMerge.js'

/**
 * Master data → Corrections (superadmin only).
 * Find stops that are the same place spelled differently, fix the spelling and merge them.
 * Nothing is deleted: merged stops are hidden and every merge can be undone.
 *
 *   GET  /api/stop-corrections/duplicates        possible duplicate groups
 *   GET  /api/stop-corrections/search?q=         find any stop (spelling-tolerant) to merge by hand
 *   POST /api/stop-corrections/merge             { keepId, mergeIds[], newName? }
 *   POST /api/stop-corrections/not-duplicates    { stopIds[] }  hide a group from the list
 *   GET  /api/stop-corrections/merges            merge history
 *   POST /api/stop-corrections/merges/:id/undo
 */
const router = express.Router()
router.use(authenticate, requireRole('superadmin'))

const fail = (res, err, what) => {
  if (err.status) return res.status(err.status).json({ message: err.message })
  console.error(`Stop corrections ${what}:`, err)
  res.status(500).json({ message: 'Internal server error.' })
}

const withUsage = async (stops) => {
  const counts = await usageCounts(stops.map((s) => s.id))
  return stops.map((s) => ({ ...s, usage: counts[s.id] || { routes: 0, tripStops: 0, tickets: 0 } }))
}

router.get('/duplicates', async (req, res) => {
  try {
    const ignoredRows = await sequelize.query('SELECT stop_a, stop_b FROM stop_not_duplicates', { type: QueryTypes.SELECT })
    const ignored = new Set(ignoredRows.map((r) => [String(r.stop_a), String(r.stop_b)].sort().join('|')))
    const groups = await duplicateGroups(ignored)
    const shown = groups.slice(0, 150)
    const counts = await usageCounts(shown.flatMap((g) => g.stops.map((s) => s.id)))
    res.json({
      total: groups.length,
      groups: shown.map((g) => ({
        ...g,
        stops: g.stops
          .map((s) => ({ ...s, usage: counts[s.id] || { routes: 0, tripStops: 0, tickets: 0 } }))
          // suggest keeping the most used stop
          .sort((a, b) => b.usage.routes + b.usage.tripStops + b.usage.tickets - (a.usage.routes + a.usage.tripStops + a.usage.tickets) || new Date(a.createdAt) - new Date(b.createdAt)),
      })),
    })
  } catch (err) {
    fail(res, err, 'duplicates')
  }
})

router.get('/search', async (req, res) => {
  try {
    const q = String(req.query.q || '').trim()
    if (q.length < 2) return res.json({ stops: [] })
    const direct = await Stop.findAll({
      where: { mergedIntoId: null, [Op.or]: [{ name: { [Op.iLike]: `%${q}%` } }, { nameMl: { [Op.iLike]: `%${q}%` } }] },
      attributes: ['id', 'name', 'nameMl', 'latitude', 'longitude', 'district', 'state', 'createdAt'],
      order: [['name', 'ASC']],
      limit: 30,
      raw: true,
    })
    const seen = new Set(direct.map((s) => s.id))
    const similar = (await similarStops(q, { limit: 15, exclude: seen })).map(({ skel, typos, ...s }) => ({ ...s, similar: true }))
    res.json({ stops: await withUsage([...direct, ...similar]) })
  } catch (err) {
    fail(res, err, 'search')
  }
})

router.post('/merge', async (req, res) => {
  try {
    const { keepId, mergeIds, newName } = req.body || {}
    res.json(await mergeStops({ keepId, mergeIds, newName, userId: req.user.id }))
  } catch (err) {
    fail(res, err, 'merge')
  }
})

router.post('/not-duplicates', async (req, res) => {
  try {
    const ids = [...new Set((req.body?.stopIds || []).map(String))]
    if (ids.length < 2) return res.status(400).json({ message: 'Pick at least two stops.' })
    for (let i = 0; i < ids.length; i++)
      for (let j = i + 1; j < ids.length; j++) {
        const [a, b] = [ids[i], ids[j]].sort()
        await sequelize.query(
          'INSERT INTO stop_not_duplicates (stop_a, stop_b, created_by, created_at) VALUES (:a, :b, :by, NOW()) ON CONFLICT DO NOTHING',
          { replacements: { a, b, by: req.user.id } }
        )
      }
    res.json({ ok: true })
  } catch (err) {
    fail(res, err, 'not-duplicates')
  }
})

router.get('/merges', async (req, res) => {
  try {
    const rows = await sequelize.query(
      `SELECT m.id, m.keep_id, m.merged_ids, m.details, m.created_at, m.undone_at,
              k.name AS keep_name, u.full_name AS by_name
         FROM stop_merges m
         LEFT JOIN stops k ON k.id = m.keep_id
         LEFT JOIN users u ON u.id = m.merged_by
        ORDER BY m.created_at DESC
        LIMIT 100`,
      { type: QueryTypes.SELECT }
    )
    res.json({
      merges: rows.map((m) => {
        const details = typeof m.details === 'string' ? JSON.parse(m.details) : m.details
        return {
          id: m.id,
          keepId: m.keep_id,
          keepName: m.keep_name,
          mergedNames: Object.values(details?.stops || {}).map((s) => s.name),
          by: m.by_name,
          createdAt: m.created_at,
          undoneAt: m.undone_at,
          ...summarize(details),
        }
      }),
    })
  } catch (err) {
    fail(res, err, 'history')
  }
})

router.post('/merges/:id/undo', async (req, res) => {
  try {
    res.json(await undoMerge({ mergeId: req.params.id, userId: req.user.id }))
  } catch (err) {
    fail(res, err, 'undo')
  }
})

export default router
