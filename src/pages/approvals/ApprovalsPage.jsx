import { useState, useEffect, useCallback } from 'react'
import { Link } from 'react-router-dom'
import AppLayout from '@/components/layout/AppLayout'
import { approvalsApi } from '@/api'
import { Button, EmptyState, Modal } from '@/components/ui'
import { ClipboardCheck, Check, X, UserCheck, AlertTriangle, RefreshCw, Clock, Info } from 'lucide-react'

const when = (d) =>
  d ? new Date(d).toLocaleString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '—'
const errMsg = (err, fallback) => err?.response?.data?.message || fallback

/**
 * Superadmin: owners waiting for approval, and changes owners made in the app after approval.
 * A change only shows in the app once it is approved here.
 */
export default function ApprovalsPage() {
  const [data, setData] = useState({ owners: [], changes: [], recent: [] })
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState(null)
  const [busy, setBusy] = useState(null)
  const [rejecting, setRejecting] = useState(null) // batch
  const [note, setNote] = useState('')

  const load = useCallback(async () => {
    setLoading(true)
    try {
      const res = await approvalsApi.list()
      setData(res.data || { owners: [], changes: [], recent: [] })
      setError(null)
    } catch (err) {
      setError(errMsg(err, 'Could not load approvals.'))
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    load()
  }, [load])

  const run = async (key, fn) => {
    setBusy(key)
    try {
      await fn()
      await load()
    } catch (err) {
      setError(errMsg(err, 'That didn’t work. Please try again.'))
      await load()
    } finally {
      setBusy(null)
    }
  }

  const pendingOwners = data.owners.filter((o) => o.status === 'pending')
  const expiredOwners = data.owners.filter((o) => o.status === 'expired')
  const nothing = !loading && !error && !data.owners.length && !data.changes.length

  return (
    <AppLayout title="Approvals" subtitle="New owners and fleet changes from the mobile app">
      <div className="p-6 max-w-screen-xl space-y-5">
        <div className="bg-white rounded-xl shadow-card border border-slate-100 px-5 py-4 flex flex-wrap items-center gap-4">
          <div className="w-10 h-10 rounded-xl bg-blue-50 text-blue-600 flex items-center justify-center shrink-0">
            <Info size={18} />
          </div>
          <p className="flex-1 min-w-[260px] text-sm text-slate-600 leading-relaxed">
            New owners are kept in temporary storage until you approve them; approving moves their fleet, staff and tickets into the
            live data. Not approved within 15 days: their fleet is paused and its routes hidden (approving later brings them back).
            After approval, changes to buses, trips and stops only show in the app once you approve them here.
          </p>
          <Button variant="outline" size="sm" onClick={load} disabled={loading}>
            <RefreshCw className={loading ? 'animate-spin' : ''} />
            Refresh
          </Button>
        </div>

        {error && (
          <div className="flex items-start gap-3 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
            <AlertTriangle size={16} className="mt-0.5 shrink-0" />
            <span className="flex-1">{error}</span>
            <button className="text-red-500" onClick={() => setError(null)} aria-label="Close">
              <X size={14} />
            </button>
          </div>
        )}

        {nothing ? (
          <div className="bg-white border border-slate-100 rounded-xl shadow-card">
            <EmptyState icon={ClipboardCheck} title="Nothing to approve" description="New owners and their changes from the app appear here." />
          </div>
        ) : null}

        {pendingOwners.length > 0 && (
          <Section title={`Owners waiting for approval (${pendingOwners.length})`}>
            {pendingOwners.map((o) => (
              <OwnerRow key={o.groupId} o={o} busy={busy === `o-${o.groupId}`} onApprove={() => run(`o-${o.groupId}`, () => approvalsApi.approveOwner(o.groupId))} />
            ))}
          </Section>
        )}

        {data.changes.length > 0 && (
          <Section title={`Changes waiting (${data.changes.length})`}>
            {data.changes.map((c) => (
              <div key={c.batchId} className="bg-white border border-slate-200/70 rounded-xl shadow-card p-4">
                <div className="flex flex-wrap items-start gap-4">
                  <div className="w-10 h-10 rounded-lg bg-amber-50 text-amber-600 flex items-center justify-center shrink-0">
                    <ClipboardCheck size={18} />
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="font-semibold text-slate-900">{c.fleetName || 'Fleet'}</div>
                    <div className="text-xs text-slate-500 mt-0.5">
                      {c.ownerName || 'Owner'}
                      {c.phone ? ` · +91 ${c.phone}` : ''} · sent {when(c.createdAt)}
                    </div>
                    <ul className="mt-2 space-y-1">
                      {c.items.map((it) => (
                        <li key={it.id} className="text-sm text-slate-700 flex gap-2">
                          <span className="text-slate-400">•</span>
                          <span>{it.summary}</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                  <div className="flex gap-2">
                    <Button variant="outline" size="sm" disabled={busy === `c-${c.batchId}`} onClick={() => { setNote(''); setRejecting(c) }}>
                      <X />
                      Refuse
                    </Button>
                    <Button size="sm" disabled={busy === `c-${c.batchId}`} onClick={() => run(`c-${c.batchId}`, () => approvalsApi.approveChange(c.batchId))}>
                      <Check />
                      Approve
                    </Button>
                  </div>
                </div>
              </div>
            ))}
          </Section>
        )}

        {expiredOwners.length > 0 && (
          <Section title={`Not approved in time (${expiredOwners.length})`}>
            {expiredOwners.map((o) => (
              <OwnerRow key={o.groupId} o={o} expired busy={busy === `o-${o.groupId}`} onApprove={() => run(`o-${o.groupId}`, () => approvalsApi.approveOwner(o.groupId))} />
            ))}
          </Section>
        )}

        {data.recent?.length > 0 && (
          <Section title="Recently decided">
            <div className="bg-white border border-slate-200/70 rounded-xl shadow-card divide-y divide-slate-100">
              {data.recent.map((r) => (
                <div key={r.batchId} className="px-4 py-2.5 flex items-center gap-3 text-sm">
                  <span
                    className={
                      r.status === 'approved'
                        ? 'text-xs font-semibold rounded-full px-2 py-0.5 bg-green-50 text-green-700'
                        : r.status === 'failed'
                        ? 'text-xs font-semibold rounded-full px-2 py-0.5 bg-red-50 text-red-700'
                        : 'text-xs font-semibold rounded-full px-2 py-0.5 bg-slate-100 text-slate-600'
                    }
                  >
                    {r.status === 'approved' ? 'Approved' : r.status === 'failed' ? 'Failed' : 'Refused'}
                  </span>
                  <span className="flex-1 min-w-0 truncate text-slate-700">
                    {r.fleetName ? `${r.fleetName}: ` : ''}
                    {r.summary}
                    {r.items > 1 ? ` + ${r.items - 1} more` : ''}
                    {r.note ? <span className="text-slate-400"> · {r.note}</span> : null}
                  </span>
                  <span className="text-xs text-slate-400">{when(r.reviewedAt)}</span>
                </div>
              ))}
            </div>
          </Section>
        )}
      </div>

      <Modal open={Boolean(rejecting)} onClose={() => setRejecting(null)} title="Refuse this change?" width="max-w-md">
        {rejecting ? (
          <div className="space-y-4">
            <p className="text-sm text-slate-700">Nothing changes in the app. The owner sees that it wasn’t approved, with your note.</p>
            <textarea
              className="w-full rounded-lg border border-slate-200 p-2 text-sm"
              rows={3}
              placeholder="Note for the owner (optional), e.g. wrong stop order"
              value={note}
              onChange={(e) => setNote(e.target.value)}
            />
            <div className="flex justify-end gap-2">
              <Button variant="secondary" onClick={() => setRejecting(null)}>
                Cancel
              </Button>
              <Button
                variant="destructive"
                onClick={() => {
                  const c = rejecting
                  setRejecting(null)
                  run(`c-${c.batchId}`, () => approvalsApi.rejectChange(c.batchId, note.trim()))
                }}
              >
                <X />
                Refuse
              </Button>
            </div>
          </div>
        ) : null}
      </Modal>
    </AppLayout>
  )
}

function Section({ title, children }) {
  return (
    <section className="space-y-3">
      <h2 className="text-sm font-semibold text-slate-500 uppercase tracking-wide">{title}</h2>
      {children}
    </section>
  )
}

function OwnerRow({ o, expired, busy, onApprove }) {
  return (
    <div className="bg-white border border-slate-200/70 rounded-xl shadow-card p-4 flex flex-wrap items-center gap-4">
      <div className={`w-10 h-10 rounded-lg flex items-center justify-center shrink-0 ${expired ? 'bg-slate-100 text-slate-500' : 'bg-blue-50 text-blue-600'}`}>
        <UserCheck size={18} />
      </div>
      <div className="min-w-0 flex-1">
        <div className="font-semibold text-slate-900">
          {o.ownerId && !o.temporary ? (
            <Link to={`/users/owners/${o.ownerId}`} className="hover:underline">
              {o.ownerName || 'Owner'}
            </Link>
          ) : (
            o.ownerName || 'Owner'
          )}{' '}
          · {o.fleetName}
        </div>
        <div className="text-xs text-slate-500 mt-0.5">
          {o.phone ? `+91 ${o.phone} · ` : ''}signed up {when(o.createdAt)} · {o.buses} bus{o.buses === 1 ? '' : 'es'} · {o.routes} route
          {o.routes === 1 ? '' : 's'}
          {o.tickets ? ` · ${o.tickets} ticket${o.tickets === 1 ? '' : 's'}` : ''}
          {o.temporary ? ' · in temporary storage' : ''}
        </div>
        <div className={`text-xs mt-1 flex items-center gap-1 ${expired ? 'text-slate-500' : o.daysLeft <= 3 ? 'text-red-600' : 'text-amber-700'}`}>
          <Clock size={12} />
          {expired ? `Paused ${when(o.expiredAt)} – routes hidden until approved` : `${o.daysLeft} day${o.daysLeft === 1 ? '' : 's'} left to approve`}
        </div>
      </div>
      <Button size="sm" onClick={onApprove} disabled={busy}>
        <Check />
        {expired ? 'Approve and restore' : o.temporary ? 'Approve and move to live data' : 'Approve owner'}
      </Button>
    </div>
  )
}
