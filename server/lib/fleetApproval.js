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
 */
import crypto from 'crypto'
import jwt from 'jsonwebtoken'
import { QueryTypes } from 'sequelize'
import { sequelize, Bus, Schedule, User } from '../models/index.js'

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

/** Approve an owner's fleet. Also brings back routes hidden when it expired. */
export async function approveOwner(groupId, reviewerId) {
  const [g] = await q('SELECT id, approval_status FROM groups WHERE id = :id', { id: groupId })
  if (!g) return { ok: false, message: 'Fleet not found.' }
  const t = await sequelize.transaction()
  try {
    await sequelize.query(
      "UPDATE groups SET approval_status = 'approved', approved_at = NOW(), approved_by = :by, expired_at = NULL WHERE id = :id",
      { replacements: { id: groupId, by: reviewerId || null }, transaction: t }
    )
    const [, meta] = await sequelize.query(
      "UPDATE routes SET status = 'active', hidden_at = NULL WHERE group_id = :id AND hidden_at IS NOT NULL",
      { replacements: { id: groupId }, transaction: t }
    )
    await t.commit()
    return { ok: true, restoredRoutes: meta?.rowCount || 0 }
  } catch (e) {
    await t.rollback().catch(() => {})
    throw e
  }
}

/** Fleets still pending after 15 days → expired, their routes hidden (never deleted). */
export async function expireOldSignups() {
  try {
    const rows = await q(
      `SELECT id FROM groups WHERE approval_status = 'pending' AND created_at < NOW() - INTERVAL '${APPROVAL_DAYS} days'`
    )
    for (const { id } of rows) {
      const t = await sequelize.transaction()
      try {
        await sequelize.query("UPDATE groups SET approval_status = 'expired', expired_at = NOW() WHERE id = :id AND approval_status = 'pending'", { replacements: { id }, transaction: t })
        await sequelize.query(
          "UPDATE routes SET status = 'inactive', hidden_at = NOW() WHERE group_id = :id AND hidden_at IS NULL AND status = 'active'",
          { replacements: { id }, transaction: t }
        )
        await t.commit()
        console.log(`[approval] fleet ${id} not approved within ${APPROVAL_DAYS} days – expired, routes hidden`)
      } catch (e) {
        await t.rollback().catch(() => {})
        console.error('[approval] expire failed for', id, e.message)
      }
    }
  } catch (e) {
    if (!/approval_status/.test(e.message)) console.error('[approval] expiry check failed:', e.message)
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
