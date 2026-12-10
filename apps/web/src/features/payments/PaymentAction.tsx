import { useCallback, useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { ArrowRight, RotateCcw, Upload, Wallet } from 'lucide-react'
import { StatusBadge } from '../../components/ui'
import { UploadPaymentReceiptDialog } from './UploadPaymentReceiptDialog'
import { gcashApi, type GcashOptions, type PaymentKind } from './payments-api'

type Props = {
  kind: PaymentKind
  targetId: number
  title?: string
  onUpdated?: () => void
  allowNew?: boolean
  refreshKey?: number
}

export function PaymentAction({ kind, targetId, onUpdated, allowNew = true, refreshKey = 0 }: Props) {
  const [options, setOptions] = useState<GcashOptions | null>(null)
  const [error, setError] = useState('')
  const [uploadOpen, setUploadOpen] = useState(false)

  const load = useCallback(async () => {
    try {
      const next = await gcashApi.options(kind, targetId)
      setOptions(next)
      setError('')
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Payment options could not load.')
    }
  }, [kind, targetId])

  useEffect(() => {
    let active = true
    void gcashApi
      .options(kind, targetId)
      .then(next => {
        if (active) {
          setOptions(next)
          setError('')
        }
      })
      .catch(cause => {
        if (active) setError(cause instanceof Error ? cause.message : 'Payment options could not load.')
      })
    return () => {
      active = false
    }
  }, [kind, targetId, refreshKey])

  if (error) {
    return (
      <div className="mt-2 flex flex-wrap items-center gap-2 text-xs">
        <span role="alert" className="text-[#991b1b] dark:text-[#fca5a5]">{error}</span>
        <button type="button" className="font-semibold text-[#0b5ea2] underline" onClick={() => void load()}>
          Retry
        </button>
      </div>
    )
  }

  if (!options) return null

  const activeSub = options.activeSubmission
  const gcashUrl = `/payments/gcash?kind=${encodeURIComponent(kind)}&targetId=${targetId}`

  if (activeSub?.reviewStatus === 'Pending') {
    return (
      <div className="mt-2 flex flex-wrap items-center gap-2">
        <StatusBadge tone="warning" status="GCash awaiting review" />
        <Link
          to={`/payments/result?submission=${encodeURIComponent(activeSub.submissionId)}`}
          className="inline-flex min-h-[36px] items-center gap-1 text-xs font-semibold text-[#0b5ea2] hover:underline"
        >
          View GCash status <ArrowRight size={13} aria-hidden="true" />
        </Link>
      </div>
    )
  }

  if (activeSub?.reviewStatus === 'Rejected' && allowNew && options.paymentAllowed) {
    return (
      <div className="mt-2 flex flex-wrap items-center gap-2">
        <StatusBadge tone="error" status="GCash returned" />
        <Link
          to={gcashUrl}
          className="inline-flex min-h-[38px] items-center gap-1.5 rounded-[6px] bg-[#0b5ea2] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#094e87]"
        >
          <RotateCcw size={14} aria-hidden="true" />
          Resubmit GCash payment
        </Link>
      </div>
    )
  }

  if (options.remainingCentavos <= 0) return null

  if (!options.paymentAllowed || !allowNew) {
    return (
      <p className="mt-2 text-xs text-[var(--sl-text-secondary)]">
        <span className="font-semibold text-[var(--sl-text-header)]">N/A</span>
        {' — '}
        {options.blockedReason || 'Not eligible for payment yet.'}
      </p>
    )
  }

  return (
    <div className="mt-2 flex flex-wrap items-center gap-2">
      <Link
        to={gcashUrl}
        className="inline-flex min-h-[44px] items-center gap-1.5 rounded-[6px] bg-[#0b5ea2] px-3.5 py-2 text-xs font-semibold text-white hover:bg-[#094e87] sm:min-h-[36px]"
      >
        <Wallet size={15} aria-hidden="true" />
        Pay with GCash
      </Link>
      <button
        type="button"
        onClick={() => setUploadOpen(true)}
        className="inline-flex min-h-[44px] items-center gap-1.5 rounded-[6px] border border-[var(--sl-border)] bg-[var(--sl-surface)] px-3.5 py-2 text-xs font-semibold text-[var(--sl-text)] hover:bg-[var(--sl-surface-subtle)] sm:min-h-[36px]"
      >
        <Upload size={14} aria-hidden="true" />
        Upload receipt
      </button>
      <span className="inline-flex min-h-[36px] items-center rounded-[6px] border border-[var(--sl-border)] bg-[var(--sl-bg-subtle)] px-3 py-1.5 text-xs font-medium text-[var(--sl-text-secondary)]">
        Or pay in cash at the library counter (₱0.00 fee)
      </span>
      {uploadOpen ? (
        <UploadPaymentReceiptDialog
          options={options}
          onClose={() => setUploadOpen(false)}
          onSubmitted={async () => {
            await load()
            onUpdated?.()
          }}
        />
      ) : null}
    </div>
  )
}
