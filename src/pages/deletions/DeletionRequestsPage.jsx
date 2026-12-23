import { useState, useEffect, useCallback } from 'react'
import AppLayout from '@/components/layout/AppLayout'
import { deletionRequestsApi } from '@/api'
import { Button, EmptyState, Modal } from '@/components/ui'
import { Trash2, RotateCcw, Bus, Route as RouteIcon, AlertTriangle, RefreshCw, Info } from 'lucide-react'

const when = (d) =>
  d ? new Date(d).toLocaleString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '—'
const time12 = (t) => {
  if (!t) return '—'
  const [h, m] = String(t).split(':').map(Number)
  return `${String(((h + 11) % 12) + 1).padStart(2, '0')}:${String(m).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`
}
const recordLine = (r = {}) => {
  const parts = []
  if (r.tickets) parts.push(`${r.tickets} ticket${r.tickets === 1 ? '' : 's'}`)
  if (r.expenses) parts.push(`${r.expenses} expense${r.expenses === 1 ? '' : 's'}`)
  if (r.shifts) parts.push(`${r.shifts} shift summar${r.shifts === 1 ? 'y' : 'ies'}`)
  return parts.join(', ')
}

/**
 * Superadmin: buses and trips that owners deleted in the mobile app.
 * They are hidden everywhere until confirmed (deleted for good) or restored.
 */
export default function DeletionRequestsPage() {
  const [data, setData] = useState({ buses: [], trips: [] })
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState(null)
  const [busy, setBusy] = useState(null)
  const [confirm, setConfirm] = useState(null) // { kind: 'buses'|'trips', item }

  const load = useCallback(async () => {
    setLoading(true)
    try {
      const res = await deletionRequestsApi.list()
      setData(res.data || { buses: [], trips: [] })
      setError(null)
    } catch (err) {
      setError(err?.response?.data?.message || 'Could not load deletion requests.')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    load()
  }, [load])

  const act = async (kind, item, action) => {
    setBusy(`${kind}-${item.id}`)
    try {
      await deletionRequestsApi[action](kind, item.id)
      await load()
    } catch (err) {
      setError(err?.response?.data?.message || 'That didn’t work. Please try again.')
    } finally {
      setBusy(null)
    }
  }

  const total = data.buses.length + data.trips.length

  return (
    <AppLayout title="Deletion requests" subtitle="Buses and trips that owners deleted in the mobile app">
      <div className="p-6 max-w-screen-xl space-y-5">
        <div className="bg-white rounded-xl shadow-card border border-slate-100 px-5 py-4 flex flex-wrap items-center gap-4">
          <div className="w-10 h-10 rounded-xl bg-amber-50 text-amber-600 flex items-center justify-center shrink-0">
            <Info size={18} />
          </div>
          <p className="flex-1 min-w-[260px] text-sm text-slate-600 leading-relaxed">
            These are hidden in the app and on the website. <span className="font-semibold text-slate-800">Restore</span> puts it back
            for the owner. <span className="font-semibold text-slate-800">Confirm delete</span> removes it for good, together with its
            records.
          </p>
          <div className="flex items-center gap-2">
            <span className="inline-flex items-center gap-1.5 rounded-full bg-slate-100 px-3 py-1 text-xs font-medium text-slate-600">
              <Bus size={13} /> {data.buses.length} bus{data.buses.length === 1 ? '' : 'es'}
            </span>
            <span className="inline-flex items-center gap-1.5 rounded-full bg-slate-100 px-3 py-1 text-xs font-medium text-slate-600">
              <RouteIcon size={13} /> {data.trips.length} trip{data.trips.length === 1 ? '' : 's'}
            </span>
            <Button variant="outline" size="sm" onClick={load} disabled={loading}>
              <RefreshCw className={loading ? 'animate-spin' : ''} />
              Refresh
            </Button>
          </div>
        </div>

        {error && (
          <div className="flex items-start gap-3 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
            <AlertTriangle size={16} className="mt-0.5 shrink-0" />
            <span className="flex-1">{error}</span>
          </div>
        )}

        {!loading && total === 0 && !error ? (
          <div className="bg-white border border-slate-100 rounded-xl shadow-card">
            <EmptyState icon={Trash2} title="No deletion requests" description="When an owner deletes a bus or trip in the app, it appears here." />
          </div>
        ) : null}

        {data.buses.length > 0 && (
          <section className="space-y-3">
            <h2 className="text-sm font-semibold text-slate-500 uppercase tracking-wide">Buses ({data.buses.length})</h2>
            {data.buses.map((b) => (
              <Row
                key={b.id}
                icon={Bus}
                title={`${b.regNumber}${b.displayName ? ` · ${b.displayName}` : ''}`}
                lines={[
                  `${b.group?.name || 'No fleet'} · Bus ID ${b.busId || '—'}`,
                  `Deleted ${when(b.deletedAt)}${b.deletedBy ? ` by ${b.deletedBy.name} (${b.deletedBy.phone || ''})` : ''}`,
                ]}
                records={recordLine(b.records)}
                busy={busy === `buses-${b.id}`}
                onRestore={() => act('buses', b, 'restore')}
                onConfirm={() => setConfirm({ kind: 'buses', item: b })}
              />
            ))}
          </section>
        )}

        {data.trips.length > 0 && (
          <section className="space-y-3">
            <h2 className="text-sm font-semibold text-slate-500 uppercase tracking-wide">Trips ({data.trips.length})</h2>
            {data.trips.map((t) => (
              <Row
                key={t.id}
                icon={RouteIcon}
                title={t.name}
                lines={[
                  `${t.group?.name || 'Shared trip'} · ${time12(t.startTime)} – ${time12(t.endTime)}`,
                  `Deleted ${when(t.deletedAt)}${t.deletedBy ? ` by ${t.deletedBy.name} (${t.deletedBy.phone || ''})` : ''}`,
                ]}
                records={recordLine(t.records)}
                busy={busy === `trips-${t.id}`}
                onRestore={() => act('trips', t, 'restore')}
                onConfirm={() => setConfirm({ kind: 'trips', item: t })}
              />
            ))}
          </section>
        )}
      </div>

      <Modal open={Boolean(confirm)} onClose={() => setConfirm(null)} title="Delete for good?" width="max-w-md">
        {confirm ? (
          <div className="space-y-4">
            <p className="text-sm text-slate-700">
              <b>{confirm.kind === 'buses' ? confirm.item.regNumber : confirm.item.name}</b> will be removed permanently. This can’t be
              undone.
            </p>
            {recordLine(confirm.item.records) ? (
              <div className="flex gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-800">
                <AlertTriangle size={16} className="mt-0.5 shrink-0" />
                <span>
                  This also deletes its <b>{recordLine(confirm.item.records)}</b>. Their money totals will disappear from all reports.
                  Restore it instead if those records should be kept.
                </span>
              </div>
            ) : (
              <p className="text-sm text-slate-500">It has no tickets or money records.</p>
            )}
            <div className="flex justify-end gap-2">
              <Button variant="secondary" onClick={() => setConfirm(null)}>
                Cancel
              </Button>
              <Button
                variant="destructive"
                onClick={() => {
                  const c = confirm
                  setConfirm(null)
                  act(c.kind, c.item, 'confirm')
                }}
              >
                <Trash2 />
                Delete for good
              </Button>
            </div>
          </div>
        ) : null}
      </Modal>
    </AppLayout>
  )
}

function Row({ icon: Icon, title, lines, records, busy, onRestore, onConfirm }) {
  return (
    <div className="bg-white border border-slate-200/70 rounded-xl shadow-card p-4 flex flex-wrap items-center gap-4">
      <div className="w-10 h-10 rounded-lg bg-red-50 text-red-600 flex items-center justify-center shrink-0">
        <Icon size={18} />
      </div>
      <div className="min-w-0 flex-1">
        <div className="font-semibold text-slate-900">{title}</div>
        {lines.map((l) => (
          <div key={l} className="text-xs text-slate-500 mt-0.5">
            {l}
          </div>
        ))}
        <div className={records ? 'text-xs text-amber-700 mt-1' : 'text-xs text-slate-400 mt-1'}>
          {records ? `Has ${records}` : 'No tickets or money records'}
        </div>
      </div>
      <div className="flex gap-2">
        <Button variant="outline" size="sm" onClick={onRestore} disabled={busy}>
          <RotateCcw />
          Restore
        </Button>
        <Button variant="destructive" size="sm" onClick={onConfirm} disabled={busy}>
          <Trash2 />
          Confirm delete
        </Button>
      </div>
    </div>
  )
}
