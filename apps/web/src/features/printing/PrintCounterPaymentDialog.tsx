import { useRef, useState } from 'react'
import { Button } from '../../components/ui'
import { notifyPaymentUpdate } from '../payments/payment-updates'
import { PrintingDialog } from './PrintingDialog'
import { printingApi, type PrintRequest } from './printing-api'

const field = 'mt-2 min-h-11 w-full rounded-xl border border-slate-300 bg-transparent px-3 dark:border-white/20'

export function PrintCounterPaymentDialog({
  row,
  onClose,
  onSaved,
}: {
  row: PrintRequest
  onClose: () => void
  onSaved: () => Promise<unknown>
}) {
  const balance = Number(row.balance ?? row.calculated_cost)
  const [amount, setAmount] = useState(balance.toFixed(2))
  const [review, setReview] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const retry = useRef({ payload: '', key: crypto.randomUUID() })
  const saving = useRef(false)
  const valid = /^(0|[1-9]\d*)(\.\d{1,2})?$/.test(amount) && Number(amount) > 0 && Number(amount) <= balance

  async function save() {
    if (!valid || saving.current) return
    saving.current = true
    setBusy(true)
    setError('')
    const payload = JSON.stringify([amount, row.row_version])
    if (retry.current.payload !== payload) retry.current = { payload, key: crypto.randomUUID() }
    try {
      await printingApi.cash(row, amount, retry.current.key)
      notifyPaymentUpdate()
      await onSaved()
      onClose()
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Unable to save. Refresh the bill and try again.')
    } finally {
      saving.current = false
      setBusy(false)
    }
  }

  return (
    <PrintingDialog
      title={review ? 'Review counter cash payment' : 'Receive counter cash payment'}
      onClose={() => {
        if (!busy) onClose()
      }}
    >
      <p className="text-sm opacity-70">
        Request #{row.request_id} · {row.file_name}
      </p>
      <div className="my-4 flex items-center justify-between rounded-xl bg-slate-100 p-4 dark:bg-white/5">
        <span>Remaining balance</span>
        <strong className="text-xl tabular-nums">₱{balance.toFixed(2)}</strong>
      </div>
      {error && (
        <p role="alert" className="mb-4 rounded-xl bg-red-700 p-3 text-sm text-white">
          {error}
        </p>
      )}
      {!review ? (
        <>
          <label className="block font-semibold">
            Cash received now
            <input
              className={field}
              inputMode="decimal"
              value={amount}
              onChange={e => setAmount(e.target.value)}
            />
          </label>
          <p className="mt-3 text-sm">
            Balance after payment: <strong>₱{Math.max(0, balance - Number(amount || 0)).toFixed(2)}</strong>. The payment record covers only cash received.
          </p>
          <Button className="mt-5 w-full" disabled={!valid} onClick={() => setReview(true)}>
            Review cash payment
          </Button>
        </>
      ) : (
        <>
          <dl className="space-y-3 text-sm">
            <div className="flex justify-between gap-3">
              <dt>Action</dt>
              <dd className="font-semibold">Receive cash</dd>
            </div>
            <div className="flex justify-between gap-3">
              <dt>Cash received</dt>
              <dd className="font-semibold tabular-nums">₱{Number(amount).toFixed(2)}</dd>
            </div>
            <div className="flex justify-between gap-3">
              <dt>Balance after payment</dt>
              <dd className="font-semibold tabular-nums">₱{Math.max(0, balance - Number(amount)).toFixed(2)}</dd>
            </div>
          </dl>
          <p className="mt-5 rounded-xl border p-3 text-sm">Confirm that you received this cash before saving.</p>
          <div className="mt-5 grid grid-cols-2 gap-3">
            <Button variant="secondary" disabled={busy} onClick={() => setReview(false)}>
              Back
            </Button>
            <Button disabled={busy} onClick={() => void save()}>
              {busy ? 'Saving…' : 'Confirm cash received'}
            </Button>
          </div>
        </>
      )}
    </PrintingDialog>
  )
}
