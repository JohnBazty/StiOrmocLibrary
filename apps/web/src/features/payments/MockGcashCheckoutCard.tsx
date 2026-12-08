import { useEffect, useId, useRef, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { ArrowLeft, ArrowRight, Check, CheckCircle2, Download, Eye, EyeOff, Lock, Send, Smartphone } from 'lucide-react'
import { Button, NoticeBanner, cn } from '../../components/ui'
import { notifyPaymentUpdate } from './payment-updates'
import {
  formatGcashReference,
  mockGcashApi,
  paymentMoney,
  type GcashOptions,
  type MockGcashCheckout,
} from './payments-api'

type Props = {
  options: GcashOptions
  backPath: string
}

type Stage = 1 | 2 | 3 | 4

const STEPS: Array<{ id: Stage; label: string }> = [
  { id: 1, label: 'Mobile' },
  { id: 2, label: 'MPIN' },
  { id: 3, label: 'Confirm' },
  { id: 4, label: 'Receipt' },
]

function normalizePhMobile(raw: string): string {
  const cleaned = raw.replace(/[\s\-()]/g, '')
  if (cleaned.startsWith('+63')) return `0${cleaned.slice(3).replace(/\D/g, '')}`.slice(0, 11)
  if (cleaned.startsWith('63') && cleaned.length >= 12) return `0${cleaned.slice(2).replace(/\D/g, '')}`.slice(0, 11)
  if (cleaned.startsWith('9') && cleaned.length <= 10) return `0${cleaned.replace(/\D/g, '')}`.slice(0, 11)
  return cleaned.replace(/\D/g, '').slice(0, 11)
}

function maskMobile(mobile: string): string {
  if (/^09\d{9}$/.test(mobile)) return `${mobile.slice(0, 4)} ••• ${mobile.slice(-4)}`
  return '09•• ••• ••••'
}

export function MockGcashCheckoutCard({ options, backPath }: Props) {
  const navigate = useNavigate()
  const mobileId = useId()
  const pinId = useId()
  const requestKeyRef = useRef<string>(crypto.randomUUID())

  const [stage, setStage] = useState<Stage>(() => (options.pendingMockCheckout ? 4 : 1))
  const [mobileNumber, setMobileNumber] = useState('')
  const [mobileTouched, setMobileTouched] = useState(false)
  const [pin, setPin] = useState('')
  const [showPin, setShowPin] = useState(false)
  const [checkout, setCheckout] = useState<MockGcashCheckout | null>(options.pendingMockCheckout ?? null)
  const [busy, setBusy] = useState(false)
  const [sending, setSending] = useState(false)
  const [downloading, setDownloading] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    if (options.pendingMockCheckout && !checkout) {
      setCheckout(options.pendingMockCheckout)
      setStage(4)
    }
  }, [options.pendingMockCheckout, checkout])

  const mobileValid = /^09\d{9}$/.test(mobileNumber)
  const mobileInvalid = mobileTouched && !mobileValid
  const pinValid = /^\d{4}$/.test(pin)
  const demoAccounts = options.mockDemoAccounts ?? []

  async function handlePay() {
    if (!mobileValid || !pinValid || busy) return
    const submittedPin = pin
    setPin('')
    setShowPin(false)
    setError('')
    setBusy(true)
    try {
      const created = await mockGcashApi.pay({
        kind: options.kind,
        targetId: options.targetId,
        mobileNumber,
        pin: submittedPin,
        requestKey: requestKeyRef.current,
      })
      setCheckout(created)
      setStage(4)
      if (created.status === 'Settled') {
        notifyPaymentUpdate()
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Your GCash payment could not be completed. Please try again.')
      setStage(2)
    } finally {
      setBusy(false)
    }
  }

  async function handleDownloadPng() {
    if (!checkout || downloading) return
    setDownloading(true)
    setError('')
    try {
      await mockGcashApi.downloadReceiptPng(checkout.checkoutId, checkout.gcashReference)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not download the GCash receipt image.')
    } finally {
      setDownloading(false)
    }
  }

  async function handleSendToAdmin() {
    if (!checkout || sending) return
    setSending(true)
    setError('')
    try {
      const result = await mockGcashApi.sendToAdmin(checkout.checkoutId)
      notifyPaymentUpdate()
      navigate(`/payments/result?submission=${encodeURIComponent(result.submissionId)}`)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not send receipt to library staff. Please try again.')
    } finally {
      setSending(false)
    }
  }

  return (
    <div className="space-y-5">
      {/* Vaadin Lumo 4-step horizontal progress indicator */}
      <nav aria-label="GCash checkout steps" className="grid grid-cols-4 gap-2">
        {STEPS.map(step => {
          const completed = stage > step.id
          const active = stage === step.id
          return (
            <div
              key={step.id}
              className={cn(
                'flex items-center gap-2 rounded-[6px] border px-2.5 py-2 text-xs font-semibold transition',
                active
                  ? 'border-[#0b5ea2] bg-[#0b5ea2]/10 text-[#0b5ea2] dark:border-[#3892e0] dark:bg-[#0b5ea2]/25 dark:text-[#93c5fd]'
                  : completed
                    ? 'border-[#166534]/30 bg-[#f0fdf4] text-[#166534] dark:border-[#4ade80]/30 dark:bg-[rgba(22,101,52,0.22)] dark:text-[#86efac]'
                    : 'border-[var(--sl-border)] bg-[var(--sl-surface-subtle)] text-[var(--sl-text-secondary)]',
              )}
            >
              <span
                className={cn(
                  'flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-[11px] font-bold',
                  active
                    ? 'bg-[#0b5ea2] text-white'
                    : completed
                      ? 'bg-[#166534] text-white'
                      : 'bg-[var(--sl-border)] text-[var(--sl-text-secondary)]',
                )}
              >
                {completed ? <Check size={12} aria-hidden="true" /> : step.id}
              </span>
              <span className="truncate">{step.label}</span>
            </div>
          )
        })}
      </nav>

      {error ? (
        <NoticeBanner tone="error" title="Payment could not continue">
          <p>{error}</p>
        </NoticeBanner>
      ) : null}

      {stage === 1 ? (
        <div className="space-y-4">
          <div className="flex items-center justify-between gap-3 rounded-[8px] border border-[var(--sl-border)] bg-[var(--sl-surface-subtle)] px-4 py-3">
            <div className="min-w-0">
              <p className="text-xs font-medium text-[var(--sl-text-secondary)]">Merchant</p>
              <p className="truncate text-sm font-semibold text-[var(--sl-text)]">{options.receiver.accountName}</p>
            </div>
            <div className="text-right">
              <p className="text-xs font-medium text-[var(--sl-text-secondary)]">Amount due</p>
              <p className="text-base font-bold tabular-nums text-[#0b5ea2] dark:text-[#93c5fd]">
                {paymentMoney(options.remainingCentavos)}
              </p>
            </div>
          </div>

          <div>
            <h2 className="flex items-center gap-2 text-base font-semibold text-[var(--sl-text)]">
              <Smartphone size={18} className="text-[#0b5ea2]" aria-hidden="true" />
              Enter your GCash mobile number
            </h2>
            <p className="mt-1 text-sm text-[var(--sl-text-secondary)]">
              Enter the 11-digit Philippine mobile number linked to your GCash account.
            </p>
          </div>

          <div className="space-y-1.5">
            <div className="flex items-center justify-between">
              <label htmlFor={mobileId} className="text-[13px] font-semibold text-[var(--sl-text)]">
                GCash mobile number <span className="text-[#b42318]" aria-hidden="true">*</span>
              </label>
              <span className="font-mono text-xs tabular-nums text-[var(--sl-text-secondary)]">
                {mobileNumber.length} / 11
              </span>
            </div>
            <div className="flex items-stretch">
              <span className="inline-flex items-center rounded-l-[6px] border border-r-0 border-[var(--sl-border)] bg-[var(--sl-surface-subtle)] px-3 font-mono text-sm font-semibold text-[var(--sl-text-secondary)]">
                PH
              </span>
              <input
                id={mobileId}
                type="tel"
                inputMode="numeric"
                autoComplete="tel-national"
                placeholder="09171236315"
                value={mobileNumber}
                aria-invalid={mobileInvalid ? 'true' : 'false'}
                onChange={event => {
                  setMobileNumber(normalizePhMobile(event.target.value))
                  setError('')
                }}
                onBlur={() => setMobileTouched(true)}
                className={cn(
                  'min-h-[44px] w-full rounded-r-[6px] border px-3 py-2 font-mono text-sm tabular-nums sm:min-h-[40px]',
                  'bg-[var(--sl-surface)] text-[var(--sl-text)] focus:outline-none focus:ring-2 focus:ring-[#0b5ea2]/30',
                  mobileInvalid
                    ? 'border-[#b42318] bg-[#fef2f2]/60 focus:border-[#b42318]'
                    : 'border-[var(--sl-border)] focus:border-[#0b5ea2]',
                )}
              />
            </div>
            {mobileInvalid ? (
              <p role="alert" className="text-[13px] text-[#991b1b] dark:text-[#fca5a5]">
                Enter an 11-digit Philippine mobile number starting with 09.
              </p>
            ) : null}
          </div>

          {demoAccounts.length > 0 ? (
            <div className="space-y-2 rounded-[8px] border border-[var(--sl-border)] bg-[var(--sl-surface-subtle)] p-3">
              <p className="text-xs font-semibold text-[var(--sl-text)]">Saved numbers</p>
              <div className="flex flex-wrap gap-2">
                {demoAccounts.slice(0, 4).map(acc => (
                  <button
                    key={acc.mobileNumber}
                    type="button"
                    onClick={() => {
                      setMobileNumber(acc.mobileNumber)
                      setMobileTouched(true)
                      setError('')
                    }}
                    className="rounded-[6px] border border-[var(--sl-border)] bg-[var(--sl-surface)] px-2.5 py-1 font-mono text-xs font-medium text-[#0b5ea2] hover:bg-[#0b5ea2]/10 dark:text-[#93c5fd]"
                  >
                    {acc.mobileNumber}
                  </button>
                ))}
              </div>
            </div>
          ) : null}

          <div className="flex flex-col-reverse gap-2.5 border-t border-[var(--sl-border)] pt-4 sm:flex-row sm:items-center sm:justify-between">
            <Link
              to={backPath}
              className="inline-flex min-h-[44px] items-center justify-center rounded-[6px] border border-[var(--sl-border)] px-4 py-2 text-sm font-semibold text-[var(--sl-text)] hover:bg-[var(--sl-surface-subtle)] sm:min-h-[40px]"
            >
              Cancel
            </Link>
            <Button
              type="button"
              disabled={!mobileValid}
              onClick={() => {
                setMobileTouched(true)
                if (mobileValid) setStage(2)
              }}
              className="min-h-[44px] w-full sm:min-h-[40px] sm:w-auto"
            >
              Continue <ArrowRight size={16} aria-hidden="true" />
            </Button>
          </div>
        </div>
      ) : null}

      {stage === 2 ? (
        <div className="space-y-4">
          <div className="flex items-center justify-between gap-3 rounded-[8px] border border-[var(--sl-border)] bg-[var(--sl-surface-subtle)] px-4 py-3 text-sm">
            <div>
              <p className="text-xs text-[var(--sl-text-secondary)]">GCash account</p>
              <p className="font-mono font-semibold text-[var(--sl-text)]">{maskMobile(mobileNumber)}</p>
            </div>
            <button
              type="button"
              onClick={() => {
                setPin('')
                setShowPin(false)
                setStage(1)
              }}
              className="text-xs font-semibold text-[#0b5ea2] hover:underline dark:text-[#93c5fd]"
            >
              Change number
            </button>
          </div>

          <div>
            <h2 className="flex items-center gap-2 text-base font-semibold text-[var(--sl-text)]">
              <Lock size={17} className="text-[#0b5ea2]" aria-hidden="true" />
              Enter your 4-digit MPIN
            </h2>
            <p className="mt-1 text-sm text-[var(--sl-text-secondary)]">
              Enter your 4-digit MPIN to authorize this {paymentMoney(options.remainingCentavos)} payment.
            </p>
          </div>

          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <label htmlFor={pinId} className="text-[13px] font-semibold text-[var(--sl-text)]">
                4-digit MPIN <span className="text-[#b42318]" aria-hidden="true">*</span>
              </label>
              <button
                type="button"
                aria-label={showPin ? 'Hide MPIN' : 'Show MPIN'}
                onClick={() => setShowPin(prev => !prev)}
                className="inline-flex items-center gap-1 text-xs font-semibold text-[#0b5ea2] hover:underline dark:text-[#93c5fd]"
              >
                {showPin ? <EyeOff size={14} aria-hidden="true" /> : <Eye size={14} aria-hidden="true" />}
                {showPin ? 'Hide' : 'Show'}
              </button>
            </div>

            {/* 4-dot visual MPIN display backed by accessible numeric input */}
            <div className="relative">
              <input
                id={pinId}
                type={showPin ? 'text' : 'password'}
                inputMode="numeric"
                autoComplete="off"
                autoFocus
                maxLength={4}
                placeholder="••••"
                value={pin}
                onChange={event => {
                  setPin(event.target.value.replace(/\D/g, '').slice(0, 4))
                  setError('')
                }}
                className="min-h-[48px] w-full rounded-[6px] border border-[var(--sl-border)] bg-[var(--sl-surface)] px-4 py-2 text-center font-mono text-xl font-bold tracking-[0.65em] text-[var(--sl-text)] focus:border-[#0b5ea2] focus:outline-none focus:ring-2 focus:ring-[#0b5ea2]/30"
              />
            </div>
            <div className="grid grid-cols-4 gap-2 pt-1" aria-hidden="true">
              {[0, 1, 2, 3].map(idx => (
                <div
                  key={idx}
                  className={cn(
                    'h-1.5 rounded-full transition-colors',
                    pin.length > idx ? 'bg-[#0b5ea2]' : 'bg-[var(--sl-border)]',
                  )}
                />
              ))}
            </div>
          </div>

          <div className="flex flex-col-reverse gap-2.5 border-t border-[var(--sl-border)] pt-4 sm:flex-row sm:items-center sm:justify-between">
            <Button
              type="button"
              variant="secondary"
              onClick={() => {
                setPin('')
                setShowPin(false)
                setStage(1)
              }}
              className="min-h-[44px] w-full sm:min-h-[40px] sm:w-auto"
            >
              <ArrowLeft size={16} aria-hidden="true" /> Back
            </Button>
            <Button
              type="button"
              disabled={!pinValid}
              onClick={() => setStage(3)}
              className="min-h-[44px] w-full sm:min-h-[40px] sm:w-auto"
            >
              Review payment <ArrowRight size={16} aria-hidden="true" />
            </Button>
          </div>
        </div>
      ) : null}

      {stage === 3 ? (
        <div className="space-y-4">
          <div>
            <h2 className="text-base font-semibold text-[var(--sl-text)]">Review &amp; confirm payment</h2>
            <p className="mt-1 text-sm text-[var(--sl-text-secondary)]">
              Check the merchant and exact amount before completing your GCash payment.
            </p>
          </div>

          <dl className="divide-y divide-[var(--sl-border)] rounded-[8px] border border-[var(--sl-border)] bg-[var(--sl-surface-subtle)] px-4 text-sm">
            <div className="flex items-center justify-between gap-2 py-3">
              <dt className="text-[var(--sl-text-secondary)]">Merchant</dt>
              <dd className="font-semibold text-[var(--sl-text)]">{options.receiver.accountName}</dd>
            </div>
            <div className="flex items-center justify-between gap-2 py-3">
              <dt className="text-[var(--sl-text-secondary)]">Bill</dt>
              <dd className="max-w-[60%] truncate font-medium text-[var(--sl-text)]">{options.description}</dd>
            </div>
            <div className="flex items-center justify-between gap-2 py-3">
              <dt className="text-[var(--sl-text-secondary)]">GCash account</dt>
              <dd className="font-mono font-semibold text-[var(--sl-text)]">{maskMobile(mobileNumber)}</dd>
            </div>
            <div className="flex items-center justify-between gap-2 py-3">
              <dt className="text-[var(--sl-text-secondary)]">Transaction fee</dt>
              <dd className="font-medium tabular-nums text-[var(--sl-text)]">₱0.00</dd>
            </div>
            <div className="flex items-center justify-between gap-2 py-3.5">
              <dt className="font-semibold text-[var(--sl-text)]">Total amount</dt>
              <dd className="text-xl font-bold tabular-nums text-[#0b5ea2] dark:text-[#93c5fd]">
                {paymentMoney(options.remainingCentavos)}
              </dd>
            </div>
          </dl>

          <div className="flex flex-col-reverse gap-2.5 border-t border-[var(--sl-border)] pt-4 sm:flex-row sm:items-center sm:justify-between">
            <Button
              type="button"
              variant="secondary"
              disabled={busy}
              onClick={() => {
                setPin('')
                setShowPin(false)
                setStage(2)
              }}
              className="min-h-[44px] w-full sm:min-h-[40px] sm:w-auto"
            >
              <ArrowLeft size={16} aria-hidden="true" /> Back
            </Button>
            <Button
              type="button"
              disabled={busy}
              onClick={() => void handlePay()}
              className="min-h-[44px] w-full sm:min-h-[40px] sm:w-auto"
            >
              <Lock size={15} aria-hidden="true" />
              {busy ? 'Processing payment…' : `Pay ${paymentMoney(options.remainingCentavos)}`}
            </Button>
          </div>
        </div>
      ) : null}

      {stage === 4 && checkout ? (
        <div className="space-y-4">
          <div
            role="status"
            data-tone="success"
            className="flex items-start gap-3 rounded-[8px] border border-[#bbf7d0] bg-[#f0fdf4] p-3.5 text-sm text-[#166534] dark:border-[rgba(74,222,128,0.35)] dark:bg-[rgba(22,101,52,0.24)] dark:text-[#86efac]"
          >
            <CheckCircle2 size={18} className="mt-0.5 shrink-0" aria-hidden="true" />
            <div>
              <p className="font-semibold">Payment sent</p>
              <p className="mt-0.5 text-xs opacity-90">
                {checkout.status === 'Settled'
                  ? 'Your GCash payment is confirmed. You can download your receipt below.'
                  : 'Download your GCash receipt or send it directly to Library Staff for verification.'}
              </p>
            </div>
          </div>

          <dl className="grid grid-cols-1 gap-3 rounded-[8px] border border-[var(--sl-border)] bg-[var(--sl-surface-subtle)] p-3.5 text-sm sm:grid-cols-2">
            <div>
              <dt className="text-xs text-[var(--sl-text-secondary)]">GCash Ref. No.</dt>
              <dd className="font-mono font-bold tabular-nums text-[var(--sl-text)]">
                {formatGcashReference(checkout.gcashReference)}
              </dd>
            </div>
            <div>
              <dt className="text-xs text-[var(--sl-text-secondary)]">Amount paid</dt>
              <dd className="font-semibold tabular-nums text-[var(--sl-text)]">
                {paymentMoney(checkout.amountCentavos)}
              </dd>
            </div>
          </dl>

          <div className="flex justify-center rounded-[8px] border border-[var(--sl-border)] bg-[var(--sl-surface-subtle)] p-3">
            <img
              src={mockGcashApi.receiptImageUrl(checkout.checkoutId)}
              alt={`GCash payment receipt ${checkout.gcashReference}`}
              className="max-h-96 w-auto rounded-[6px] border border-[var(--sl-border)] object-contain shadow-sm"
            />
          </div>

          <div className="flex flex-col-reverse gap-2.5 border-t border-[var(--sl-border)] pt-4 sm:flex-row sm:items-center sm:justify-end sm:gap-3">
            <Button
              type="button"
              variant="secondary"
              disabled={downloading || sending}
              onClick={() => void handleDownloadPng()}
              className="min-h-[44px] w-full sm:min-h-[40px] sm:w-auto"
            >
              <Download size={16} aria-hidden="true" />
              {downloading ? 'Downloading…' : 'Download Receipt (PNG)'}
            </Button>

            {checkout.status === 'Settled' && checkout.submissionId ? (
              <Link
                to={`/payments/result?submission=${encodeURIComponent(checkout.submissionId)}`}
                className="inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-[6px] bg-[#0b5ea2] px-4 py-2 text-sm font-semibold text-white hover:bg-[#094e87] sm:min-h-[40px] sm:w-auto"
              >
                View Payment Record <ArrowRight size={16} aria-hidden="true" />
              </Link>
            ) : (
              <Button
                type="button"
                disabled={sending}
                onClick={() => void handleSendToAdmin()}
                className="min-h-[44px] w-full sm:min-h-[40px] sm:w-auto"
              >
                <Send size={16} aria-hidden="true" />
                {sending ? 'Sending…' : 'Send receipt to Library Staff'}
              </Button>
            )}
          </div>
        </div>
      ) : null}
    </div>
  )
}
