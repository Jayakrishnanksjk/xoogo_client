import { useState, useEffect, useCallback } from 'react'
import { useParams, useNavigate } from 'react-router-dom'
import AppLayout from '@/components/layout/AppLayout'
import { busesApi, tripsApi, ticketsApi, expensesApi, shiftsApi, routesApi } from '@/api'
import { Button, Tabs, EmptyState, StatCard } from '@/components/ui'
import { ArrowLeft, Bus, IndianRupee, Ticket, Receipt, Wallet, Calendar, RefreshCw, MapPin, Clock } from 'lucide-react'
import { toast } from 'sonner'

export default function BusDetailsPage() {
  const { busId } = useParams()
  const navigate = useNavigate()
  const [date, setDate] = useState(() => new Date().toISOString().slice(0, 10))
  const [activeTab, setActiveTab] = useState('trips')
  const [loading, setLoading] = useState(true)

  const [bus, setBus] = useState(null)
  const [routeDetails, setRouteDetails] = useState(null)
  const [liveTrips, setLiveTrips] = useState([])
  const [tickets, setTickets] = useState([])
  const [expenses, setExpenses] = useState([])
  const [summary, setSummary] = useState(null)

  const fetchData = useCallback(async () => {
    setLoading(true)
    try {
      const [busRes, tripsRes, ticketsRes, expensesRes, summaryRes] = await Promise.allSettled([
        busesApi.get(busId),
        tripsApi.live({ busId }),
        ticketsApi.list({ busId }),
        expensesApi.list({ busId, date }),
        shiftsApi.summary({ busId, date }),
      ])

      if (busRes.status === 'fulfilled') {
        const busData = busRes.value.data.bus || busRes.value.data
        setBus(busData)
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
      }
      if (tripsRes.status === 'fulfilled') {
        setLiveTrips(tripsRes.value.data.trips || [])
      }
      if (ticketsRes.status === 'fulfilled') {
        setTickets(ticketsRes.value.data.tickets || [])
      }
      if (expensesRes.status === 'fulfilled') {
        setExpenses(expensesRes.value.data.expenses || [])
      }
      if (summaryRes.status === 'fulfilled') {
        setSummary(summaryRes.value.data)
      }
    } catch {
      toast.error('Failed to load bus details')
    } finally {
      setLoading(false)
    }
  }, [busId, date])

  useEffect(() => {
    fetchData()
  }, [fetchData])

  const formatCurrency = (val) => `₹${(Number(val) || 0).toFixed(2)}`

  return (
    <AppLayout
      title={bus ? `${bus.regNumber}${bus.displayName ? ` — ${bus.displayName}` : ''}` : 'Bus Details'}
      subtitle="Trips, ticketing, and financial overview"
    >
      <div className="space-y-6">
        {/* Top Bar */}
        <div className="flex flex-wrap items-center justify-between gap-4">
          <Button variant="outline" size="sm" onClick={() => navigate(-1)} className="gap-1.5">
            <ArrowLeft size={14} />
            Back
          </Button>

          <div className="flex items-center gap-3">
            <div className="flex items-center gap-2 bg-white border border-slate-200 rounded-lg px-3 py-1.5 text-xs">
              <Calendar size={14} className="text-slate-400" />
              <input
                type="date"
                value={date}
                onChange={(e) => setDate(e.target.value)}
                className="outline-none text-slate-700 bg-transparent"
              />
            </div>
            <Button variant="outline" size="sm" onClick={fetchData} disabled={loading} className="gap-1.5">
              <RefreshCw size={14} className={loading ? 'animate-spin' : ''} />
              Refresh
            </Button>
          </div>
        </div>

        {/* Bus Info Banner */}
        {bus && (
          <div className="bg-white border border-slate-100 rounded-xl p-5 flex flex-wrap items-center justify-between gap-4 shadow-card">
            <div className="flex items-center gap-4">
              <div className="w-11 h-11 rounded-xl bg-blue-50 text-brand flex items-center justify-center">
                <Bus size={22} />
              </div>
              <div>
                <div className="flex items-center gap-2.5">
                  <h2 className="text-base font-bold text-slate-900">{bus.regNumber}</h2>
                  {bus.displayName && (
                    <span className="text-xs text-slate-500 font-medium">({bus.displayName})</span>
                  )}
                  <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-medium ${
                    bus.status === 'online'
                      ? 'bg-green-50 text-green-700 border border-green-200'
                      : 'bg-slate-100 text-slate-600 border border-slate-200'
                  }`}>
                    <span className={`w-1.5 h-1.5 rounded-full ${bus.status === 'online' ? 'bg-green-500' : 'bg-slate-400'}`} />
                    {bus.status === 'online' ? 'Online' : 'Offline'}
                  </span>
                </div>
                <p className="text-xs text-slate-500 mt-0.5">
                  Bus ID: <span className="font-mono font-semibold text-slate-700">{bus.busId || '—'}</span>
                  {' · '}Type: <span className="capitalize">{bus.busType}</span>
                  {' · '}Contact: {bus.contactName} ({bus.contactNumber})
                </p>
              </div>
            </div>
          </div>
        )}

        {/* Finance Summary Cards */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4">
          <StatCard
            icon={IndianRupee}
            theme="green"
            label="Total Collection"
            value={formatCurrency(summary?.totalCollection)}
            sub={`${summary?.ticketsIssued || 0} tickets issued`}
          />
          <StatCard
            icon={Wallet}
            theme="blue"
            label="UPI Collection"
            value={formatCurrency(summary?.upiTotal)}
            sub="Digital payments"
          />
          <StatCard
            icon={IndianRupee}
            theme="amber"
            label="Cash Collection"
            value={formatCurrency(summary?.cashTotal)}
            sub="Cash in hand"
          />
          <StatCard
            icon={Receipt}
            theme="red"
            label="Total Expenses"
            value={formatCurrency(summary?.totalExpenses)}
            sub={`${expenses.length} entries on ${date}`}
          />
          <StatCard
            icon={Ticket}
            theme="purple"
            label="Net Cash Handover"
            value={formatCurrency(summary?.netCashHandover)}
            sub={`Shift: ${summary?.shift?.status || 'open'}`}
          />
        </div>

        {/* Tabs */}
        <div className="border-b border-slate-200">
          <Tabs
            tabs={[
              { id: 'trips', label: `Trips & Tickets (${tickets.length})` },
              { id: 'route', label: `Route & Stops (${routeDetails?.stops?.length || 0})` },
              { id: 'expenses', label: `Expenses (${expenses.length})` },
            ]}
            active={activeTab}
            onChange={setActiveTab}
            variant="underline"
          />
        </div>

        {activeTab === 'trips' && (
          <div className="space-y-6">
            {/* Assigned Trips */}
            <div className="bg-white border border-slate-100 rounded-xl overflow-hidden shadow-card">
              <div className="px-5 py-3.5 border-b border-slate-100 flex items-center justify-between">
                <h3 className="text-sm font-semibold text-slate-900">
                  Assigned Trips ({bus?.schedules?.length || 0})
                </h3>
              </div>
              {!bus?.schedules?.length ? (
                <div className="p-8">
                  <EmptyState
                    icon={Clock}
                    title="No assigned trips"
                    description="No trips are currently assigned to this bus."
                  />
                </div>
              ) : (
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="bg-slate-50 border-b border-slate-100 text-[11px] font-semibold text-slate-500 uppercase">
                      <th className="px-5 py-3">Trip Name</th>
                      <th className="px-5 py-3">Start Time</th>
                      <th className="px-5 py-3">End Time</th>
                      <th className="px-5 py-3">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {bus.schedules.map((tr) => (
                      <tr key={tr.id} className="hover:bg-slate-50/50">
                        <td className="px-5 py-3.5 font-medium text-slate-900">{tr.name}</td>
                        <td className="px-5 py-3.5 font-mono text-slate-600">{tr.startTime || '—'}</td>
                        <td className="px-5 py-3.5 font-mono text-slate-600">{tr.endTime || '—'}</td>
                        <td className="px-5 py-3.5">
                          <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-medium bg-green-50 text-green-700 border border-green-200 capitalize">
                            {tr.status || 'active'}
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>

            {/* Live Trips */}
            <div className="bg-white border border-slate-100 rounded-xl overflow-hidden shadow-card">
              <div className="px-5 py-3.5 border-b border-slate-100 flex items-center justify-between">
                <h3 className="text-sm font-semibold text-slate-900">Live Trips ({liveTrips.length})</h3>
              </div>
              {liveTrips.length === 0 ? (
                <div className="p-8">
                  <EmptyState
                    icon={Bus}
                    title="No live trips"
                    description="There are currently no active live trips for this bus."
                  />
                </div>
              ) : (
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="bg-slate-50 border-b border-slate-100 text-[11px] font-semibold text-slate-500 uppercase">
                      <th className="px-5 py-3">Route</th>
                      <th className="px-5 py-3">Driver / Conductor</th>
                      <th className="px-5 py-3">Tickets</th>
                      <th className="px-5 py-3">Passengers</th>
                      <th className="px-5 py-3 text-right">Collection</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {liveTrips.map((t) => (
                      <tr key={t.id} className="hover:bg-slate-50/50">
                        <td className="px-5 py-3.5 font-medium text-slate-900">
                          {t.route?.name || t.tripLabel || '—'}
                        </td>
                        <td className="px-5 py-3.5 text-slate-600">
                          {t.driver?.full_name || '—'} / {t.conductor?.full_name || '—'}
                        </td>
                        <td className="px-5 py-3.5">{t.stats?.ticketCount || 0}</td>
                        <td className="px-5 py-3.5">{t.stats?.passengerCount || 0}</td>
                        <td className="px-5 py-3.5 text-right font-semibold text-emerald-700">
                          {formatCurrency(t.stats?.totalCollection)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>

            {/* Tickets List */}
            <div className="bg-white border border-slate-100 rounded-xl overflow-hidden shadow-card">
              <div className="px-5 py-3.5 border-b border-slate-100">
                <h3 className="text-sm font-semibold text-slate-900">Recent Tickets ({tickets.length})</h3>
              </div>
              {tickets.length === 0 ? (
                <div className="p-8">
                  <EmptyState
                    icon={Ticket}
                    title="No tickets issued"
                    description="Tickets issued on this bus from the mobile app will appear here."
                  />
                </div>
              ) : (
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="bg-slate-50 border-b border-slate-100 text-[11px] font-semibold text-slate-500 uppercase">
                      <th className="px-5 py-3">Ticket Code</th>
                      <th className="px-5 py-3">From → To</th>
                      <th className="px-5 py-3">Passengers</th>
                      <th className="px-5 py-3">Payment</th>
                      <th className="px-5 py-3">Issued At</th>
                      <th className="px-5 py-3 text-right">Fare</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {tickets.map((tk) => (
                      <tr key={tk.id} className="hover:bg-slate-50/50">
                        <td className="px-5 py-3.5 font-mono font-semibold text-slate-800">{tk.ticketCode}</td>
                        <td className="px-5 py-3.5 text-slate-700">
                          {tk.fromStop?.name || '—'} → {tk.toStop?.name || '—'}
                        </td>
                        <td className="px-5 py-3.5 capitalize">
                          {tk.passengerCount} ({tk.passengerType})
                        </td>
                        <td className="px-5 py-3.5 uppercase">
                          <span className="px-2 py-0.5 rounded bg-slate-100 text-slate-700 font-medium text-[10px]">
                            {tk.paymentMethod}
                          </span>
                        </td>
                        <td className="px-5 py-3.5 text-slate-500">
                          {tk.issuedAt ? new Date(tk.issuedAt).toLocaleString() : '—'}
                        </td>
                        <td className="px-5 py-3.5 text-right font-semibold text-slate-900">
                          {formatCurrency(tk.fareAmount)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
          </div>
        )}

        {activeTab === 'route' && (
          <div className="bg-white border border-slate-100 rounded-xl overflow-hidden shadow-card">
            <div className="px-5 py-3.5 border-b border-slate-100 flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-sm font-semibold text-slate-900">
                  {routeDetails ? `${routeDetails.name} (${routeDetails.code})` : 'Assigned Route & Stops'}
                </h3>
                {routeDetails && (
                  <p className="text-xs text-slate-500 mt-0.5">
                    {routeDetails.distance ? `${routeDetails.distance} km` : '—'} · {routeDetails.estimatedDuration || '—'} · <span className="capitalize">{routeDetails.routeType}</span>
                  </p>
                )}
              </div>
            </div>
            {!routeDetails || !routeDetails.stops?.length ? (
              <div className="p-8">
                <EmptyState
                  icon={MapPin}
                  title="No route or stops assigned"
                  description="Assign a route to this bus to view its stops here."
                />
              </div>
            ) : (
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-100 text-[11px] font-semibold text-slate-500 uppercase">
                    <th className="px-5 py-3">Seq</th>
                    <th className="px-5 py-3">Stop Name</th>
                    <th className="px-5 py-3">Malayalam</th>
                    <th className="px-5 py-3">Coordinates</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {routeDetails.stops.map((st, idx) => (
                    <tr key={st.id} className="hover:bg-slate-50/50">
                      <td className="px-5 py-3.5 font-semibold text-slate-700">{st.RouteStop?.sequenceOrder ?? idx + 1}</td>
                      <td className="px-5 py-3.5 font-medium text-slate-900">{st.name}</td>
                      <td className="px-5 py-3.5 text-slate-600">{st.nameMl || st.name_ml || '—'}</td>
                      <td className="px-5 py-3.5 font-mono text-slate-500">
                        {st.latitude && st.longitude ? `${Number(st.latitude).toFixed(5)}, ${Number(st.longitude).toFixed(5)}` : '—'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        )}

        {activeTab === 'expenses' && (
          <div className="bg-white border border-slate-100 rounded-xl overflow-hidden shadow-card">
            <div className="px-5 py-3.5 border-b border-slate-100">
              <h3 className="text-sm font-semibold text-slate-900">Expenses on {date}</h3>
            </div>
            {expenses.length === 0 ? (
              <div className="p-8">
                <EmptyState
                  icon={Receipt}
                  title="No expenses recorded"
                  description={`No expenses were recorded for this bus on ${date}.`}
                />
              </div>
            ) : (
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-100 text-[11px] font-semibold text-slate-500 uppercase">
                    <th className="px-5 py-3">Category</th>
                    <th className="px-5 py-3">Notes</th>
                    <th className="px-5 py-3">Recorded By</th>
                    <th className="px-5 py-3">Time</th>
                    <th className="px-5 py-3 text-right">Amount</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {expenses.map((ex) => (
                    <tr key={ex.id} className="hover:bg-slate-50/50">
                      <td className="px-5 py-3.5 capitalize font-semibold text-slate-800">{ex.category}</td>
                      <td className="px-5 py-3.5 text-slate-600">{ex.notes || '—'}</td>
                      <td className="px-5 py-3.5 text-slate-600">{ex.recorder?.full_name || '—'}</td>
                      <td className="px-5 py-3.5 text-slate-500">
                        {ex.recordedAt ? new Date(ex.recordedAt).toLocaleTimeString() : '—'}
                      </td>
                      <td className="px-5 py-3.5 text-right font-semibold text-red-600">
                        {formatCurrency(ex.amount)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        )}
      </div>
    </AppLayout>
  )
}
