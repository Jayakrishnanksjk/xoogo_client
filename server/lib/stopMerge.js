import crypto from 'crypto'
import { QueryTypes } from 'sequelize'
import { sequelize } from '../models/index.js'
import { forgetStopIndex } from './stopNames.js'

/**
 * Merge duplicate stops into one — WITHOUT deleting anything.
 *  - Every row that points at a duplicate stop (route stops, trip stop times, tickets, …) is
 *    pointed at the kept stop instead. Tables are found from the database's own foreign keys,
 *    plus the known stop columns, so nothing is missed.
 *  - A row that can't move (e.g. a route that already lists the kept stop) stays as it is.
 *  - The duplicate stop row itself is kept, marked merged_into_id, and hidden from search.
 *  - Every moved row id is saved in stop_merges, so undoMerge() can put everything back.
 */

const KNOWN = [
  ['route_stops', 'stop_id'],
  ['trip_stop_times', 'stop_id'],
  ['tickets', 'from_stop_id'],
  ['tickets', 'to_stop_id'],
  ['bus_assignments', 'stop_id'],
  ['historical_etas', 'from_stop_id'],
  ['historical_etas', 'to_stop_id'],
  ['event_logs', 'stop_id'],
  ['event_logs', 'missed_stop_id'],
  ['event_logs', 'arrived_stop_id'],
]
const q = (id) => `"${String(id).replace(/"/g, '""')}"`

async function stopColumns(t) {
  const fks = await sequelize.query(
    `SELECT cl.relname AS "table", att.attname AS "column"
       FROM pg_constraint c
       JOIN pg_class cl ON cl.oid = c.conrelid
       JOIN pg_namespace ns ON ns.oid = cl.relnamespace
       JOIN pg_attribute att ON att.attrelid = c.conrelid AND att.attnum = ANY (c.conkey)
      WHERE c.contype = 'f' AND c.confrelid = 'stops'::regclass AND ns.nspname = 'public'`,
    { type: QueryTypes.SELECT, transaction: t }
  )
  const cols = await sequelize.query(
    `SELECT table_name AS "table", column_name AS "column", data_type AS "type"
       FROM information_schema.columns WHERE table_schema = 'public'`,
    { type: QueryTypes.SELECT, transaction: t }
  )
  const exists = new Map(cols.map((c) => [`${c.table}.${c.column}`, c.type]))
  const hasId = (table) => exists.has(`${table}.id`)
  const out = new Map()
  for (const { table, column } of [...fks, ...KNOWN.map(([table, column]) => ({ table, column }))]) {
    if (table === 'stops') continue
    if (!exists.has(`${table}.${column}`)) continue
    out.set(`${table}.${column}`, { table, column, hasId: hasId(table) })
  }
  return [...out.values()]
}

// Point rows of table.column from `from` to `to`. Returns { ids, count, skipped }.
async function moveRows(t, { table, column, hasId }, from, to, onlyIds = null) {
  const T = q(table), C = q(column)
  if (!hasId) {
    // no id column: move in one go (can't be undone row by row)
    await sequelize.query('SAVEPOINT mv', { transaction: t })
    try {
      const [, meta] = await sequelize.query(`UPDATE ${T} SET ${C} = :to WHERE ${C} = :from`, { replacements: { from, to }, transaction: t })
      await sequelize.query('RELEASE SAVEPOINT mv', { transaction: t })
      return { ids: null, count: meta?.rowCount ?? 0, skipped: [] }
    } catch {
      await sequelize.query('ROLLBACK TO SAVEPOINT mv', { transaction: t })
      return { ids: null, count: 0, skipped: ['(all rows — table has no id column)'] }
    }
  }
  const rows = await sequelize.query(
    `SELECT id FROM ${T} WHERE ${C} = :from${onlyIds ? ' AND id::text IN (:onlyIds)' : ''}`,
    { replacements: { from, onlyIds: onlyIds?.length ? onlyIds.map(String) : ['-'] }, type: QueryTypes.SELECT, transaction: t }
  )
  const all = rows.map((r) => String(r.id))
  if (!all.length) return { ids: [], count: 0, skipped: [] }
  // fast path: all at once
  await sequelize.query('SAVEPOINT mv', { transaction: t })
  try {
    await sequelize.query(`UPDATE ${T} SET ${C} = :to WHERE ${C} = :from AND id::text IN (:ids)`, {
      replacements: { from, to, ids: all },
      transaction: t,
    })
    await sequelize.query('RELEASE SAVEPOINT mv', { transaction: t })
    return { ids: all, count: all.length, skipped: [] }
  } catch {
    await sequelize.query('ROLLBACK TO SAVEPOINT mv', { transaction: t })
  }
  // slow path: one by one, leaving rows that clash (e.g. route already has the kept stop)
  const ids = []
  const skipped = []
  for (const id of all) {
    await sequelize.query('SAVEPOINT mv1', { transaction: t })
    try {
      await sequelize.query(`UPDATE ${T} SET ${C} = :to WHERE id::text = :id`, { replacements: { to, id }, transaction: t })
      await sequelize.query('RELEASE SAVEPOINT mv1', { transaction: t })
      ids.push(id)
    } catch {
      await sequelize.query('ROLLBACK TO SAVEPOINT mv1', { transaction: t })
      skipped.push(id)
    }
  }
  return { ids, count: ids.length, skipped }
}

export async function usageCounts(stopIds) {
  if (!stopIds.length) return {}
  const counts = Object.fromEntries(stopIds.map((id) => [id, { routes: 0, tripStops: 0, tickets: 0 }]))
  const add = async (sql, key) => {
    try {
      const rows = await sequelize.query(sql, { replacements: { ids: stopIds }, type: QueryTypes.SELECT })
      for (const r of rows) if (counts[r.id]) counts[r.id][key] += Number(r.n) || 0
    } catch (err) {
      console.error('stop usage count:', err.message)
    }
  }
  await add('SELECT stop_id AS id, COUNT(*) AS n FROM route_stops WHERE stop_id IN (:ids) GROUP BY stop_id', 'routes')
  await add('SELECT stop_id AS id, COUNT(*) AS n FROM trip_stop_times WHERE stop_id IN (:ids) GROUP BY stop_id', 'tripStops')
  await add(
    `SELECT id, SUM(n) AS n FROM (
       SELECT from_stop_id AS id, COUNT(*) AS n FROM tickets WHERE from_stop_id IN (:ids) GROUP BY from_stop_id
       UNION ALL
       SELECT to_stop_id AS id, COUNT(*) AS n FROM tickets WHERE to_stop_id IN (:ids) AND to_stop_id <> from_stop_id GROUP BY to_stop_id
     ) x GROUP BY id`,
    'tickets'
  )
  return counts
}

export async function mergeStops({ keepId, mergeIds, newName, userId }) {
  mergeIds = [...new Set((mergeIds || []).map(String))].filter((id) => id && id !== String(keepId))
  if (!keepId || !mergeIds.length) throw Object.assign(new Error('Choose the stop to keep and at least one stop to merge into it.'), { status: 400 })

  const t = await sequelize.transaction()
  try {
    const stops = await sequelize.query(
      'SELECT id, name, merged_into_id FROM stops WHERE id::text IN (:ids) FOR UPDATE',
      { replacements: { ids: [String(keepId), ...mergeIds] }, type: QueryTypes.SELECT, transaction: t }
    )
    const byId = new Map(stops.map((s) => [String(s.id), s]))
    const keep = byId.get(String(keepId))
    if (!keep) throw Object.assign(new Error('The stop to keep was not found.'), { status: 404 })
    if (keep.merged_into_id) throw Object.assign(new Error(`“${keep.name}” was itself merged into another stop.`), { status: 400 })
    for (const id of mergeIds) {
      const s = byId.get(id)
      if (!s) throw Object.assign(new Error('One of the stops to merge was not found.'), { status: 404 })
      if (s.merged_into_id) throw Object.assign(new Error(`“${s.name}” is already merged.`), { status: 400 })
    }

    const details = { keepName: keep.name, renamedTo: null, stops: {}, skipped: [] }
    const cleanName = String(newName || '').trim().replace(/\s+/g, ' ')
    if (cleanName && cleanName !== keep.name) {
      await sequelize.query('UPDATE stops SET name = :name, updated_at = NOW() WHERE id = :id', { replacements: { name: cleanName, id: keepId }, transaction: t })
      details.renamedTo = cleanName
    }

    const columns = await stopColumns(t)
    for (const id of mergeIds) {
      const moved = []
      for (const col of columns) {
        const r = await moveRows(t, col, id, String(keepId))
        if (r.count || r.skipped.length) moved.push({ table: col.table, column: col.column, ids: r.ids, count: r.count })
        if (r.skipped.length) details.skipped.push({ stopId: id, name: byId.get(id).name, table: col.table, column: col.column, ids: r.skipped })
      }
      details.stops[id] = { name: byId.get(id).name, moved }
      await sequelize.query('UPDATE stops SET merged_into_id = :keep, merged_at = NOW(), updated_at = NOW() WHERE id = :id', {
        replacements: { keep: keepId, id },
        transaction: t,
      })
    }

    const mergeId = crypto.randomUUID()
    await sequelize.query(
      'INSERT INTO stop_merges (id, keep_id, merged_ids, details, merged_by, created_at) VALUES (:id, :keep, :ids::jsonb, :details::jsonb, :by, NOW())',
      { replacements: { id: mergeId, keep: keepId, ids: JSON.stringify(mergeIds), details: JSON.stringify(details), by: userId || null }, transaction: t }
    )
    await t.commit()
    forgetStopIndex()
    return { id: mergeId, ...summarize(details) }
  } catch (err) {
    await t.rollback().catch(() => {})
    throw err
  }
}

export function summarize(details) {
  const total = {}
  for (const s of Object.values(details?.stops || {}))
    for (const m of s.moved) total[m.table] = (total[m.table] || 0) + (m.count || 0)
  return {
    moved: total,
    skipped: (details?.skipped || []).map((x) => ({ name: x.name, table: x.table, count: x.ids.length })),
    renamedTo: details?.renamedTo || null,
  }
}

export async function undoMerge({ mergeId, userId }) {
  const t = await sequelize.transaction()
  try {
    const [m] = await sequelize.query('SELECT * FROM stop_merges WHERE id = :id FOR UPDATE', {
      replacements: { id: mergeId },
      type: QueryTypes.SELECT,
      transaction: t,
    })
    if (!m) throw Object.assign(new Error('Merge not found.'), { status: 404 })
    if (m.undone_at) throw Object.assign(new Error('This merge was already undone.'), { status: 400 })
    const details = typeof m.details === 'string' ? JSON.parse(m.details) : m.details
    const keepId = String(m.keep_id)
    const columns = await stopColumns(t)
    const colInfo = new Map(columns.map((c) => [`${c.table}.${c.column}`, c]))
    const notBack = []
    for (const [stopId, info] of Object.entries(details.stops || {})) {
      for (const mv of info.moved) {
        if (!mv.ids || !mv.ids.length) continue // rows from tables without ids can't be told apart
        const col = colInfo.get(`${mv.table}.${mv.column}`) || { table: mv.table, column: mv.column, hasId: true }
        const r = await moveRows(t, col, keepId, stopId, mv.ids)
        if (r.skipped.length) notBack.push({ table: mv.table, count: r.skipped.length })
      }
      await sequelize.query('UPDATE stops SET merged_into_id = NULL, merged_at = NULL, updated_at = NOW() WHERE id = :id AND merged_into_id = :keep', {
        replacements: { id: stopId, keep: keepId },
        transaction: t,
      })
    }
    if (details.renamedTo) {
      await sequelize.query('UPDATE stops SET name = :old, updated_at = NOW() WHERE id = :id AND name = :renamed', {
        replacements: { old: details.keepName, id: keepId, renamed: details.renamedTo },
        transaction: t,
      })
    }
    await sequelize.query('UPDATE stop_merges SET undone_at = NOW(), undone_by = :by WHERE id = :id', {
      replacements: { id: mergeId, by: userId || null },
      transaction: t,
    })
    await t.commit()
    forgetStopIndex()
    return { ok: true, notBack }
  } catch (err) {
    await t.rollback().catch(() => {})
    throw err
  }
}
