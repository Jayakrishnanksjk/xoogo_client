import { useState, useEffect, useCallback } from 'react'
import { useParams, useNavigate } from 'react-router-dom'
import AppLayout from '@/components/layout/AppLayout'
import { ownersApi } from '@/api'
import { useAuth } from '@/context/AuthContext'
import OwnerBankCard from './OwnerBankCard'
import { Button, EmptyState, StatCard, StatCardSkeleton } from '@/components/ui'
import {
  ArrowLeft,
  Building2,
  Bus,
  Users,
  UserCog,
  IndianRupee,
  Calendar,
  RefreshCw,
  Phone,
  Mail,
  ChevronRight,
  AlertTriangle,
  Clock,
  MapPin,
  Route as RouteIcon,
} from 'lucide-react'
import clsx from 'clsx'

const inr = (val) =>
  `₹${(Number(val) || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`

const initials = (name) =>
  (name || '?')
    .replace(/\(.*\)/, '')
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((w) => w[0])
    .join('')
    .toUpperCase()


const fmtTime = (t) => {
  if (!t) return '—'
  const [h, m] = String(t).split(':').map(Number)
  if (Number.isNaN(h)) return t
  const d = new Date()
  d.setHours(h, m || 0, 0, 0)
  return d.toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' })
}

const ROLE_GROUPS = [
  { role: 'manager', title: 'Managers', tone: 'blue' },
  { role: 'driver', title: 'Drivers', tone: 'amber' },
  { role: 'conductor', title: 'Conductors', tone: 'green' },
]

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

export default function OwnerDetailsPage() {
  const { ownerId } = useParams()
  const { isMainSuperadmin } = useAuth()
  const navigate = useNavigate()
  const [date, setDate] = useState(() => new Date().toISOString().slice(0, 10))
  const [data, setData] = useState(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState(null)

  const fetchData = useCallback(async () => {
    setLoading(true)
    try {
      const res = await ownersApi.get(ownerId, { date })
      setData(res.data)
      setError(null)
    } catch (err) {
      setError(err?.response?.data?.message || 'Could not load this owner.')
    } finally {
      setLoading(false)
    }
  }, [ownerId, date])

  useEffect(() => {
    fetchData()
  }, [fetchData])

  const owner = data?.owner
  const groups = data?.groups || []
  const allBuses = groups.flatMap((g) => g.buses)
  const allPeople = groups.flatMap((g) => g.people)
  const count = (role) => allPeople.filter((p) => p.role === role).length
  const dayTotal = allBuses.reduce((s, b) => s + (b.today?.total || 0), 0)
  const dayTickets = allBuses.reduce((s, b) => s + (b.today?.tickets || 0), 0)
  const isToday = date === new Date().toISOString().slice(0, 10)

  return (
    <AppLayout title={owner?.full_name || 'Bus Owner'} subtitle="Bus groups, fleet and staff under this owner">
      <div className="p-6 max-w-screen-xl space-y-6">
        {/* Toolbar */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <Button variant="outline" size="sm" onClick={() => navigate('/users')}>
            <ArrowLeft />
            Users
          </Button>
          <div className="flex items-center gap-2">
            <label className="flex items-center gap-2 h-8 bg-white border border-slate-200 rounded-md px-3 text-xs shadow-sm focus-within:ring-1 focus-within:ring-brand">
              <Calendar size={14} className="text-slate-400" />
              <span className="sr-only">Collection date</span>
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

        {/* bank details: main superadmin only */}
        {isMainSuperadmin && <OwnerBankCard ownerId={ownerId} />}

        {error && (
          <div className="flex items-start gap-3 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
            <AlertTriangle size={16} className="mt-0.5 shrink-0" />
            <span className="flex-1">{error}</span>
            <Button variant="outline" size="xs" onClick={fetchData}>
              Retry
            </Button>
          </div>
        )}

        {/* Owner card */}
        {owner ? (
          <div className="bg-white border border-slate-200/70 rounded-xl shadow-card p-5 flex flex-wrap items-center gap-4">
            <div className="w-12 h-12 rounded-full bg-brand text-white flex items-center justify-center text-sm font-semibold shrink-0">
              {initials(owner.full_name)}
            </div>
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-lg font-bold text-slate-900 tracking-tight">{owner.full_name}</h2>
                <Pill tone="green">Bus owner</Pill>
                {owner.status === 'inactive' && <Pill>Inactive</Pill>}
              </div>
              <div className="mt-1 flex flex-wrap gap-x-4 gap-y-1 text-xs text-slate-500">
                {owner.email && (
                  <span className="flex items-center gap-1.5">
                    <Mail size={12} className="text-slate-400" />
                    {owner.email}
                  </span>
                )}
                {owner.phone && (
                  <span className="flex items-center gap-1.5">
                    <Phone size={12} className="text-slate-400" />
                    {owner.phone}
                  </span>
                )}
                <span className="flex items-center gap-1.5">
                  <Clock size={12} className="text-slate-400" />
                  Last login {owner.last_login_at ? new Date(owner.last_login_at).toLocaleString('en-IN') : 'never'}
                </span>
              </div>
            </div>
          </div>
        ) : (
          !error && <div className="h-[92px] rounded-xl bg-white border border-slate-100 animate-pulse" />
        )}

        {/* Summary */}
        <div className="grid grid-cols-2 xl:grid-cols-5 gap-4">
          {loading && !data ? (
            Array.from({ length: 5 }).map((_, i) => <StatCardSkeleton key={i} />)
          ) : (
            <>
              <StatCard icon={Building2} theme="purple" label="Bus Groups" value={String(groups.length)} />
              <StatCard icon={Bus} theme="blue" label="Buses" value={String(allBuses.length)} />
              <StatCard icon={UserCog} theme="amber" label="Managers" value={String(count('manager'))} />
              <StatCard
                icon={Users}
                theme="green"
                label="Staff"
                value={String(count('driver') + count('conductor'))}
                sub={`${count('driver')} drivers · ${count('conductor')} conductors`}
              />
              <StatCard
                icon={IndianRupee}
                theme="red"
                label={isToday ? "Today's Collection" : 'Collection'}
                value={data?.financeAvailable === false ? '—' : inr(dayTotal)}
                sub={data?.financeAvailable === false ? 'Ticket data unavailable' : `${dayTickets} tickets`}
              />
            </>
          )}
        </div>

        {/* Groups */}
        {data && groups.length === 0 && (
          <Panel title="Bus Groups">
            <EmptyState
              icon={Building2}
              title="No bus group linked"
              description="Set this owner on a group in Fleet to see their buses, managers and staff here."
            />
          </Panel>
        )}

        {groups.map((g) => (
          <div key={g.id} className="space-y-4">
            <div className="flex flex-wrap items-center gap-2 pt-2">
              <Building2 size={16} className="text-slate-400" />
              <h3 className="text-base font-semibold text-slate-900">{g.name}</h3>
              {g.code && <span className="text-xs font-mono text-slate-400">{g.code}</span>}
              {!g.isOwned && <Pill>Member group</Pill>}
              {g.description && <span className="text-xs text-slate-500">— {g.description}</span>}
            </div>

            <Panel title="Buses" count={g.buses.length}>
              {g.buses.length === 0 ? (
                <EmptyState icon={Bus} title="No buses in this group" />
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full min-w-[760px] text-left border-collapse text-[13px]">
                    <thead>
                      <tr className="bg-slate-50/80 border-b border-slate-100">
                        {['Bus', 'Route', 'Manager', 'Status', 'Tickets', 'Collection', ''].map((h, i) => (
                          <th
                            key={h || i}
                            className={clsx(
                              'px-5 py-2.5 text-[11px] font-semibold text-slate-500 uppercase tracking-wide whitespace-nowrap',
                              (h === 'Tickets' || h === 'Collection') && 'text-right'
                            )}
                          >
                            {h}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {g.buses.map((b) => (
                        <tr
                          key={b.id}
                          onClick={() => navigate(`/fleet/bus/${b.id}`)}
                          className="hover:bg-slate-50/60 cursor-pointer group"
                        >
                          <td className="px-5 py-3">
                            <p className="font-semibold text-slate-900 group-hover:text-brand">{b.regNumber}</p>
                            <p className="text-xs text-slate-500">
                              {[b.displayName, b.busId && `ID ${b.busId}`, b.busType].filter(Boolean).join(' · ')}
                            </p>
                          </td>
                          <td className="px-5 py-3 text-slate-700">{b.route?.name || '—'}</td>
                          <td className="px-5 py-3 text-slate-700">{b.manager?.full_name || '—'}</td>
                          <td className="px-5 py-3">
                            <Pill tone={b.status === 'online' ? 'green' : 'slate'}>{b.status || 'offline'}</Pill>
                          </td>
                          <td className="px-5 py-3 text-right tabular-nums text-slate-700">
                            {b.today ? b.today.tickets : '—'}
                          </td>
                          <td className="px-5 py-3 text-right tabular-nums font-semibold text-slate-900">
                            {b.today ? inr(b.today.total) : '—'}
                          </td>
                          <td className="px-3 py-3 text-right">
                            <ChevronRight size={16} className="inline text-slate-300 group-hover:text-brand" />
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </Panel>

            <div className="grid lg:grid-cols-2 gap-4">
              <Panel title="Routes" count={(g.routes || []).length}>
                {!(g.routes || []).length ? (
                  <EmptyState icon={RouteIcon} title="No routes yet" />
                ) : (
                  <ul className="divide-y divide-slate-100">
                    {g.routes.map((r) => (
                      <li key={r.id} className="px-5 py-3 flex items-center justify-between gap-3">
                        <div className="min-w-0">
                          <p className="text-[13px] font-semibold text-slate-900 truncate">{r.name}</p>
                          <p className="text-xs text-slate-500 font-mono">{r.code}</p>
                        </div>
                        <div className="flex items-center gap-2 shrink-0">
                          <span className="flex items-center gap-1 text-xs text-slate-500">
                            <MapPin size={12} className="text-slate-400" />
                            {r.stopCount} stops
                          </span>
                          {r.owned ? <Pill tone="blue">Fleet</Pill> : <Pill>Shared</Pill>}
                        </div>
                      </li>
                    ))}
                  </ul>
                )}
              </Panel>

              <Panel title="Trips" count={(g.trips || []).length}>
                {!(g.trips || []).length ? (
                  <EmptyState icon={Clock} title="No trips yet" />
                ) : (
                  <ul className="divide-y divide-slate-100">
                    {g.trips.map((t) => (
                      <li key={t.id} className="px-5 py-3">
                        <div className="flex items-center justify-between gap-3">
                          <p className="text-[13px] font-semibold text-slate-900 truncate">{t.name}</p>
                          <span className="text-xs text-slate-600 tabular-nums whitespace-nowrap">
                            {fmtTime(t.startTime)} – {fmtTime(t.endTime)}
                          </span>
                        </div>
                        <p className="text-xs text-slate-500 mt-0.5 truncate">
                          {t.route?.name || 'No route'}
                          {t.buses?.length ? ` · ${t.buses.map((b) => b.regNumber).join(', ')}` : ' · No bus assigned'}
                        </p>
                      </li>
                    ))}
                  </ul>
                )}
              </Panel>
            </div>

            <Panel title="People" count={g.people.length}>
              {g.people.length === 0 ? (
                <EmptyState icon={Users} title="No managers or staff yet" />
              ) : (
                <div className="p-4 space-y-5">
                  {ROLE_GROUPS.map(({ role, title, tone }) => {
                    const people = g.people.filter((p) => p.role === role)
                    if (!people.length) return null
                    return (
                      <div key={role}>
                        <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-400 mb-2 px-1">
                          {title} · {people.length}
                        </p>
                        <div className="grid sm:grid-cols-2 xl:grid-cols-3 gap-3">
                          {people.map((p) => {
                            const managed = g.buses.filter((b) => b.manager?.id === p.id)
                            return (
                              <div key={p.id} className="flex items-start gap-3 rounded-xl border border-slate-200/70 p-3.5">
                                <div className="w-9 h-9 rounded-full bg-slate-100 text-slate-600 flex items-center justify-center text-xs font-semibold shrink-0">
                                  {initials(p.full_name)}
                                </div>
                                <div className="min-w-0 flex-1">
                                  <div className="flex flex-wrap items-center gap-1.5">
                                    <p className="text-[13px] font-semibold text-slate-900 truncate">{p.full_name}</p>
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
                                      <p className="flex items-center gap-1.5 min-w-0">
                                        <Mail size={12} className="text-slate-400 shrink-0" />
                                        <span className="truncate">{p.email}</span>
                                      </p>
                                    )}
                                    {managed.length > 0 && (
                                      <p className="text-blue-600 font-medium">
                                        Manages {managed.map((b) => b.regNumber).join(', ')}
                                      </p>
                                    )}
                                  </div>
                                </div>
                                <Pill tone={tone}>{role}</Pill>
                              </div>
                            )
                          })}
                        </div>
                      </div>
                    )
                  })}
                </div>
              )}
            </Panel>
          </div>
        ))}
      </div>
    </AppLayout>
  )
}
