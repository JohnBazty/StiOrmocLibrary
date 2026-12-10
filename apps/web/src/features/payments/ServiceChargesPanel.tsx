import { useEffect, useRef, useState } from 'react'
import { RotateCcw } from 'lucide-react'
import { RefreshButton } from '../../components/RefreshButton'
import { ResponsiveTable } from '../../components/ResponsiveTable'
import { RequiredMark, Button, NoticeBanner, SectionCard, cn } from '../../components/ui'
import { PrintingDialog } from '../printing/PrintingDialog'
import { GcashReferenceInput, type GcashReferenceStatus } from './GcashReferenceInput'
import { PaymentAction } from './PaymentAction'
import { notifyPaymentUpdate, usePaymentUpdates } from './payment-updates'
import { formatGcashReference, paymentRequest } from './payments-api'

type Charge = {
  chargeId: number
  userName: string
  schoolId: string
  description: string
  assessed: number
  paid: number
  balance: number
  status: string
  version: number
  receipts: Array<{ servicePaymentId: number; receiptNumber: string; amountPaid: number; status: string }>
}

export async function downloadServiceReceipt(id: number, admin = false) {
  const response = await fetch(`/api/v1/${admin ? 'admin' : 'user'}/service-charges/receipts/${id}/pdf`, {
    credentials: 'include',
    headers: { Accept: 'application/pdf' },
  })
  if (!response.ok || !response.headers.get('content-type')?.includes('application/pdf')) {
    throw new Error('Unable to download the payment record.')
  }
  const url = URL.createObjectURL(await response.blob())
  const link = document.createElement('a')
  link.href = url
  link.download = `service-payment-${id}.pdf`
  link.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

const field = 'sl-input mt-2'

export function ServiceChargesPanel({
  admin = false,
  canManage = false,
  className = 'mt-6',
}: {
  admin?: boolean
  canManage?: boolean
  className?: string
}) {
  const path = `${admin ? 'admin' : 'user'}/service-charges`
  const [rows, setRows] = useState<Charge[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [page, setPage] = useState(1)
  const [total, setTotal] = useState(0)
  const [dialog, setDialog] = useState<'create' | 'cash' | 'cancel' | 'reverse' | null>(null)
  const [selected, setSelected] = useState<Charge | null>(null)
  const [reversingReceipt, setReversingReceipt] = useState<{ servicePaymentId: number; receiptNumber: string; amountPaid: number } | null>(null)
  const [schoolId, setSchoolId] = useState('')
  const [description, setDescription] = useState('')
  const [amount, setAmount] = useState('')
  const [method, setMethod] = useState<'Cash' | 'GCash'>('Cash')
  const [gcashRef, setGcashRef] = useState('')
  const [refStatus, setRefStatus] = useState<GcashReferenceStatus>('idle')
  const [reason, setReason] = useState('')
  const [review, setReview] = useState(false)
  const [busy, setBusy] = useState(false)
  const [formError, setFormError] = useState('')
  const [version, setVersion] = useState(0)
  const retry = useRef({ payload: '', key: crypto.randomUUID() })
  const saving = useRef(false)

  async function load() {
    try {
      const response = await fetch(`/api/v1/${path}?page=${page}`, {
        credentials: 'include',
        headers: { Accept: 'application/json' },
      })
      const payload = await response.json()
      if (!response.ok || !payload.success) throw new Error(payload.message ?? 'Unable to load service charges.')
      setRows(payload.data)
      setTotal(payload.meta?.pagination?.total ?? payload.data.length)
      setError('')
      setVersion(v => v + 1)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Unable to load service charges.')
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    void load()
  }, [page])
  usePaymentUpdates(load)

  function open(action: 'create' | 'cash' | 'cancel', row?: Charge) {
    setSelected(row ?? null)
    setReversingReceipt(null)
    setAmount(row ? row.balance.toFixed(2) : '')
    setMethod('Cash')
    setGcashRef('')
    setRefStatus('idle')
    setSchoolId('')
    setDescription('')
    setReason('')
    setFormError('')
    setReview(false)
    setDialog(action)
  }

  function openReverse(row: Charge, receipt: { servicePaymentId: number; receiptNumber: string; amountPaid: number }) {
    setSelected(row)
    setReversingReceipt(receipt)
    setReason('')
    setFormError('')
    setReview(false)
    setDialog('reverse')
  }

  const gcashValid = method === 'Cash' || (gcashRef.length === 13 && refStatus !== 'duplicate' && refStatus !== 'checking')
  const valid =
    dialog === 'cancel'
      ? reason.trim().length >= 3
      : dialog === 'reverse'
        ? reason.trim().length >= 10
        : /^(0|[1-9]\d*)(\.\d{1,2})?$/.test(amount) &&
          Number(amount) > 0 &&
          (dialog === 'cash'
            ? Number(amount) <= Number(selected?.balance) && gcashValid
            : schoolId.trim().length > 0 && description.trim().length >= 3)

  async function save() {
    if (!valid || saving.current) return
    saving.current = true
    setBusy(true)
    setFormError('')
    const payload = JSON.stringify([dialog, selected?.chargeId, reversingReceipt?.servicePaymentId, schoolId, description, amount, method, gcashRef, reason])
    if (retry.current.payload !== payload) retry.current = { payload, key: crypto.randomUUID() }
    try {
      if (dialog === 'create') {
        await paymentRequest(path, { school_id: schoolId.trim(), description, amount, request_key: retry.current.key })
      } else if (dialog === 'cash') {
        await paymentRequest(`${path}/${selected!.chargeId}/cash-payments`, {
          amount_paid: amount,
          request_key: retry.current.key,
          payment_method: method,
          ...(method === 'GCash' ? { gcash_reference: gcashRef } : {}),
        })
      } else if (dialog === 'reverse' && reversingReceipt) {
        await paymentRequest(`${path}/receipts/${reversingReceipt.servicePaymentId}/reverse`, { reason: reason.trim() })
      } else {
        await paymentRequest(`${path}/${selected!.chargeId}/cancel`, { version: selected!.version, reason })
      }
      notifyPaymentUpdate()
      await load()
      setDialog(null)
    } catch (e) {
      setFormError(e instanceof Error ? e.message : 'Unable to save this entry.')
    } finally {
      saving.current = false
      setBusy(false)
    }
  }

  async function download(id: number) {
    setError('')
    try {
      await downloadServiceReceipt(id, admin)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Unable to download payment record.')
    }
  }

  return (
    <SectionCard className={`${className} overflow-hidden`}>
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--sl-border)] px-5 py-4">
        <div>
          <h2 className="font-display text-base font-semibold text-[var(--sl-text-header)]">Other service charges</h2>
          <p className="mt-0.5 text-xs text-[var(--sl-text-secondary)]">Only received money counts as collections.</p>
        </div>
        <div className="flex gap-2">
          <RefreshButton onRefresh={() => load()} variant="secondary" />
          {admin && canManage && <Button onClick={() => open('create')}>Add service charge</Button>}
        </div>
      </div>

      {error && (
        <div className="p-4 pb-0">
          <NoticeBanner tone="error">{error}</NoticeBanner>
        </div>
      )}

      {loading ? (
        <p role="status" className="p-5 text-sm text-[var(--sl-text-secondary)]">
          Loading service charges…
        </p>
      ) : rows.length === 0 ? (
        <p className="p-5 text-sm text-[var(--sl-text-secondary)]">No other service charges.</p>
      ) : (
        <ResponsiveTable label="Service charges">
          <table className="w-full min-w-[640px] text-left text-sm">
            <thead className="border-b border-[var(--sl-border)] bg-[var(--sl-bg-subtle)]">
              <tr>
                {[admin ? 'User / service' : 'Service', 'Assessed', 'Paid', 'Balance', 'Status', 'Actions'].map(label => (
                  <th scope="col" className="px-3 py-2.5" key={label}>
                    {label}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--sl-border)]">
              {rows.map(row => (
                <tr className="align-top" key={row.chargeId}>
                  <td className="max-w-64 p-3">
                    {admin && (
                      <p className="mb-1 font-semibold">
                        {row.userName} · {row.schoolId}
                      </p>
                    )}
                    <p className="break-words">{row.description}</p>
                  </td>
                  <td className="p-3 tabular-nums">₱{row.assessed.toFixed(2)}</td>
                  <td className="p-3 tabular-nums">₱{row.paid.toFixed(2)}</td>
                  <td className="p-3 font-semibold tabular-nums">₱{row.balance.toFixed(2)}</td>
                  <td className="p-3">{row.status}</td>
                  <td className="p-3">
                    <div className="flex flex-wrap gap-2">
                      {admin && row.balance > 0 && row.status !== 'Cancelled' && (
                        <Button variant="secondary" onClick={() => open('cash', row)}>
                          Receive payment
                        </Button>
                      )}
                      {admin && canManage && row.status === 'Unpaid' && row.paid === 0 && (
                        <Button variant="secondary" onClick={() => open('cancel', row)}>
                          Cancel charge
                        </Button>
                      )}
                      {!admin && row.balance > 0 && row.status !== 'Cancelled' && (
                        <PaymentAction kind="Other" targetId={row.chargeId} title={row.description} refreshKey={version} onUpdated={() => void load()} />
                      )}
                      <details>
                        <summary className="min-h-11 cursor-pointer py-3 font-semibold">
                          Payment records ({row.receipts.length})
                        </summary>
                        <div className="space-y-1.5">
                          {row.receipts.map(receipt => (
                            <div key={receipt.servicePaymentId} className="flex flex-wrap items-center gap-2">
                              <button
                                type="button"
                                className="min-h-9 text-left text-xs underline"
                                onClick={() => void download(receipt.servicePaymentId)}
                              >
                                {receipt.receiptNumber} · ₱{receipt.amountPaid.toFixed(2)} · {receipt.status}
                              </button>
                              {admin && canManage && receipt.status === 'Issued' ? (
                                <Button
                                  size="sm"
                                  variant="ghost"
                                  onClick={() => openReverse(row, receipt)}
                                >
                                  <RotateCcw size={13} aria-hidden="true" />
                                  Reverse
                                </Button>
                              ) : null}
                            </div>
                          ))}
                        </div>
                      </details>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </ResponsiveTable>
      )}

      {total > 25 && (
        <div className="flex items-center justify-end gap-3 border-t border-[var(--sl-border)] p-4">
          <Button variant="secondary" disabled={page === 1} onClick={() => setPage(p => p - 1)}>
            Previous
          </Button>
          <span>Page {page}</span>
          <Button variant="secondary" disabled={page * 25 >= total} onClick={() => setPage(p => p + 1)}>
            Next
          </Button>
        </div>
      )}

      {dialog && (
        <PrintingDialog
          title={
            dialog === 'reverse'
              ? 'Reverse payment record'
              : review
                ? 'Review service transaction'
                : dialog === 'create'
                  ? 'New service charge'
                  : dialog === 'cash'
                    ? 'Receive payment at counter'
                    : 'Cancel service charge'
          }
          onClose={() => {
            if (!busy) setDialog(null)
          }}
        >
          {formError && <NoticeBanner tone="error">{formError}</NoticeBanner>}
          {dialog === 'reverse' && reversingReceipt ? (
            <div className="space-y-4">
              <p className="text-sm text-[var(--sl-text-secondary)]">
                Reversing <strong className="font-mono text-[var(--sl-text)]">{reversingReceipt.receiptNumber}</strong> (₱{reversingReceipt.amountPaid.toFixed(2)}) marks the record as Reversed without deleting it and reopens the unpaid balance.
              </p>
              <label className="block text-sm font-semibold">
                Reversal reason (min 10 characters)<RequiredMark />
                <textarea aria-required="true"
                  className={`${field} py-3`}
                  maxLength={1000}
                  value={reason}
                  onChange={e => setReason(e.target.value)}
                />
              </label>
              <div className="grid grid-cols-2 gap-3">
                <Button variant="secondary" disabled={busy} onClick={() => setDialog(null)}>
                  Cancel
                </Button>
                <Button variant="danger" disabled={!valid || busy} onClick={() => void save()}>
                  {busy ? 'Reversing…' : 'Reverse payment record'}
                </Button>
              </div>
            </div>
          ) : !review ? (
            <div className="space-y-4">
              {dialog === 'create' ? (
                <>
                  <label className="block">
                    School ID<RequiredMark />
                    <input aria-required="true" className={field} value={schoolId} maxLength={30} onChange={e => setSchoolId(e.target.value)} />
                  </label>
                  <label className="block">
                    Service and reason<RequiredMark />
                    <textarea aria-required="true" className={`${field} py-3`} value={description} maxLength={1000} onChange={e => setDescription(e.target.value)} />
                  </label>
                  <p className="text-sm text-[var(--sl-text-secondary)]">
                    Use this for a legitimate additional service. Printing and fine charges already have their own bills.
                  </p>
                </>
              ) : (
                <p>
                  {selected?.description} · {selected?.schoolId}
                </p>
              )}

              {dialog === 'cash' ? (
                <div role="group" aria-label="Service charge payment method" className="grid grid-cols-2 gap-2">
                  {(['Cash', 'GCash'] as const).map(opt => (
                    <button
                      key={opt}
                      type="button"
                      aria-pressed={method === opt}
                      onClick={() => setMethod(opt)}
                      className={cn(
                        'min-h-[40px] rounded-[6px] border px-3 py-2 text-sm font-semibold transition',
                        method === opt
                          ? 'border-[#0b5ea2] bg-[#0b5ea2] text-white'
                          : 'border-[var(--sl-border)] bg-[var(--sl-surface)] text-[var(--sl-text)]',
                      )}
                    >
                      {opt === 'Cash' ? 'Cash' : 'GCash (Walk-in)'}
                    </button>
                  ))}
                </div>
              ) : null}

              {dialog === 'cancel' ? (
                <label className="block">
                  Cancellation reason<RequiredMark />
                  <textarea aria-required="true" className={`${field} py-3`} value={reason} maxLength={1000} onChange={e => setReason(e.target.value)} />
                </label>
              ) : (
                <label className="block">
                  {dialog === 'cash' ? `${method} received now` : 'Charge amount'}<RequiredMark />
                  <input aria-required="true" className={field} inputMode="decimal" value={amount} onChange={e => setAmount(e.target.value)} />
                </label>
              )}

              {dialog === 'cash' && method === 'GCash' ? (
                <GcashReferenceInput
                  value={gcashRef}
                  onChange={setGcashRef}
                  scope="admin"
                  disabled={busy}
                  onAvailabilityChange={setRefStatus}
                />
              ) : null}

              <Button className="w-full" disabled={!valid} onClick={() => setReview(true)}>
                Review
              </Button>
            </div>
          ) : (
            <>
              <p className="break-words font-semibold">{dialog === 'create' ? description : selected?.description}</p>
              <p className="mt-3">
                {dialog === 'cancel'
                  ? reason
                  : `${dialog === 'cash' ? `${method} received` : 'Unpaid service charge'}: ₱${Number(amount).toFixed(2)}`}
              </p>
              {dialog === 'cash' && method === 'GCash' ? (
                <p className="mt-1 font-mono text-sm">GCash Ref #: {formatGcashReference(gcashRef)}</p>
              ) : null}
              {dialog === 'cash' && <p className="mt-3">Remaining balance: ₱{(selected!.balance - Number(amount)).toFixed(2)}</p>}
              <p className="mt-4 text-sm text-[var(--sl-text-secondary)]">
                {dialog === 'cash'
                  ? `Confirm that you received this ${method} payment. The record covers only money received.`
                  : dialog === 'create'
                    ? 'This creates an unpaid bill. It does not increase collections.'
                    : 'Cancellation preserves the original charge history.'}
              </p>
              <div className="mt-5 grid grid-cols-2 gap-3">
                <Button variant="secondary" disabled={busy} onClick={() => setReview(false)}>
                  Back
                </Button>
                <Button disabled={busy} onClick={() => void save()}>
                  {busy ? 'Saving…' : 'Confirm and save'}
                </Button>
              </div>
            </>
          )}
        </PrintingDialog>
      )}
    </SectionCard>
  )
}
