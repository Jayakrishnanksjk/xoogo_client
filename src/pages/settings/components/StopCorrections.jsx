import { useCallback, useEffect, useMemo, useState } from 'react'
import { Combine, Search, History, RefreshCw, AlertTriangle, CheckCircle2, Undo2, MapPin, Sparkles } from 'lucide-react'
import clsx from 'clsx'
import { stopCorrectionsApi } from '@/api'
import { Button, EmptyState, Modal } from '@/components/ui'

/**
 * Master data → Corrections.
 * The same stop is often added twice with different spellings (Palarivattom / Palarivatom).
 * Pick the stop to keep, fix its spelling, and merge the others into it.
 * Routes, trip timetables and tickets move to the kept stop. Nothing is deleted, and
 * every merge can be undone from History.
 */

const errMsg = (err, fallback) => err?.response?.data?.message || fallback
const when = (d) =>
  d ? new Date(d).toLocaleString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '—'
const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`
const usageLine = (u = {}) => {
  const parts = []
  if (u.routes) parts.push(plural(u.routes, 'route'))
  if (u.tripStops) parts.push(plural(u.tripStops, 'trip stop'))
  if (u.tickets) parts.push(plural(u.tickets, 'ticket'))
  return parts.length ? parts.join(' · ') : 'Not used yet'
}
const TABLE_LABEL = {
  route_stops: 'route stops',
  trip_stop_times: 'trip stop times',
  tickets: 'ticket stops',
  bus_assignments: 'bus assignments',
  historical_etas: 'ETA records',
  event_logs: 'event logs',
}
const movedLine = (moved = {}) =>
  Object.entries(moved)
    .filter(([, n]) => n)
    .map(([t, n]) => `${n} ${TABLE_LABEL[t] || t.replace(/_/g, ' ')}`)
    .join(', ') || 'nothing linked yet'

export default function StopCorrections({ onChanged }) {
  const [view, setView] = useState('duplicates')
  const [count, setCount] = useState(null)
  const [notice, setNotice] = useState(null)

  const done = (msg) => {
    setNotice(msg)
    onChanged && onChanged()
  }

  return (
    <div className="flex-1 overflow-auto p-6">
      <div className="max-w-screen-lg space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="text-sm text-slate-600 max-w-2xl">
            Stops added with different spellings show up here. Choose the one to <b>keep</b>, correct its spelling, and merge the
            others into it. Routes, trip timetables and tickets move to the kept stop. <b>Nothing is deleted</b> — you can undo any
            merge from History.
          </p>
          <div className="inline-flex rounded-lg border border-slate-200 bg-white p-1 text-sm">
            {[
              { id: 'duplicates', label: `Possible duplicates${count != null ? ` (${count})` : ''}`, icon: Sparkles },
              { id: 'find', label: 'Find & merge', icon: Search },
              { id: 'history', label: 'History', icon: History },
            ].map((t) => (
              <button
                key={t.id}
                onClick={() => {
                  setView(t.id)
                  setNotice(null)
                }}
                className={clsx(
                  'flex items-center gap-1.5 rounded-md px-3 py-1.5 font-medium transition-colors',
                  view === t.id ? 'bg-slate-900 text-white' : 'text-slate-600 hover:bg-slate-100'
                )}
              >
                <t.icon size={14} />
                {t.label}
              </button>
            ))}
          </div>
        </div>

        {notice && (
          <div className="flex items-start gap-3 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800">
            <CheckCircle2 size={16} className="mt-0.5 shrink-0" />
            <span className="flex-1">{notice}</span>
            <button className="text-emerald-700/70 hover:text-emerald-900" onClick={() => setNotice(null)}>
              Dismiss
            </button>
          </div>
        )}

        {view === 'duplicates' && <Duplicates onCount={setCount} onDone={done} />}
        {view === 'find' && <FindAndMerge onDone={done} />}
        {view === 'history' && <MergeHistory onDone={done} />}
      </div>
    </div>
  )
}

function ErrorBox({ children }) {
  return (
    <div className="flex items-start gap-3 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
      <AlertTriangle size={16} className="mt-0.5 shrink-0" />
      <span className="flex-1">{children}</span>
    </div>
  )
}

function Skeleton({ rows = 3 }) {
  return (
    <div className="space-y-3">
      {Array.from({ length: rows }).map((_, i) => (
        <div key={i} className="h-36 rounded-xl border border-slate-200 bg-white animate-pulse" />
      ))}
    </div>
  )
}

/* ── possible duplicates ─────────────────────────────── */
function Duplicates({ onCount, onDone }) {
  const [groups, setGroups] = useState([])
  const [total, setTotal] = useState(0)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState(null)

  const load = useCallback(async () => {
    setLoading(true)
    try {
      const res = await stopCorrectionsApi.duplicates()
      setGroups(res.data?.groups || [])
      setTotal(res.data?.total || 0)
      onCount(res.data?.total || 0)
      setError(null)
    } catch (err) {
      setError(errMsg(err, 'Could not look for duplicate stops.'))
    } finally {
      setLoading(false)
    }
  }, [onCount])

  useEffect(() => {
    load()
  }, [load])

  const drop = (key, total) => {
    setGroups((g) => g.filter((x) => x.key !== key))
    setTotal(total)
    onCount(total)
  }

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <h3 className="text-sm font-semibold text-slate-500 uppercase tracking-wide">
          {loading ? 'Looking for duplicates…' : `${plural(total, 'group')} of similar stop names`}
          {!loading && total > groups.length ? ` · showing ${groups.length}` : ''}
        </h3>
        <Button variant="outline" size="sm" onClick={load} disabled={loading}>
          <RefreshCw className={loading ? 'animate-spin' : ''} />
          Refresh
        </Button>
      </div>
      {error && <ErrorBox>{error}</ErrorBox>}
      {loading && !groups.length ? <Skeleton /> : null}
      {!loading && !error && groups.length === 0 ? (
        <div className="bg-white border border-slate-200/70 rounded-xl shadow-card">
          <EmptyState icon={CheckCircle2} title="No duplicates found" description="Every stop name looks unique. New ones will appear here when they’re added." />
        </div>
      ) : null}
      {groups.map((g) => (
        <MergeCard
          key={g.key}
          stops={g.stops}
          badge={
            <>
              <span
                className={clsx(
                  'rounded-full px-2 py-0.5 text-[11px] font-semibold',
                  g.exactSpelling ? 'bg-amber-100 text-amber-800' : 'bg-slate-100 text-slate-700'
                )}
              >
                {g.exactSpelling ? 'Same name, different spelling' : 'Similar names'}
              </span>
              {g.maxKm > 3 ? (
                <span className="rounded-full bg-red-50 px-2 py-0.5 text-[11px] font-semibold text-red-700">
                  {g.maxKm} km apart — may be different places
                </span>
              ) : g.maxKm > 0 ? (
                <span className="rounded-full bg-emerald-50 px-2 py-0.5 text-[11px] font-semibold text-emerald-700">
                  {g.maxKm < 1 ? `${Math.round(g.maxKm * 1000)} m` : `${g.maxKm} km`} apart
                </span>
              ) : null}
            </>
          }
          onMerged={(msg) => {
            drop(g.key, Math.max(0, total - 1))
            onDone(msg)
          }}
          onNotDuplicates={async () => {
            await stopCorrectionsApi.notDuplicates(g.stops.map((s) => s.id))
            drop(g.key, Math.max(0, total - 1))
          }}
        />
      ))}
    </div>
  )
}

/* ── one group: pick keep, pick which to merge, fix spelling ─── */
function MergeCard({ stops, badge, onMerged, onNotDuplicates }) {
  const [keepId, setKeepId] = useState(stops[0]?.id)
  const [merge, setMerge] = useState(() => new Set(stops.slice(1).map((s) => s.id)))
  const keep = stops.find((s) => s.id === keepId) || stops[0]
  const [name, setName] = useState(keep?.name || '')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)
  const [confirm, setConfirm] = useState(false)

  const chooseKeep = (id) => {
    setKeepId(id)
    setName(stops.find((s) => s.id === id)?.name || '')
    setMerge(new Set(stops.filter((s) => s.id !== id).map((s) => s.id)))
  }
  const toggle = (id) =>
    setMerge((m) => {
      const n = new Set(m)
      if (n.has(id)) n.delete(id)
      else n.add(id)
      return n
    })

  const mergeIds = [...merge].filter((id) => id !== keepId)
  const mergeStops = stops.filter((s) => mergeIds.includes(s.id))
  const moving = mergeStops.reduce(
    (a, s) => ({ routes: a.routes + (s.usage?.routes || 0), tripStops: a.tripStops + (s.usage?.tripStops || 0), tickets: a.tickets + (s.usage?.tickets || 0) }),
    { routes: 0, tripStops: 0, tickets: 0 }
  )

  const run = async () => {
    setBusy(true)
    setError(null)
    try {
      const res = await stopCorrectionsApi.merge({ keepId, mergeIds, newName: name.trim() })
      const skipped = res.data?.skipped || []
      onMerged(
        `Merged ${mergeStops.map((s) => `“${s.name}”`).join(', ')} into “${res.data?.renamedTo || keep.name}”. Moved ${movedLine(res.data?.moved)}.` +
          (skipped.length ? ` ${skipped.reduce((a, x) => a + x.count, 0)} link(s) stayed on the old stop because the kept stop was already there.` : '')
      )
    } catch (err) {
      setError(errMsg(err, 'Merge failed. Nothing was changed.'))
      setConfirm(false)
    } finally {
      setBusy(false)
    }
  }

  const dismiss = async () => {
    setBusy(true)
    try {
      await onNotDuplicates()
    } catch (err) {
      setError(errMsg(err, 'Could not save that.'))
      setBusy(false)
    }
  }

  return (
    <div className="rounded-xl border border-slate-200 bg-white shadow-card">
      {badge ? <div className="flex flex-wrap items-center gap-2 px-4 pt-4">{badge}</div> : null}
      <div className="divide-y divide-slate-100 px-4">
        {stops.map((s) => {
          const isKeep = s.id === keepId
          return (
            <div key={s.id} className="flex flex-wrap items-center gap-3 py-3">
              <label className="flex items-center gap-2 text-xs font-semibold text-slate-600 w-20 cursor-pointer">
                <input type="radio" checked={isKeep} onChange={() => chooseKeep(s.id)} className="accent-emerald-600" />
                Keep
              </label>
              <label className={clsx('flex items-center gap-2 text-xs font-semibold w-24', isKeep ? 'text-slate-300' : 'text-slate-600 cursor-pointer')}>
                <input type="checkbox" disabled={isKeep} checked={!isKeep && merge.has(s.id)} onChange={() => toggle(s.id)} className="accent-amber-600" />
                Merge
              </label>
              <div className="min-w-0 flex-1">
                <p className="font-medium text-slate-900">
                  {s.name}
                  {s.nameMl ? <span className="ml-2 text-slate-500 font-normal">{s.nameMl}</span> : null}
                  {isKeep ? <span className="ml-2 rounded bg-emerald-50 px-1.5 py-0.5 text-[11px] font-semibold text-emerald-700">kept</span> : null}
                </p>
                <p className="text-xs text-slate-500 mt-0.5">
                  {[s.district, s.state].filter(Boolean).join(', ') || 'No district'}
                  {Number(s.latitude) || Number(s.longitude) ? (
                    <a
                      href={`https://www.openstreetmap.org/?mlat=${s.latitude}&mlon=${s.longitude}#map=17/${s.latitude}/${s.longitude}`}
                      target="_blank"
                      rel="noreferrer"
                      className="ml-2 inline-flex items-center gap-0.5 text-sky-700 hover:underline"
                    >
                      <MapPin size={11} />
                      map
                    </a>
                  ) : null}
                </p>
              </div>
              <p className="text-xs text-slate-500 tabular-nums">{usageLine(s.usage)}</p>
            </div>
          )
        })}
      </div>
      <div className="flex flex-wrap items-end gap-3 border-t border-slate-100 bg-slate-50/60 px-4 py-3 rounded-b-xl">
        <label className="flex-1 min-w-[220px]">
          <span className="text-xs font-semibold text-slate-600">Correct spelling for the kept stop</span>
          <input
            value={name}
            onChange={(e) => setName(e.target.value)}
            className="mt-1 h-9 w-full rounded-md border border-slate-200 bg-white px-3 text-sm focus:outline-none focus:ring-1 focus:ring-slate-400"
          />
        </label>
        {onNotDuplicates ? (
          <Button variant="outline" size="sm" onClick={dismiss} disabled={busy}>
            Not duplicates
          </Button>
        ) : null}
        <Button size="sm" onClick={() => setConfirm(true)} disabled={busy || !mergeIds.length || name.trim().length < 2}>
          <Combine />
          Merge {mergeIds.length || ''} into “{name.trim() || keep?.name}”
        </Button>
      </div>
      {error ? (
        <div className="px-4 pb-3">
          <ErrorBox>{error}</ErrorBox>
        </div>
      ) : null}

      <Modal open={confirm} onClose={() => !busy && setConfirm(false)} title="Merge these stops?" width="max-w-md">
        <div className="space-y-4 text-sm text-slate-700">
          <p>
            {mergeStops.map((s) => (
              <b key={s.id} className="mr-1">
                “{s.name}”
              </b>
            ))}
            will be merged into <b>“{name.trim() || keep?.name}”</b>
            {name.trim() && name.trim() !== keep?.name ? <> (renamed from “{keep?.name}”)</> : null}.
          </p>
          <p>
            Moves to the kept stop: <b>{usageLine(moving)}</b>. The merged stops are hidden from search but <b>not deleted</b>. You can
            undo this from History.
          </p>
          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={() => setConfirm(false)} disabled={busy}>
              Cancel
            </Button>
            <Button onClick={run} loading={busy} disabled={busy}>
              Merge
            </Button>
          </div>
        </div>
      </Modal>
    </div>
  )
}

/* ── find any stops by hand ─────────────────────────── */
function FindAndMerge({ onDone }) {
  const [q, setQ] = useState('')
  const [results, setResults] = useState([])
  const [picked, setPicked] = useState([]) // stop objects
  const [searching, setSearching] = useState(false)
  const [error, setError] = useState(null)
  const [cardKey, setCardKey] = useState(0)

  useEffect(() => {
    if (q.trim().length < 2) {
      setResults([])
      return undefined
    }
    const t = setTimeout(async () => {
      setSearching(true)
      try {
        const res = await stopCorrectionsApi.search(q.trim())
        setResults(res.data?.stops || [])
        setError(null)
      } catch (err) {
        setError(errMsg(err, 'Search failed.'))
      } finally {
        setSearching(false)
      }
    }, 300)
    return () => clearTimeout(t)
  }, [q])

  const pickedIds = useMemo(() => new Set(picked.map((s) => s.id)), [picked])
  const toggle = (s) => {
    setPicked((p) => (p.some((x) => x.id === s.id) ? p.filter((x) => x.id !== s.id) : [...p, s]))
    setCardKey((k) => k + 1)
  }

  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <div className="rounded-xl border border-slate-200 bg-white shadow-card">
        <div className="p-4 border-b border-slate-100">
          <div className="flex items-center gap-2 rounded-md border border-slate-200 px-3 h-9">
            <Search size={15} className="text-slate-400" />
            <input
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="Type a stop name, e.g. palarivatom"
              className="flex-1 text-sm outline-none bg-transparent"
              autoFocus
            />
            {searching ? <RefreshCw size={14} className="animate-spin text-slate-400" /> : null}
          </div>
          <p className="text-xs text-slate-500 mt-2">Similar spellings are found too. Tick the stops that are the same place.</p>
        </div>
        {error ? (
          <div className="p-4">
            <ErrorBox>{error}</ErrorBox>
          </div>
        ) : null}
        <div className="max-h-[480px] overflow-auto divide-y divide-slate-100">
          {q.trim().length >= 2 && !searching && !results.length ? <p className="p-4 text-sm text-slate-500">No stops found.</p> : null}
          {results.map((s) => (
            <label key={s.id} className="flex items-center gap-3 px-4 py-2.5 cursor-pointer hover:bg-slate-50">
              <input type="checkbox" checked={pickedIds.has(s.id)} onChange={() => toggle(s)} className="accent-amber-600" />
              <div className="min-w-0 flex-1">
                <p className="text-sm font-medium text-slate-900">
                  {s.name}
                  {s.similar ? <span className="ml-2 rounded bg-amber-50 px-1.5 py-0.5 text-[11px] font-semibold text-amber-700">similar spelling</span> : null}
                </p>
                <p className="text-xs text-slate-500">{[s.district, s.state].filter(Boolean).join(', ') || 'No district'}</p>
              </div>
              <span className="text-xs text-slate-500">{usageLine(s.usage)}</span>
            </label>
          ))}
        </div>
      </div>

      <div>
        {picked.length < 2 ? (
          <div className="rounded-xl border border-dashed border-slate-300 bg-white p-8 text-center text-sm text-slate-500">
            Tick two or more stops on the left that are the same place.
            {picked.length === 1 ? <p className="mt-2 font-medium text-slate-700">Selected: {picked[0].name}</p> : null}
          </div>
        ) : (
          <MergeCard
            key={cardKey}
            stops={picked}
            onMerged={(msg) => {
              setPicked([])
              setResults((r) => r.filter((x) => !pickedIds.has(x.id)))
              onDone(msg)
            }}
          />
        )}
      </div>
    </div>
  )
}

/* ── history with undo ──────────────────────────────── */
function MergeHistory({ onDone }) {
  const [rows, setRows] = useState([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState(null)
  const [undo, setUndo] = useState(null)
  const [busy, setBusy] = useState(false)

  const load = useCallback(async () => {
    setLoading(true)
    try {
      const res = await stopCorrectionsApi.history()
      setRows(res.data?.merges || [])
      setError(null)
    } catch (err) {
      setError(errMsg(err, 'Could not load merge history.'))
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    load()
  }, [load])

  const runUndo = async () => {
    setBusy(true)
    try {
      const res = await stopCorrectionsApi.undo(undo.id)
      const notBack = (res.data?.notBack || []).reduce((a, x) => a + x.count, 0)
      onDone(
        `Undone: ${undo.mergedNames.map((n) => `“${n}”`).join(', ')} are separate stops again.` +
          (notBack ? ` ${notBack} link(s) couldn’t be moved back because they changed since the merge.` : '')
      )
      setUndo(null)
      load()
    } catch (err) {
      setError(errMsg(err, 'Undo failed. Nothing was changed.'))
      setUndo(null)
    } finally {
      setBusy(false)
    }
  }

  if (loading) return <Skeleton rows={2} />
  return (
    <div className="space-y-3">
      {error && <ErrorBox>{error}</ErrorBox>}
      {!rows.length && !error ? (
        <div className="bg-white border border-slate-200/70 rounded-xl shadow-card">
          <EmptyState icon={History} title="No merges yet" description="Merged stops will be listed here, and you can undo them." />
        </div>
      ) : null}
      {rows.map((m) => (
        <div key={m.id} className={clsx('rounded-xl border bg-white p-4 shadow-card flex flex-wrap items-center gap-4', m.undoneAt ? 'border-slate-200 opacity-70' : 'border-slate-200')}>
          <div className="min-w-0 flex-1">
            <p className="text-sm text-slate-900">
              {m.mergedNames.map((n) => (
                <span key={n} className="line-through decoration-slate-400 text-slate-500 mr-1.5">
                  {n}
                </span>
              ))}
              <span className="text-slate-400 mr-1.5">→</span>
              <b>{m.keepName}</b>
              {m.renamedTo ? <span className="ml-2 text-xs text-slate-500">(spelling corrected)</span> : null}
            </p>
            <p className="text-xs text-slate-500 mt-1">
              {when(m.createdAt)}
              {m.by ? ` by ${m.by}` : ''} · moved {movedLine(m.moved)}
              {m.skipped?.length ? ` · ${m.skipped.reduce((a, x) => a + x.count, 0)} left on the old stop` : ''}
            </p>
          </div>
          {m.undoneAt ? (
            <span className="rounded-full bg-slate-100 px-2.5 py-1 text-xs font-semibold text-slate-600">Undone {when(m.undoneAt)}</span>
          ) : (
            <Button variant="outline" size="sm" onClick={() => setUndo(m)}>
              <Undo2 />
              Undo
            </Button>
          )}
        </div>
      ))}

      <Modal open={Boolean(undo)} onClose={() => !busy && setUndo(null)} title="Undo this merge?" width="max-w-md">
        {undo ? (
          <div className="space-y-4 text-sm text-slate-700">
            <p>
              {undo.mergedNames.map((n) => `“${n}”`).join(', ')} will be separate stops again, and the routes, trip stops and tickets that
              were moved will go back to them.
              {undo.renamedTo ? <> “{undo.keepName}” gets its old spelling back.</> : null}
            </p>
            <div className="flex justify-end gap-2">
              <Button variant="outline" onClick={() => setUndo(null)} disabled={busy}>
                Cancel
              </Button>
              <Button onClick={runUndo} loading={busy} disabled={busy}>
                Undo merge
              </Button>
            </div>
          </div>
        ) : null}
      </Modal>
    </div>
  )
}
