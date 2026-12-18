import { useCallback, useEffect, useState } from 'react'
import { ShieldCheck, UserPlus, Pencil, AlertTriangle, RefreshCw, Eye, EyeOff, Check, Ban } from 'lucide-react'
import clsx from 'clsx'
import AppLayout from '@/components/layout/AppLayout'
import { teamApi } from '@/api'
import { Button, EmptyState, Modal, Input, Checkbox } from '@/components/ui'

/**
 * Settings → Team & permissions (main superadmin only).
 * Add website accounts for your team with a ready-made role, plus two extra tick-boxes for the
 * risky actions. Accounts are never deleted — switch them off instead.
 */
const errMsg = (err, fallback) => err?.response?.data?.message || fallback
const when = (d) => (d ? new Date(d).toLocaleString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : 'Never')
const ROLE_TONE = {
  support: 'bg-sky-50 text-sky-700 border-sky-200',
  data_entry: 'bg-violet-50 text-violet-700 border-violet-200',
  manager: 'bg-amber-50 text-amber-800 border-amber-200',
}

export default function TeamPage() {
  const [team, setTeam] = useState([])
  const [roles, setRoles] = useState([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState(null)
  const [editing, setEditing] = useState(null) // null | 'new' | member
  const [busy, setBusy] = useState(null)

  const load = useCallback(async () => {
    setLoading(true)
    try {
      const res = await teamApi.list()
      setTeam(res.data?.team || [])
      setRoles(res.data?.roles || [])
      setError(null)
    } catch (err) {
      setError(errMsg(err, 'Could not load your team.'))
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    load()
  }, [load])

  const toggleActive = async (m) => {
    setBusy(m.id)
    try {
      await teamApi.update(m.id, { status: m.status === 'active' ? 'inactive' : 'active' })
      await load()
    } catch (err) {
      setError(errMsg(err, 'Could not change this account.'))
    } finally {
      setBusy(null)
    }
  }

  const roleOf = (key) => roles.find((r) => r.key === key)

  return (
    <AppLayout title="Team & permissions" subtitle="Website accounts for your team, each with a ready-made role">
      <div className="p-6 max-w-screen-lg space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="text-sm text-slate-600 max-w-2xl">
            Your team signs in to this website with their email and the password you set. Their role decides which sections they see and
            whether they can change things. <b>Confirm deletions</b> and <b>Merge stops</b> are separate permissions.
          </p>
          <div className="flex gap-2">
            <Button variant="outline" size="sm" onClick={load} disabled={loading}>
              <RefreshCw className={loading ? 'animate-spin' : ''} />
              Refresh
            </Button>
            <Button size="sm" onClick={() => setEditing('new')}>
              <UserPlus />
              Add team member
            </Button>
          </div>
        </div>

        {error && (
          <div className="flex items-start gap-3 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
            <AlertTriangle size={16} className="mt-0.5 shrink-0" />
            <span className="flex-1">{error}</span>
          </div>
        )}

        {/* the ready-made roles */}
        {roles.length > 0 && (
          <div className="grid gap-3 md:grid-cols-3">
            {roles.map((r) => (
              <div key={r.key} className="rounded-xl border border-slate-200 bg-white p-4 shadow-card">
                <span className={clsx('inline-block rounded-full border px-2 py-0.5 text-[11px] font-semibold', ROLE_TONE[r.key])}>{r.label}</span>
                <p className="mt-2 text-xs text-slate-500">{r.description}</p>
                <ul className="mt-3 space-y-1">
                  {r.areas.map((a) => (
                    <li key={a.area} className="flex items-center justify-between text-xs">
                      <span className="text-slate-700">{a.label}</span>
                      <span className={clsx('font-semibold', a.level === 'edit' ? 'text-emerald-700' : 'text-slate-400')}>
                        {a.level === 'edit' ? 'Can edit' : 'View only'}
                      </span>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        )}

        {/* members */}
        <section className="space-y-3">
          <h2 className="text-sm font-semibold text-slate-500 uppercase tracking-wide">Team ({team.length})</h2>
          {!loading && !team.length && !error ? (
            <div className="bg-white border border-slate-200/70 rounded-xl shadow-card">
              <EmptyState
                icon={ShieldCheck}
                title="No team members yet"
                description="Add people who help you run Nool, and choose what each of them can do."
                action={
                  <Button size="sm" onClick={() => setEditing('new')}>
                    <UserPlus />
                    Add team member
                  </Button>
                }
              />
            </div>
          ) : null}
          {team.map((m) => {
            const p = m.permissions || {}
            const off = m.status !== 'active'
            return (
              <div key={m.id} className={clsx('rounded-xl border bg-white p-4 shadow-card flex flex-wrap items-center gap-4', off ? 'border-slate-200 opacity-70' : 'border-slate-200')}>
                <div className="w-10 h-10 rounded-full bg-slate-900 text-amber-300 flex items-center justify-center text-sm font-bold shrink-0">
                  {String(m.fullName || '?')
                    .split(/\s+/)
                    .map((x) => x[0])
                    .slice(0, 2)
                    .join('')
                    .toUpperCase()}
                </div>
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <p className="font-semibold text-slate-900">{m.fullName}</p>
                    <span className={clsx('rounded-full border px-2 py-0.5 text-[11px] font-semibold', ROLE_TONE[p.role] || 'bg-slate-50 text-slate-600 border-slate-200')}>
                      {p.label}
                    </span>
                    {p.confirmDeletions && <span className="rounded-full bg-red-50 border border-red-200 px-2 py-0.5 text-[11px] font-semibold text-red-700">Confirm deletions</span>}
                    {p.mergeStops && <span className="rounded-full bg-orange-50 border border-orange-200 px-2 py-0.5 text-[11px] font-semibold text-orange-700">Merge stops</span>}
                    {off && <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-semibold text-slate-600">Switched off</span>}
                  </div>
                  <p className="text-xs text-slate-500 mt-1">
                    {m.email}
                    {m.phone ? ` · ${m.phone}` : ''} · Last sign-in {when(m.lastLoginAt)}
                  </p>
                </div>
                <div className="flex gap-2">
                  <Button variant="outline" size="sm" onClick={() => setEditing(m)}>
                    <Pencil />
                    Edit
                  </Button>
                  <Button variant="outline" size="sm" onClick={() => toggleActive(m)} disabled={busy === m.id}>
                    {off ? <Check /> : <Ban />}
                    {off ? 'Switch on' : 'Switch off'}
                  </Button>
                </div>
              </div>
            )
          })}
        </section>
      </div>

      <MemberForm
        open={Boolean(editing)}
        member={editing && editing !== 'new' ? editing : null}
        roles={roles}
        roleOf={roleOf}
        onClose={() => setEditing(null)}
        onSaved={() => {
          setEditing(null)
          load()
        }}
      />
    </AppLayout>
  )
}

function MemberForm({ open, member, roles, onClose, onSaved }) {
  const editing = Boolean(member)
  const [fullName, setFullName] = useState('')
  const [email, setEmail] = useState('')
  const [phone, setPhone] = useState('')
  const [password, setPassword] = useState('')
  const [showPw, setShowPw] = useState(false)
  const [adminRole, setAdminRole] = useState('support')
  const [confirmDeletions, setConfirmDeletions] = useState(false)
  const [mergeStops, setMergeStops] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState(null)

  useEffect(() => {
    if (!open) return
    setFullName(member?.fullName || '')
    setEmail(member?.email || '')
    setPhone(member?.phone || '')
    setPassword('')
    setShowPw(false)
    setAdminRole(member?.permissions?.role || 'support')
    setConfirmDeletions(Boolean(member?.permissions?.confirmDeletions))
    setMergeStops(Boolean(member?.permissions?.mergeStops))
    setError(null)
  }, [open, member])

  const save = async () => {
    setError(null)
    if (!editing && password.length < 8) {
      setError('Use a password of at least 8 characters.')
      return
    }
    if (editing && password && password.length < 8) {
      setError('Use a password of at least 8 characters, or leave it empty to keep the current one.')
      return
    }
    setSaving(true)
    try {
      const body = { fullName, email, phone, adminRole, confirmDeletions, mergeStops, ...(password ? { password } : {}) }
      if (editing) await teamApi.update(member.id, body)
      else await teamApi.create(body)
      onSaved()
    } catch (err) {
      setError(errMsg(err, 'Could not save.'))
    } finally {
      setSaving(false)
    }
  }

  return (
    <Modal open={open} onClose={() => !saving && onClose()} title={editing ? `Edit ${member?.fullName}` : 'Add team member'} width="max-w-xl">
      <div className="space-y-4 text-left">
        <div className="grid gap-3 sm:grid-cols-2">
          <Input label="Name" value={fullName} onChange={(e) => setFullName(e.target.value)} placeholder="e.g. Anu Joseph" />
          <Input label="Phone (optional)" value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="10-digit mobile" />
        </div>
        <Input label="Email (used to sign in)" type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="name@company.com" />
        <div>
          <Input
            label={editing ? 'New password (leave empty to keep the current one)' : 'Password'}
            type={showPw ? 'text' : 'password'}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            placeholder="At least 8 characters"
            suffix={
              <button type="button" onClick={() => setShowPw((v) => !v)} className="text-slate-400 hover:text-slate-700" aria-label={showPw ? 'Hide password' : 'Show password'}>
                {showPw ? <EyeOff size={14} /> : <Eye size={14} />}
              </button>
            }
          />
          {!editing && <p className="mt-1 text-[11px] text-slate-500">Share this password with them. They sign in with their email.</p>}
        </div>

        <div>
          <p className="text-xs font-medium text-slate-600 mb-2">Role</p>
          <div className="grid gap-2 sm:grid-cols-3">
            {roles.map((r) => {
              const on = adminRole === r.key
              return (
                <button
                  key={r.key}
                  type="button"
                  onClick={() => setAdminRole(r.key)}
                  className={clsx(
                    'rounded-xl border p-3 text-left transition-colors',
                    on ? 'border-slate-900 bg-slate-900 text-white' : 'border-slate-200 bg-white hover:border-slate-400'
                  )}
                >
                  <p className="text-sm font-semibold">{r.label}</p>
                  <p className={clsx('mt-1 text-[11px] leading-snug', on ? 'text-slate-300' : 'text-slate-500')}>{r.description}</p>
                </button>
              )
            })}
          </div>
        </div>

        <div className="rounded-xl border border-red-100 bg-red-50/40 p-3 space-y-2.5">
          <p className="text-xs font-semibold text-red-800">Risky actions (off unless you tick them)</p>
          <Checkbox label="Confirm deletions — can confirm or restore buses and trips owners deleted" checked={confirmDeletions} onChange={(e) => setConfirmDeletions(e.target.checked)} />
          <Checkbox label="Merge stops — can merge duplicate stops in Master Data" checked={mergeStops} onChange={(e) => setMergeStops(e.target.checked)} />
          <p className="text-[11px] text-slate-500">Confirm deletions also needs a role that can see Deletion requests; Merge stops needs a role that can edit Master Data.</p>
        </div>

        {error && (
          <div className="flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">
            <AlertTriangle size={14} className="mt-0.5 shrink-0" />
            <span>{error}</span>
          </div>
        )}

        <div className="flex justify-end gap-2 pt-1">
          <Button variant="outline" onClick={onClose} disabled={saving}>
            Cancel
          </Button>
          <Button onClick={save} loading={saving} disabled={saving}>
            {editing ? 'Save changes' : 'Add to team'}
          </Button>
        </div>
      </div>
    </Modal>
  )
}
