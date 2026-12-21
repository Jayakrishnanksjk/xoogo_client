/**
 * Owner approval and "changes wait for approval" for the mobile app.
 *
 * - A new owner who signs up in the app starts as 'pending'. Everything they set up works as usual,
 *   but superadmin has to approve the account within 15 days.
 * - Not approved within 15 days → 'expired': the owner can't use fleet setup any more and the fleet's
 *   routes are hidden (status 'inactive', hidden_at set). Nothing is deleted; approving later brings them back.
 * - Once approved, changes to buses, trips and stops from the app are stored as change requests and only
 *   take effect when superadmin approves them on the website (Approvals page).
 *
 * Approving a change replays the owner's original request against /api/mobile/fleet, so the same checks run
 * as if the owner had saved it right then. Requests saved together in one "Save" (same batch) are approved
 * or rejected together; a new bus saved together with its trips becomes one approval.
 *
 * Tables: groups.approval_status / approved_at / approved_by / expired_at, routes.hidden_at,
 * fleet_change_requests (scripts/migrateFleetApprovals.sql). If the migration hasn't run yet,
 * every fleet counts as approved-without-gate, so nothing breaks.
 *
 * New sign-ups live in the temporary `staging` tables (lib/dbContext.js, scripts/migrateStagingSchema.sql)
 * until approval; approveOwner() moves their rows into the main tables and removes the temporary copy.
 */
import crypto from 'crypto'
import jwt from 'jsonwebtoken'
import { QueryTypes } from 'sequelize'
import { sequelize, Bus, Schedule, User } from '../models/index.js'
import { stagingReady } from './dbContext.js'

export const APPROVAL_DAYS = 15
const DAY = 24 * 3600 * 1000
const q = (sql, replacements = {}, type = QueryTypes.SELECT) => sequelize.query(sql, { replacements, type })

/* ── account approval ───────────────────────────────────── */

/** { status: 'approved'|'pending'|'expired', since, daysLeft, gate } – gate=false when the migration is missing */
export async function approvalOf(group) {
  try {
    const [row] = await q('SELECT approval_status, approved_at, expired_at, created_at FROM groups WHERE id = :id', { id: group.id })
    const status = row?.approval_status || 'approved'
    const created = new Date(row?.created_at || group.createdAt || Date.now())
    const daysLeft = status === 'pending' ? Math.max(0, Math.ceil((created.getTime() + APPROVAL_DAYS * DAY - Date.now()) / DAY)) : null
    return { status, createdAt: created, approvedAt: row?.approved_at || null, expiredAt: row?.expired_at || null, daysLeft, gate: true }
  } catch {
    return { status: 'approved', daysLeft: null, gate: false }
  }
}

export async function markPending(groupId, transaction) {
  try {
    await sequelize.query("UPDATE groups SET approval_status = 'pending' WHERE id = :id", { replacements: { id: groupId }, transaction })
  } catch (e) {
    console.warn('[approval] could not mark the new fleet pending (run scripts/migrateFleetApprovals.sql):', e.message)
  }
}

// Temporary tables, in the order they are copied (parents first). [table, which ids pick its rows]
const STAGED = [
  ['groups', 'id', 'g'],
  ['users', 'group_id', 'g'],
  ['routes', 'id', 'routes'],
  ['route_stops', 'route_id', 'routes'],
  ['buses', 'id', 'buses'],
  ['trips', 'id', 'trips'],
  ['trip_routes', 'schedule_id', 'trips'],
  ['trip_stop_times', 'trip_id', 'trips'],
  ['bus_trips', 'bus_id', 'buses'],
  ['bus_staff', 'bus_id', 'buses'],
  ['tickets', 'bus_id', 'buses'],
  ['expenses', 'bus_id', 'buses'],
  ['shift_summaries', 'bus_id', 'buses'],
  ['fleet_bank_accounts', 'group_id', 'g'],
]

async function columnsOf(schema, table, transaction) {
  const rows = await sequelize.query(
    'SELECT column_name FROM information_schema.columns WHERE table_schema = :schema AND table_name = :table ORDER BY ordinal_position',
    { replacements: { schema, table }, type: QueryTypes.SELECT, transaction }
  )
  return rows.map((r) => r.column_name)
}

/**
 * Approve an owner.
 * Sign-up in the temporary tables → all its rows are copied into the main tables in one transaction,
 * then the temporary copy is removed. If anything clashes (e.g. a bus number that is already in Nool),
 * nothing is moved and the reason is returned.
 * Older fleets already in the main tables (pending/expired) are just marked approved; hidden routes come back.
 */
export async function approveOwner(groupId, reviewerId) {
  const staged = (await stagingReady(sequelize))
    ? (await q('SELECT id FROM staging.groups WHERE id = :id', { id: groupId })).length > 0
    : false
  if (!staged) {
    const [g] = await q('SELECT id FROM groups WHERE id = :id', { id: groupId })
    if (!g) return { ok: false, message: 'Fleet not found.' }
  }

  const t = await sequelize.transaction()
  try {
    let moved = null
    if (staged) {
      const one = async (sql, rep = {}) => sequelize.query(sql, { replacements: rep, type: QueryTypes.SELECT, transaction: t })
      const ids = { g: [groupId] }
      ids.routes = (await one('SELECT id FROM staging.routes WHERE group_id = :g', { g: groupId })).map((r) => r.id)
      ids.buses = (await one('SELECT id FROM staging.buses WHERE group_id = :g', { g: groupId })).map((r) => r.id)
      ids.trips = (
        await one(
          `SELECT id FROM staging.trips WHERE group_id = :g
           UNION SELECT schedule_id AS id FROM staging.bus_trips WHERE bus_id IN (SELECT id FROM staging.buses WHERE group_id = :g)`,
          { g: groupId }
        )
      ).map((r) => r.id)

      // clear messages for the clashes we can foresee
      const clash = await one(
        'SELECT s.reg_number FROM staging.buses s JOIN public.buses p ON p.reg_number = s.reg_number WHERE s.group_id = :g',
        { g: groupId }
      )
      if (clash.length) {
        await t.rollback()
        return {
          ok: false,
          message: `Bus ${clash.map((c) => c.reg_number).join(', ')} is already registered in Nool. Ask the owner to correct the registration number in the app, then approve again.`,
        }
      }

      moved = {}
      for (const [table, col, key] of STAGED) {
        if (!ids[key].length) continue
        const pub = await columnsOf('public', table, t)
        const stg = new Set(await columnsOf('staging', table, t))
        // groups.owner_id and users.group_id point at each other: the owner is linked after users are copied
        const cols = pub.filter((c) => stg.has(c) && !(table === 'groups' && c === 'owner_id')).map((c) => `"${c}"`).join(', ')
        const [, meta] = await sequelize.query(
          `INSERT INTO public."${table}" (${cols}) SELECT ${cols} FROM staging."${table}" WHERE "${col}" IN (:ids)`,
          { replacements: { ids: ids[key] }, transaction: t }
        )
        moved[table] = typeof meta === 'number' ? meta : meta?.rowCount ?? 0
        if (table === 'users') {
          await sequelize.query(
            'UPDATE public.groups p SET owner_id = s.owner_id FROM staging.groups s WHERE p.id = s.id AND s.id = :g',
            { replacements: { g: groupId }, transaction: t }
          )
        }
      }
      // the temporary copy is no longer needed: remove it (children first)
      for (const [table, col, key] of [...STAGED].reverse()) {
        if (!ids[key].length) continue
        await sequelize.query(`DELETE FROM staging."${table}" WHERE "${col}" IN (:ids)`, { replacements: { ids: ids[key] }, transaction: t })
      }
    }
    await sequelize.query(
      "UPDATE public.groups SET approval_status = 'approved', approved_at = NOW(), approved_by = :by, expired_at = NULL WHERE id = :id",
      { replacements: { id: groupId, by: reviewerId || null }, transaction: t }
    )
    // routes hidden when the sign-up expired come back
    await sequelize.query("UPDATE public.routes SET status = 'active', hidden_at = NULL WHERE group_id = :id AND hidden_at IS NOT NULL", {
      replacements: { id: groupId },
      transaction: t,
    })
    await t.commit()
    return { ok: true, moved }
  } catch (e) {
    await t.rollback().catch(() => {})
    console.error('[approval] approve owner failed:', e.message, e?.parent?.detail || '')
    return { ok: false, message: `Could not move this owner to the main data: ${String(e?.parent?.detail || e.message).replace(/\.$/, '')}. Nothing was changed.` }
  }
}

/** Sign-ups still pending after 15 days → expired, their routes hidden (never deleted). */
export async function expireOldSignups() {
  const schemas = ['public']
  if (await stagingReady(sequelize)) schemas.push('staging')
  for (const sc of schemas) {
    try {
      const rows = await q(`SELECT id FROM ${sc}.groups WHERE approval_status = 'pending' AND created_at < NOW() - INTERVAL '${APPROVAL_DAYS} days'`)
      for (const { id } of rows) {
        const t = await sequelize.transaction()
        try {
          await sequelize.query(`UPDATE ${sc}.groups SET approval_status = 'expired', expired_at = NOW() WHERE id = :id AND approval_status = 'pending'`, { replacements: { id }, transaction: t })
          await sequelize.query(`UPDATE ${sc}.routes SET status = 'inactive', hidden_at = NOW() WHERE group_id = :id AND hidden_at IS NULL AND status = 'active'`, {
            replacements: { id },
            transaction: t,
          })
          await t.commit()
          console.log(`[approval] fleet ${id} not approved within ${APPROVAL_DAYS} days – paused, routes hidden`)
        } catch (e) {
          await t.rollback().catch(() => {})
          console.error('[approval] expire failed for', id, e.message)
        }
      }
    } catch (e) {
      if (!/approval_status/.test(e.message)) console.error('[approval] expiry check failed:', e.message)
    }
  }
}

/* ── change requests ────────────────────────────────────── */

const PLACEHOLDER = 'pending-'
const hmac = (id) => crypto.createHmac('sha256', String(process.env.JWT_SECRET || '')).update(`apply:${id}`).digest('hex')
const t12 = (v) => {
  if (!v) return '—'
  const [h, m] = String(v).split(':').map(Number)
  return `${String(((h + 11) % 12) + 1).padStart(2, '0')}:${String(m || 0).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`
}

/** Is this request the website replaying an approved change? */
export function isApplying(req) {
  const h = String(req.headers['x-nool-apply'] || '')
  const [id, sig] = h.split('.')
  return Boolean(id && sig && sig.length === 64 && crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(hmac(id))))
}

/** Should this owner request wait for approval? */
export async function mustQueue(req) {
  if (isApplying(req)) return false
  const a = req.approval || (await approvalOf(req.fleet))
  return a.gate && a.status === 'approved'
}

// A short, human description of what the request changes (shown in the app and on the website)
async function describe(kind, req) {
  const b = req.body || {}
  const id = req.params?.id
  const bus = id && kind.startsWith('bus') && !String(id).startsWith(PLACEHOLDER) ? await Bus.findByPk(id) : null
  const trip = id && kind.startsWith('trip') && !String(id).startsWith(PLACEHOLDER) ? await Schedule.findByPk(id) : null
  const busLabel = (x) => (x ? `${x.regNumber}${x.displayName ? ` (${x.displayName})` : ''}` : 'bus')
  switch (kind) {
    case 'bus_new':
      return { type: 'bus', id: null, summary: `New bus ${b.regNumber || ''}${b.displayName ? ` (${b.displayName})` : ''}`.trim(), before: null }
    case 'bus_edit': {
      const lines = []
      const ch = (label, from, to) => {
        if (to !== undefined && String(from ?? '') !== String(to ?? '')) lines.push(`${label}: ${from || '—'} → ${to || '—'}`)
      }
      if (bus) {
        ch('Registration', bus.regNumber, b.regNumber !== undefined ? String(b.regNumber).trim().toUpperCase().replace(/\s+/g, '-') : undefined)
        ch('Name', bus.displayName, b.displayName)
        ch('Bus group', bus.busGroup, b.busGroup === req.fleet.name ? null : b.busGroup)
        ch('Type', bus.busType, b.busType)
        if (typeof b.isActive === 'boolean' && b.isActive !== (bus.isActive !== false)) lines.push(b.isActive ? 'Switch bus ON' : 'Switch bus OFF')
      }
      return {
        type: 'bus',
        id,
        summary: `${busLabel(bus)}: ${lines.length ? lines.join(' · ') : 'no visible change'}`,
        before: bus ? { regNumber: bus.regNumber, displayName: bus.displayName, busGroup: bus.busGroup, busType: bus.busType, isActive: bus.isActive } : null,
      }
    }
    case 'bus_delete':
      return { type: 'bus', id, summary: `Delete bus ${busLabel(bus)}`, before: null }
    case 'trip_new': {
      const n = (b.stopTimes || []).length
      return { type: 'trip', id: null, summary: `New trip ${b.name || ''} ${t12(b.startTime)}–${t12(b.endTime)}${n ? ` · ${n} stops` : ''}`.trim(), before: null }
    }
    case 'trip_edit': {
      const lines = []
      if (trip) {
        if (b.name !== undefined && b.name !== trip.name) lines.push(`Name: ${trip.name} → ${b.name}`)
        if (b.startTime !== undefined && String(b.startTime || '').slice(0, 5) !== String(trip.startTime || '').slice(0, 5)) lines.push(`Start: ${t12(trip.startTime)} → ${t12(b.startTime)}`)
        if (b.endTime !== undefined && String(b.endTime || '').slice(0, 5) !== String(trip.endTime || '').slice(0, 5)) lines.push(`End: ${t12(trip.endTime)} → ${t12(b.endTime)}`)
        if (b.status === 'inactive' && trip.status !== 'inactive') lines.push('Switch trip OFF')
        if (b.status === 'active' && trip.status === 'inactive') lines.push('Switch trip ON')
      }
      if (b.routeId) lines.push('Stops changed')
      else if (Array.isArray(b.stopTimes)) lines.push('Stop times')
      return {
        type: 'trip',
        id,
        summary: `Trip ${trip?.name || ''}: ${lines.length ? lines.join(' · ') : 'stop times'}`,
        before: trip ? { name: trip.name, startTime: trip.startTime, endTime: trip.endTime, status: trip.status } : null,
      }
    }
    case 'trip_delete':
      return { type: 'trip', id, summary: `Remove trip ${trip?.name || ''}${req.query?.busId ? ' from a bus' : ''}`, before: null }
    case 'trip_bus': {
      const bb = b.busId && !String(b.busId).startsWith(PLACEHOLDER) ? await Bus.findByPk(b.busId) : null
      return { type: 'trip', id, summary: `Run trip ${trip?.name || ''} on ${busLabel(bb)}`, before: null }
    }
    default:
      return { type: null, id: null, summary: kind, before: null }
  }
}

/** Store the request instead of applying it. Answers 202 with { pending: true, … } (+ a stand-in bus for a new bus). */
export async function queueChange(kind, req, res) {
  if (req.user.role !== 'partner') return res.status(403).json({ message: 'Only the fleet owner can change fleet setup.' })
  const id = crypto.randomUUID()
  const batch = String(req.headers['x-change-batch'] || '').slice(0, 64) || id
  const d = await describe(kind, req)
  const [{ n }] = await q('SELECT COUNT(*)::int AS n FROM fleet_change_requests WHERE batch_id = :batch', { batch })
  // the path inside /api/mobile/fleet, with the query string (e.g. ?busId= on a trip delete)
  const path = req.originalUrl.replace(/^\/api\/mobile\/fleet/, '') || '/'
  await q(
    `INSERT INTO fleet_change_requests (id, group_id, batch_id, seq, kind, method, path, body, target_type, target_id, summary, before, status, requested_by, created_at)
     VALUES (:id, :group, :batch, :seq, :kind, :method, :path, :body, :ttype, :tid, :summary, :before, 'pending', :by, NOW())`,
    {
      id,
      group: req.fleet.id,
      batch,
      seq: n + 1,
      kind,
      method: req.method,
      path,
      body: JSON.stringify(req.body || {}),
      ttype: d.type,
      tid: d.id ? String(d.id) : null,
      summary: d.summary.slice(0, 500),
      before: d.before ? JSON.stringify(d.before) : null,
      by: req.user.id,
    },
    QueryTypes.INSERT
  )
  const out = {
    pending: true,
    changeRequestId: id,
    message: 'Sent to Nool for approval. You’ll see this change once it’s approved.',
  }
  if (kind === 'bus_new') out.bus = { ...(req.body || {}), id: `${PLACEHOLDER}${id}`, pending: true }
  return res.status(202).json(out)
}

/** Waiting / recently refused changes of a fleet, for the app's "Waiting for approval" tags. */
export async function changesFor(groupId) {
  try {
    return await q(
      `SELECT id, batch_id AS "batchId", kind, target_type AS "targetType", target_id AS "targetId", summary, status, note, created_at AS "createdAt", reviewed_at AS "reviewedAt"
       FROM fleet_change_requests
       WHERE group_id = :g AND (status = 'pending' OR (status IN ('rejected','failed') AND reviewed_at > NOW() - INTERVAL '7 days'))
       ORDER BY created_at DESC LIMIT 100`,
      { g: groupId }
    )
  } catch {
    return []
  }
}

/** Approve a batch: replay each request (in order) as the owner. Stops at the first one that fails. */
export async function approveBatch(batchId, reviewerId) {
  const items = await q("SELECT * FROM fleet_change_requests WHERE batch_id = :b AND status = 'pending' ORDER BY seq ASC", { b: batchId })
  if (!items.length) return { ok: false, message: 'Nothing waiting in this change.' }
  const port = process.env.PORT || 5000
  const swaps = [] // [placeholder, real id]
  const results = []
  for (const it of items) {
    const owner = await User.findByPk(it.requested_by, { attributes: ['id', 'role', 'status'] })
    if (!owner || owner.status === 'inactive') {
      await mark(it.id, 'failed', reviewerId, 'The owner account is no longer active.')
      return { ok: false, message: 'The owner account is no longer active.', results }
    }
    let path = it.path
    let body = typeof it.body === 'string' ? it.body : JSON.stringify(it.body || {})
    for (const [from, to] of swaps) {
      path = path.split(from).join(to)
      body = body.split(from).join(to)
    }
    const token = jwt.sign({ id: owner.id, role: owner.role }, process.env.JWT_SECRET, { expiresIn: '5m' })
    let status = 0
    let data = null
    try {
      const r = await fetch(`http://127.0.0.1:${port}/api/mobile/fleet${path}`, {
        method: it.method,
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}`, 'x-nool-apply': `${it.id}.${hmac(it.id)}` },
        body: ['GET', 'HEAD'].includes(it.method) ? undefined : body,
      })
      status = r.status
      data = await r.json().catch(() => null)
    } catch (e) {
      data = { message: e.message }
    }
    if (status < 200 || status >= 300) {
      const msg = data?.message || `Failed (${status || 'no answer'})`
      await mark(it.id, 'failed', reviewerId, msg)
      results.push({ id: it.id, summary: it.summary, ok: false, message: msg })
      return { ok: false, message: `“${it.summary}” could not be applied: ${msg}`, results }
    }
    if (it.kind === 'bus_new' && data?.bus?.id) swaps.push([`${PLACEHOLDER}${it.id}`, data.bus.id])
    await mark(it.id, 'approved', reviewerId, null, data)
    results.push({ id: it.id, summary: it.summary, ok: true })
  }
  return { ok: true, results }
}

export async function rejectBatch(batchId, reviewerId, note) {
  const rows = await q(
    "UPDATE fleet_change_requests SET status = 'rejected', reviewed_by = :by, reviewed_at = NOW(), note = :note WHERE batch_id = :b AND status = 'pending' RETURNING id",
    { b: batchId, by: reviewerId || null, note: note ? String(note).slice(0, 500) : null },
    QueryTypes.SELECT
  )
  return { ok: rows.length > 0, count: rows.length }
}

async function mark(id, status, reviewerId, note, result) {
  await q(
    'UPDATE fleet_change_requests SET status = :status, reviewed_by = :by, reviewed_at = NOW(), note = :note, result = :result WHERE id = :id',
    { id, status, by: reviewerId || null, note: note || null, result: result ? JSON.stringify(result).slice(0, 20000) : null },
    QueryTypes.UPDATE
  )
}
