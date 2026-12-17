import { useState, useEffect, useCallback } from 'react'
import { useParams, useNavigate } from 'react-router-dom'
import AppLayout from '@/components/layout/AppLayout'
import { busesApi, tripsApi, ticketsApi, expensesApi, shiftsApi, routesApi } from '@/api'
import { Button, Tabs, EmptyState, StatCard, StatCardSkeleton } from '@/components/ui'
import {
  ArrowLeft,
  Bus,
  IndianRupee,
  Ticket,
  Receipt,
  Wallet,
  Calendar,
  RefreshCw,
  MapPin,
  Clock,
  Hash,
  Phone,
  Route as RouteIcon,
  AlertTriangle,
  Banknote,
  Users,
  UserCog,
  Mail,
} from 'lucide-react'
import clsx from 'clsx'

// ── helpers ────────────────────────────────────────────────
const inr = (val) =>
  `₹${(Number(val) || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`

const fmtTime = (t) => {
  if (!t) return '—'
  const [h, m] = String(t).split(':').map(Number)
  if (Number.isNaN(h)) return t
  const d = new Date()
  d.setHours(h, m || 0, 0, 0)
  return d.toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' })
}

const fmtDateTime = (v) =>
  v
    ? new Date(v).toLocaleString('en-IN', { day: '2-digit', month: 'short', hour: 'numeric', minute: '2-digit' })
    : '—'

const SECTION_LABELS = {
  trips: 'live trips',
  tickets: 'tickets',
  expenses: 'expenses',
  summary: 'collection summary',
}

// ── small layout pieces ────────────────────────────────────
function Panel({ title, count, action, children }) {
  return (
    <section className="bg-white border border-slate-200/70 rounded-xl overflow-hidden shadow-card">
      <header className="px-5 py-3.5 border-b border-slate-100 flex items-center justify-between gap-3">
        <h3 className="text-sm font-semibold text-slate-900">
          {title}
          {count != null && (
            <span className="ml-2 inline-flex items-center justify-center min-w-[22px] h-5 px-1.5 rounded-full bg-slate-100 text-[11px] font-semibold text-slate-600 align-middle">
              {count}
            </span>
          )}
        </h3>
        {action}
      </header>
      {children}
    </section>
  )
}

function DataTable({ columns, rows, renderRow }) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[640px] text-left border-collapse text-[13px]">
        <thead>
          <tr className="bg-slate-50/80 border-b border-slate-100">
            {columns.map((c) => (
              <th
                key={c.label}
                className={clsx(
                  'px-5 py-2.5 text-[11px] font-semibold text-slate-500 uppercase tracking-wide whitespace-nowrap',
                  c.align === 'right' && 'text-right'
                )}
              >
                {c.label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-100">{rows.map(renderRow)}</tbody>
      </table>
    </div>
  )
}

function Pill({ tone = 'slate', children }) {
  const tones = {
    green: 'bg-emerald-50 text-emerald-700 ring-emerald-600/20',
    blue: 'bg-blue-50 text-blue-700 ring-blue-600/20',
    amber: 'bg-amber-50 text-amber-700 ring-amber-600/20',
    slate: 'bg-slate-100 text-slate-600 ring-slate-500/20',
  }
  return (
    <span
      className={clsx(
        'inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-medium ring-1 ring-inset capitalize whitespace-nowrap',
        tones[tone]
      )}
    >
      {children}
    </span>
  )
}

function MetaItem({ icon: Icon, label, children }) {
  return (
    <div className="flex items-center gap-2 min-w-0">
      <div className="w-7 h-7 rounded-lg bg-slate-50 border border-slate-100 flex items-center justify-center shrink-0">
        <Icon size={14} className="text-slate-400" />
      </div>
      <div className="min-w-0">
        <p className="text-[10px] font-semibold uppercase tracking-wide text-slate-400 leading-none">{label}</p>
        <p className="text-[13px] font-medium text-slate-800 truncate mt-1">{children || '—'}</p>
      </div>
    </div>
  )
}

function RowsSkeleton({ rows = 3 }) {
  return (
    <div className="p-5 space-y-3">
      {Array.from({ length: rows }).map((_, i) => (
        <div key={i} className="h-9 rounded-lg bg-slate-100 animate-pulse" />
      ))}
    </div>
  )
}

// ── page ───────────────────────────────────────────────────
export default function BusDetailsPage() {
  const { busId } = useParams()
  const navigate = useNavigate()
  const [date, setDate] = useState(() => new Date().toISOString().slice(0, 10))
  const [activeTab, setActiveTab] = useState('trips')
  const [loading, setLoading] = useState(true)

  const [bus, setBus] = useState(null)
  const [busError, setBusError] = useState(null)
  const [routeDetails, setRouteDetails] = useState(null)
  const [liveTrips, setLiveTrips] = useState([])
  const [tickets, setTickets] = useState([])
  const [expenses, setExpenses] = useState([])
  const [summary, setSummary] = useState(null)
  const [failed, setFailed] = useState([]) // section keys that failed to load

  const fetchData = useCallback(async () => {
    setLoading(true)
    const [busRes, tripsRes, ticketsRes, expensesRes, summaryRes] = await Promise.allSettled([
      busesApi.get(busId),
      tripsApi.live({ busId }),
      ticketsApi.list({ busId }),
      expensesApi.list({ busId, date }),
      shiftsApi.summary({ busId, date }),
    ])

    const errs = []

    if (busRes.status === 'fulfilled') {
      const busData = busRes.value.data.bus || busRes.value.data
      setBus(busData)
      setBusError(null)
      if (busData?.routeId) {
        try {
          const routeRes = await routesApi.get(busData.routeId)
          setRouteDetails(routeRes.data.route || routeRes.data)
        } catch {
          setRouteDetails(null)
        }
      } else {
        setRouteDetails(null)
      }
    } else {
      setBusError(busRes.reason?.response?.data?.message || 'Could not load this bus.')
    }

    if (tripsRes.status === 'fulfilled') setLiveTrips(tripsRes.value.data.trips || [])
    else errs.push('trips')

    if (ticketsRes.status === 'fulfilled') setTickets(ticketsRes.value.data.tickets || [])
    else errs.push('tickets')

    if (expensesRes.status === 'fulfilled') setExpenses(expensesRes.value.data.expenses || [])
    else errs.push('expenses')

    if (summaryRes.status === 'fulfilled') setSummary(summaryRes.value.data)
    else {
      setSummary(null)
      errs.push('summary')
    }

    setFailed(errs)
    setLoading(false)
  }, [busId, date])

  useEffect(() => {
    fetchData()
  }, [fetchData])

  const summaryFailed = failed.includes('summary')
  const money = (v) => (summaryFailed ? '—' : inr(v))
  const schedules = bus?.schedules || []
  const stops = routeDetails?.stops || []
  const staff = bus?.staff || []
  const assignedStaff = bus?.assignedStaff || []
  const assignedIds = new Set(assignedStaff.map((p) => p.id))
  const STAFF_GROUPS = [
    { role: 'manager', title: 'Managers', tone: 'blue' },
    { role: 'driver', title: 'Drivers', tone: 'amber' },
    { role: 'conductor', title: 'Conductors', tone: 'green' },
  ]

  return (
    <AppLayout
      title={bus ? `${bus.regNumber}${bus.displayName ? ` — ${bus.displayName}` : ''}` : 'Bus Details'}
      subtitle="Trips, ticketing, and financial overview"
    >
      <div className="p-6 max-w-screen-xl space-y-6">
        {/* Toolbar */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <Button variant="outline" size="sm" onClick={() => navigate(-1)}>
            <ArrowLeft />
            Back
          </Button>

          <div className="flex items-center gap-2">
            <label className="flex items-center gap-2 h-8 bg-white border border-slate-200 rounded-md px-3 text-xs shadow-sm focus-within:ring-1 focus-within:ring-brand">
              <Calendar size={14} className="text-slate-400" />
              <span className="sr-only">Report date</span>
              <input
                type="date"
                value={date}
                max={new Date().toISOString().slice(0, 10)}
                onChange={(e) => e.target.value && setDate(e.target.value)}
                className="outline-none text-slate-700 bg-transparent"
              />
            </label>
            <Button variant="outline" size="sm" onClick={fetchData} disabled={loading}>
              <RefreshCw className={loading ? 'animate-spin' : ''} />
              Refresh
            </Button>
          </div>
        </div>

        {busError && (
          <div className="flex items-start gap-3 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
            <AlertTriangle size={16} className="mt-0.5 shrink-0" />
            <span>{busError}</span>
          </div>
        )}

        {/* Bus info */}
        {bus ? (
          <div className="bg-white border border-slate-200/70 rounded-xl shadow-card">
            <div className="p-5 flex flex-wrap items-center gap-4">
              <div className="w-12 h-12 rounded-xl bg-blue-50 text-brand flex items-center justify-center shrink-0">
                <Bus size={22} />
              </div>
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="text-lg font-bold text-slate-900 tracking-tight">{bus.regNumber}</h2>
                  {bus.displayName && <span className="text-sm text-slate-500">{bus.displayName}</span>}
                  <Pill tone={bus.status === 'online' ? 'green' : 'slate'}>
                    <span
                      className={clsx(
                        'w-1.5 h-1.5 rounded-full',
                        bus.status === 'online' ? 'bg-emerald-500' : 'bg-slate-400'
                      )}
                    />
                    {bus.status === 'online' ? 'Online' : 'Offline'}
                  </Pill>
                </div>
                {bus.group?.name && <p className="text-xs text-slate-500 mt-1">{bus.group.name}</p>}
              </div>
            </div>
            <div className="border-t border-slate-100 px-5 py-4 grid grid-cols-2 lg:grid-cols-5 gap-4">
              <MetaItem icon={Hash} label="Bus ID">
                <span className="font-mono">{bus.busId}</span>
              </MetaItem>
              <MetaItem icon={Bus} label="Type">
                {bus.busType && <span className="uppercase">{bus.busType}</span>}
              </MetaItem>
              <MetaItem icon={RouteIcon} label="Route">
                {routeDetails?.name || bus.route?.name}
              </MetaItem>
              <MetaItem icon={UserCog} label="Manager">
                {bus.manager?.full_name}
              </MetaItem>
              <MetaItem icon={Phone} label="Contact">
                {bus.contactName
                  ? `${bus.contactName}${bus.contactNumber ? ` · ${bus.contactNumber}` : ''}`
                  : bus.contactNumber}
              </MetaItem>
            </div>
          </div>
        ) : (
          !busError && <div className="h-[148px] rounded-xl bg-white border border-slate-100 animate-pulse" />
        )}

        {/* Partial failure notice */}
        {!loading && failed.length > 0 && (
          <div className="flex items-start gap-3 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-[13px] text-amber-800">
            <AlertTriangle size={16} className="mt-0.5 shrink-0" />
            <div className="flex-1">
              <p className="font-semibold">Some data couldn’t be loaded</p>
              <p className="text-amber-700 mt-0.5">
                The server failed to return {failed.map((f) => SECTION_LABELS[f]).join(', ')}. Figures marked “—” are
                unavailable, not zero.
              </p>
            </div>
            <Button variant="outline" size="xs" onClick={fetchData}>
              Retry
            </Button>
          </div>
        )}

        {/* Finance summary */}
        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-5 gap-4">
          {loading && !summary ? (
            Array.from({ length: 5 }).map((_, i) => <StatCardSkeleton key={i} />)
          ) : (
            <>
              <StatCard
                icon={IndianRupee}
                theme="green"
                label="Total Collection"
                value={money(summary?.totalCollection)}
                sub={summaryFailed ? 'Unavailable' : `${summary?.ticketsIssued || 0} tickets issued`}
              />
              <StatCard icon={Wallet} theme="blue" label="UPI" value={money(summary?.upiTotal)} sub="Digital payments" />
              <StatCard icon={Banknote} theme="amber" label="Cash" value={money(summary?.cashTotal)} sub="Cash in hand" />
              <StatCard
                icon={Receipt}
                theme="red"
                label="Expenses"
                value={money(summary?.totalExpenses)}
                sub={failed.includes('expenses') ? 'Unavailable' : `${expenses.length} entries`}
              />
              <StatCard
                icon={Ticket}
                theme="purple"
                label="Net Cash Handover"
                value={money(summary?.netCashHandover)}
                sub={summaryFailed ? 'Unavailable' : `Shift ${summary?.shift?.status || 'open'}`}
              />
            </>
          )}
        </div>

        {/* Tabs */}
        <Tabs
          tabs={[
            { value: 'trips', label: `Trips & Tickets` },
            { value: 'staff', label: `Staff (${staff.length})` },
            { value: 'route', label: `Route & Stops (${stops.length})` },
            { value: 'expenses', label: `Expenses (${failed.includes('expenses') ? '—' : expenses.length})` },
          ]}
          active={activeTab}
          onChange={setActiveTab}
          variant="underline"
        />

        {activeTab === 'trips' && (
          <div className="space-y-6">
            <Panel title="Assigned Trips" count={schedules.length}>
              {!bus ? (
                <RowsSkeleton />
              ) : schedules.length === 0 ? (
                <EmptyState icon={Clock} title="No assigned trips" description="No trips are currently assigned to this bus." />
              ) : (
                <DataTable
                  columns={[{ label: 'Trip' }, { label: 'Start' }, { label: 'End' }, { label: 'Status' }]}
                  rows={schedules}
                  renderRow={(tr) => (
                    <tr key={tr.id} className="hover:bg-slate-50/60">
                      <td className="px-5 py-3">
                        {tr.fromStop && tr.toStop ? (
                          <>
                            <p className="font-medium text-slate-900">
                              {tr.fromStop} <span className="text-slate-400">→</span> {tr.toStop}
                            </p>
                            {tr.name && <p className="text-xs text-slate-500 mt-0.5">{tr.name}</p>}
                          </>
                        ) : (
                          <span className="font-medium text-slate-900">{tr.name}</span>
                        )}
                      </td>
                      <td className="px-5 py-3 text-slate-600 tabular-nums">{fmtTime(tr.startTime)}</td>
                      <td className="px-5 py-3 text-slate-600 tabular-nums">{fmtTime(tr.endTime)}</td>
                      <td className="px-5 py-3">
                        <Pill tone={tr.status === 'inactive' ? 'slate' : 'green'}>{tr.status || 'active'}</Pill>
                      </td>
                    </tr>
                  )}
                />
              )}
            </Panel>

            <Panel title="Live Trips" count={failed.includes('trips') ? null : liveTrips.length}>
              {loading ? (
                <RowsSkeleton rows={2} />
              ) : failed.includes('trips') ? (
                <EmptyState icon={AlertTriangle} title="Couldn’t load live trips" description="The server returned an error." />
              ) : liveTrips.length === 0 ? (
                <EmptyState icon={Bus} title="No live trips" description="This bus has no trip in progress right now." />
              ) : (
                <DataTable
                  columns={[
                    { label: 'Route' },
                    { label: 'Driver / Conductor' },
                    { label: 'Tickets' },
                    { label: 'Passengers' },
                    { label: 'Collection', align: 'right' },
                  ]}
                  rows={liveTrips}
                  renderRow={(t) => (
                    <tr key={t.id} className="hover:bg-slate-50/60">
                      <td className="px-5 py-3 font-medium text-slate-900">{t.route?.name || t.tripLabel || '—'}</td>
                      <td className="px-5 py-3 text-slate-600">
                        {t.driver?.full_name || '—'} / {t.conductor?.full_name || '—'}
                      </td>
                      <td className="px-5 py-3 tabular-nums">{t.stats?.ticketCount || 0}</td>
                      <td className="px-5 py-3 tabular-nums">{t.stats?.passengerCount || 0}</td>
                      <td className="px-5 py-3 text-right font-semibold text-emerald-700 tabular-nums">
                        {inr(t.stats?.totalCollection)}
                      </td>
                    </tr>
                  )}
                />
              )}
            </Panel>

            <Panel title="Recent Tickets" count={failed.includes('tickets') ? null : tickets.length}>
              {loading ? (
                <RowsSkeleton />
              ) : failed.includes('tickets') ? (
                <EmptyState icon={AlertTriangle} title="Couldn’t load tickets" description="The server returned an error." />
              ) : tickets.length === 0 ? (
                <EmptyState
                  icon={Ticket}
                  title="No tickets issued"
                  description="Tickets issued on this bus from the mobile app will appear here."
                />
              ) : (
                <DataTable
                  columns={[
                    { label: 'Ticket' },
                    { label: 'From → To' },
                    { label: 'Passengers' },
                    { label: 'Payment' },
                    { label: 'Issued' },
                    { label: 'Fare', align: 'right' },
                  ]}
                  rows={tickets}
                  renderRow={(tk) => (
                    <tr key={tk.id} className="hover:bg-slate-50/60">
                      <td className="px-5 py-3 font-mono text-[12px] font-semibold text-slate-800 whitespace-nowrap">
                        {tk.ticketCode}
                      </td>
                      <td className="px-5 py-3 text-slate-700">
                        {tk.fromStop?.name || '—'} <span className="text-slate-400">→</span> {tk.toStop?.name || '—'}
                      </td>
                      <td className="px-5 py-3 capitalize text-slate-600">
                        {tk.passengerCount} · {tk.passengerType}
                      </td>
                      <td className="px-5 py-3">
                        <Pill tone={tk.paymentMethod === 'upi' ? 'blue' : 'amber'}>{tk.paymentMethod}</Pill>
                      </td>
                      <td className="px-5 py-3 text-slate-500 whitespace-nowrap">{fmtDateTime(tk.issuedAt)}</td>
                      <td className="px-5 py-3 text-right font-semibold text-slate-900 tabular-nums">
                        {inr(tk.fareAmount)}
                      </td>
                    </tr>
                  )}
                />
              )}
            </Panel>
          </div>
        )}

        {activeTab === 'staff' && (
          <div className="space-y-6">
            {!bus ? (
              <Panel title="Staff">
                <RowsSkeleton />
              </Panel>
            ) : staff.length === 0 ? (
              <Panel title="Staff">
                <EmptyState
                  icon={Users}
                  title="No staff in this group"
                  description="Add managers, drivers and conductors to this bus's group to see them here."
                />
              </Panel>
            ) : (
              <>
                {STAFF_GROUPS.map(({ role, title, tone }) => {
                  const people = staff.filter((p) => p.role === role)
                  if (!people.length) return null
                  return (
                    <Panel key={role} title={title} count={people.length}>
                      <div className="grid sm:grid-cols-2 xl:grid-cols-3 gap-3 p-4">
                        {people.map((p) => {
                          const isBusManager = bus.managedBy && p.id === bus.managedBy
                          return (
                            <div
                              key={p.id}
                              className={clsx(
                                'flex items-start gap-3 rounded-xl border p-3.5',
                                isBusManager ? 'border-blue-200 bg-blue-50/40' : 'border-slate-200/70 bg-white'
                              )}
                            >
                              <div className="w-9 h-9 rounded-full bg-slate-100 text-slate-600 flex items-center justify-center text-xs font-semibold shrink-0">
                                {(p.full_name || '?')
                                  .replace(/\(.*\)/, '')
                                  .trim()
                                  .split(/\s+/)
                                  .slice(0, 2)
                                  .map((w) => w[0])
                                  .join('')
                                  .toUpperCase()}
                              </div>
                              <div className="min-w-0 flex-1">
                                <div className="flex flex-wrap items-center gap-1.5">
                                  <p className="text-[13px] font-semibold text-slate-900 truncate">{p.full_name}</p>
                                  {(isBusManager || assignedIds.has(p.id)) && <Pill tone="blue">This bus</Pill>}
                                  {p.status === 'inactive' && <Pill>Inactive</Pill>}
                                </div>
                                <div className="mt-1 space-y-0.5 text-xs text-slate-500">
                                  {p.phone && (
                                    <p className="flex items-center gap-1.5">
                                      <Phone size={12} className="text-slate-400" />
                                      {p.phone}
                                    </p>
                                  )}
                                  {p.email && (
                                    <p className="flex items-center gap-1.5 truncate">
                                      <Mail size={12} className="text-slate-400" />
                                      <span className="truncate">{p.email}</span>
                                    </p>
                                  )}
                                </div>
                              </div>
                              <Pill tone={tone}>{role}</Pill>
                            </div>
                          )
                        })}
                      </div>
                    </Panel>
                  )
                })}
                <p className="text-xs text-slate-400 px-1">
                  Showing everyone in the {bus.group?.name || 'bus'} group.{' '}
                  {assignedStaff.length
                    ? `${assignedStaff.length} assigned to this bus (marked “This bus”).`
                    : 'Nobody is assigned to this bus yet — owners assign staff from the mobile app.'}
                </p>
              </>
            )}
          </div>
        )}

        {activeTab === 'route' && (
          <Panel
            title={routeDetails ? `${routeDetails.name}${routeDetails.code ? ` (${routeDetails.code})` : ''}` : 'Assigned Route'}
            count={stops.length || null}
            action={
              routeDetails && (
                <p className="text-xs text-slate-500">
                  {[
                    routeDetails.distance && `${routeDetails.distance} km`,
                    routeDetails.estimatedDuration,
                    routeDetails.routeType,
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                </p>
              )
            }
          >
            {!routeDetails || stops.length === 0 ? (
              <EmptyState icon={MapPin} title="No route or stops assigned" description="Assign a route to this bus to view its stops here." />
            ) : (
              <DataTable
                columns={[{ label: '#' }, { label: 'Stop' }, { label: 'Malayalam' }, { label: 'Coordinates' }]}
                rows={stops}
                renderRow={(st, idx) => (
                  <tr key={st.id} className="hover:bg-slate-50/60">
                    <td className="px-5 py-3 w-12">
                      <span className="inline-flex w-6 h-6 items-center justify-center rounded-full bg-blue-50 text-brand text-[11px] font-semibold">
                        {st.RouteStop?.sequenceOrder ?? idx + 1}
                      </span>
                    </td>
                    <td className="px-5 py-3 font-medium text-slate-900">{st.name}</td>
                    <td className="px-5 py-3 text-slate-600">{st.nameMl || st.name_ml || '—'}</td>
                    <td className="px-5 py-3 font-mono text-[12px] text-slate-500 whitespace-nowrap">
                      {st.latitude && st.longitude
                        ? `${Number(st.latitude).toFixed(5)}, ${Number(st.longitude).toFixed(5)}`
                        : '—'}
                    </td>
                  </tr>
                )}
              />
            )}
          </Panel>
        )}

        {activeTab === 'expenses' && (
          <Panel title={`Expenses on ${new Date(date).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' })}`} count={failed.includes('expenses') ? null : expenses.length}>
            {loading ? (
              <RowsSkeleton />
            ) : failed.includes('expenses') ? (
              <EmptyState icon={AlertTriangle} title="Couldn’t load expenses" description="The server returned an error." />
            ) : expenses.length === 0 ? (
              <EmptyState icon={Receipt} title="No expenses recorded" description="No expenses were recorded for this bus on this date." />
            ) : (
              <DataTable
                columns={[
                  { label: 'Category' },
                  { label: 'Notes' },
                  { label: 'Recorded by' },
                  { label: 'Time' },
                  { label: 'Amount', align: 'right' },
                ]}
                rows={expenses}
                renderRow={(ex) => (
                  <tr key={ex.id} className="hover:bg-slate-50/60">
                    <td className="px-5 py-3">
                      <Pill>{ex.category}</Pill>
                    </td>
                    <td className="px-5 py-3 text-slate-600">{ex.notes || '—'}</td>
                    <td className="px-5 py-3 text-slate-600">{ex.recorder?.full_name || '—'}</td>
                    <td className="px-5 py-3 text-slate-500 whitespace-nowrap">
                      {ex.recordedAt
                        ? new Date(ex.recordedAt).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' })
                        : '—'}
                    </td>
                    <td className="px-5 py-3 text-right font-semibold text-red-600 tabular-nums">{inr(ex.amount)}</td>
                  </tr>
                )}
              />
            )}
          </Panel>
        )}
      </div>
    </AppLayout>
  )
}
