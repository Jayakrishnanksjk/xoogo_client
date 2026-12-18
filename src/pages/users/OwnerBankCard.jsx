import { useCallback, useEffect, useState } from 'react'
import { Landmark, Eye, EyeOff, LockOpen, AlertTriangle, Copy } from 'lucide-react'
import { ownersApi } from '@/api'
import { Button, Modal } from '@/components/ui'

/**
 * Owner's bank account (main superadmin only).
 * The owner adds it once in the app, where it is then locked. When they ask support to change it,
 * "Unlock for re-entry" keeps the current details (marked replaced) and lets them add new ones.
 */
const when = (d) => (d ? new Date(d).toLocaleString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '—')
const errMsg = (err, fb) => err?.response?.data?.message || fb

export default function OwnerBankCard({ ownerId }) {
  const [data, setData] = useState(null)
  const [error, setError] = useState(null)
  const [full, setFull] = useState(null)
  const [busy, setBusy] = useState(false)
  const [confirm, setConfirm] = useState(false)

  const load = useCallback(async () => {
    try {
      const res = await ownersApi.bank(ownerId)
      setData(res.data)
      setError(null)
    } catch (err) {
      setError(errMsg(err, 'Could not load bank details.'))
    }
  }, [ownerId])

  useEffect(() => {
    load()
    setFull(null)
  }, [load])

  const reveal = async () => {
    if (full) return setFull(null)
    setBusy(true)
    try {
      const res = await ownersApi.revealBank(ownerId)
      setFull(res.data?.accountNumber || null)
    } catch (err) {
      setError(errMsg(err, 'Could not show the account number.'))
    } finally {
      setBusy(false)
    }
  }

  const unlock = async () => {
    setBusy(true)
    try {
      await ownersApi.unlockBank(ownerId)
      setConfirm(false)
      setFull(null)
      await load()
    } catch (err) {
      setError(errMsg(err, 'Could not unlock.'))
    } finally {
      setBusy(false)
    }
  }

  const bank = data?.bank
  return (
    <div className="bg-white border border-slate-200/70 rounded-xl shadow-card p-5">
      <div className="flex items-center gap-2 mb-3">
        <Landmark size={16} className="text-slate-500" />
        <h3 className="text-sm font-semibold text-slate-900">Bank account</h3>
        {bank && <span className="ml-1 rounded-full bg-emerald-50 border border-emerald-200 px-2 py-0.5 text-[11px] font-semibold text-emerald-700">Locked in app</span>}
      </div>
      {error && (
        <div className="mb-3 flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">
          <AlertTriangle size={14} className="mt-0.5 shrink-0" />
          <span>{error}</span>
        </div>
      )}
      {!data && !error ? (
        <div className="h-16 rounded-lg bg-slate-50 animate-pulse" />
      ) : bank ? (
        <div className="flex flex-wrap items-end gap-6">
          <div>
            <p className="text-[11px] font-semibold text-slate-400 uppercase tracking-wide">{bank.bankName || 'Bank'}</p>
            <p className="mt-1 text-lg font-bold tracking-wider text-slate-900 tabular-nums">{full || `XXXX XXXX ${bank.last4}`}</p>
            <p className="text-xs text-slate-500 mt-1">
              {bank.holderName} · IFSC {bank.ifsc} · added {when(bank.addedAt)}
            </p>
          </div>
          <div className="flex gap-2 ml-auto">
            <Button variant="outline" size="sm" onClick={reveal} disabled={busy}>
              {full ? <EyeOff /> : <Eye />}
              {full ? 'Hide' : 'Show full number'}
            </Button>
            {full && (
              <Button variant="outline" size="sm" onClick={() => navigator.clipboard?.writeText(full)}>
                <Copy />
                Copy
              </Button>
            )}
            <Button variant="outline" size="sm" onClick={() => setConfirm(true)} disabled={busy}>
              <LockOpen />
              Unlock for re-entry
            </Button>
          </div>
        </div>
      ) : (
        <p className="text-sm text-slate-500">The owner hasn’t added a bank account in the app yet.</p>
      )}
      {data?.history?.length ? (
        <p className="mt-3 text-[11px] text-slate-400">
          Earlier accounts: {data.history.map((h) => `XXXX ${h.last4} (${h.ifsc}, replaced ${when(h.unlockedAt)})`).join(' · ')}
        </p>
      ) : null}

      <Modal open={confirm} onClose={() => !busy && setConfirm(false)} title="Unlock bank account?" width="max-w-md">
        <div className="space-y-4 text-sm text-slate-700 text-left">
          <p>
            The owner will be able to enter a new bank account in the app. The current one (ending <b>{bank?.last4}</b>) is kept in the history, not
            deleted.
          </p>
          <p className="text-slate-500">Only do this after confirming with the owner (for example by calling their registered number).</p>
          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={() => setConfirm(false)} disabled={busy}>
              Cancel
            </Button>
            <Button onClick={unlock} loading={busy} disabled={busy}>
              Unlock
            </Button>
          </div>
        </div>
      </Modal>
    </div>
  )
}
