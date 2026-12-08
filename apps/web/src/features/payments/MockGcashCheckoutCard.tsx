import { useEffect, useId, useRef, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { ArrowLeft, ArrowRight, CheckCircle2, Download, Eye, EyeOff, Send, ShieldAlert, Smartphone } from 'lucide-react'
import { Button, NoticeBanner, StatusBadge, cn } from '../../components/ui'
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

function normalizePhMobile(raw: string): string {
  const cleaned = raw.replace(/[\s\-()]/g, '')
  if (cleaned.startsWith('+63')) return `0${cleaned.slice(3).replace(/\D/g, '')}`.slice(0, 11)
  if (cleaned.startsWith('63') && cleaned.length >= 12) return `0${cleaned.slice(2).replace(/\D/g, '')}`.slice(0, 11)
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

  async function handleMockPay() {
    if (!mobileValid || !pinValid || busy) return
    const submittedPin = pin
    // Clear PIN from React state immediately on submit.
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
      setError(cause instanceof Error ? cause.message : 'Mock GCash payment could not be completed. Please try again.')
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
      setError(cause instanceof Error ? cause.message : 'Could not download the Mock GCash receipt PNG.')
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
      setError(cause instanceof Error ? cause.message : 'Could not send receipt to Admin. Please try again.')
    } finally {
      setSending(false)
    }
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-[8px] border border-[#0b5ea2]/25 bg-[#0b5ea2]/8 px-3.5 py-2.5 dark:border-[#60a5fa]/30 dark:bg-[#0b5ea2]/20">
        <div className="flex items-center gap-2">
          <span className="inline-flex items-center rounded-full bg-[#FFF200] px-2.5 py-0.5 text-[11px] font-bold tracking-wide text-[#132a3f]">
            MOCK GCASH — PRACTICE ONLY
          </span>
          <span className="text-xs font-medium text-[var(--sl-text-secondary)]">
            Step {stage} of 4
          </span>
        </div>
        <StatusBadge tone="info" status="₱0.00 fee" />
      </div>

      {error ? (
        <NoticeBanner tone="error" title="Could not complete Mock GCash step">
          <p>{error}</p>
        </NoticeBanner>
      ) : null}

      {stage === 1 ? (
        <div className="space-y-4">
          <div>
            <h2 className="flex items-center gap-2 text-base font-semibold text-[var(--sl-text)]">
              <Smartphone size={18} className="text-[#0b5ea2]" aria-hidden="true" />
              Step 1: Enter mock GCash mobile number
            </h2>
            <p className="mt-1 text-sm text-[var(--sl-text-secondary)]">
              Enter an 11-digit Philippine mobile number (09XXXXXXXXX) to generate your practice GCash receipt.
            </p>
          </div>

          <div className="space-y-1.5">
            <div className="flex items-center justify-between">
              <label htmlFor={mobileId} className="text-[13px] font-semibold text-[var(--sl-text)]">
                Mock GCash mobile number <span className="text-[#b42318]" aria-hidden="true">*</span>
              </label>
              <span className="font-mono text-xs tabular-nums text-[var(--sl-text-secondary)]">
                {mobileNumber.length} / 11
              </span>
            </div>
            <input
              id={mobileId}
              type="tel"
              inputMode="numeric"
              autoComplete="off"
              placeholder="09171236315"
              value={mobileNumber}
              aria-invalid={mobileInvalid ? 'true' : 'false'}
              onChange={event => {
                setMobileNumber(normalizePhMobile(event.target.value))
                setError('')
              }}
              onBlur={() => setMobileTouched(true)}
              className={cn(
                'min-h-[44px] w-full rounded-[6px] border px-3 py-2 font-mono text-sm tabular-nums sm:min-h-[40px]',
                'bg-[var(--sl-surface)] text-[var(--sl-text)] focus:outline-none focus:ring-2 focus:ring-[#0b5ea2]/30',
                mobileInvalid
                  ? 'border-[#b42318] bg-[#fef2f2]/60 focus:border-[#b42318]'
                  : 'border-[var(--sl-border)] focus:border-[#0b5ea2]',
              )}
            />
            {mobileInvalid ? (
              <p role="alert" className="text-[13px] text-[#991b1b] dark:text-[#fca5a5]">
                Enter an 11-digit Philippine mobile number starting with 09 (or +639).
              </p>
            ) : null}
          </div>

          {demoAccounts.length > 0 ? (
            <div className="space-y-2 rounded-[8px] border border-[var(--sl-border)] bg-[var(--sl-surface-subtle)] p-3">
              <p className="text-xs font-semibold text-[var(--sl-text)]">Quick-fill practice account (PIN: 1234)</p>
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
                    className="rounded-full border border-[var(--sl-border)] bg-[var(--sl-surface)] px-2.5 py-1 font-mono text-xs font-medium text-[#0b5ea2] hover:bg-[#0b5ea2]/10"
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
              Continue to mock PIN <ArrowRight size={16} aria-hidden="true" />
            </Button>
          </div>
        </div>
      ) : null}

      {stage === 2 ? (
        <div className="space-y-4">
          <div>
            <h2 className="text-base font-semibold text-[var(--sl-text)]">Step 2: Enter 4-digit mock PIN</h2>
            <p className="mt-1 text-sm text-[var(--sl-text-secondary)]">
              Paying from <span className="font-mono font-semibold text-[var(--sl-text)]">{maskMobile(mobileNumber)}</span>
            </p>
          </div>

          <div className="flex items-start gap-2.5 rounded-[8px] border border-[#fde68a] bg-[#fffbeb] p-3 text-xs text-[#92400e] dark:border-[rgba(251,191,36,0.35)] dark:bg-[rgba(180,83,9,0.22)] dark:text-[#fcd34d]">
            <ShieldAlert size={16} className="mt-0.5 shrink-0" aria-hidden="true" />
            <p>
              <strong>Mock PIN only — never enter your real GCash MPIN.</strong> Your mock PIN is checked in memory and never saved or logged.
            </p>
          </div>

          <div className="space-y-1.5">
            <label htmlFor={pinId} className="block text-[13px] font-semibold text-[var(--sl-text)]">
              4-digit mock PIN <span className="text-[#b42318]" aria-hidden="true">*</span>
            </label>
            <div className="relative">
              <input
                id={pinId}
                type={showPin ? 'text' : 'password'}
                inputMode="numeric"
                autoComplete="off"
                maxLength={4}
                placeholder="••••"
                value={pin}
                onChange={event => {
                  setPin(event.target.value.replace(/\D/g, '').slice(0, 4))
                  setError('')
                }}
                className="min-h-[44px] w-full rounded-[6px] border border-[var(--sl-border)] bg-[var(--sl-surface)] px-3 pr-11 py-2 font-mono text-base tracking-[0.4em] text-[var(--sl-text)] focus:border-[#0b5ea2] focus:outline-none focus:ring-2 focus:ring-[#0b5ea2]/30 sm:min-h-[40px]"
              />
              <button
                type="button"
                aria-label={showPin ? 'Hide mock PIN' : 'Show mock PIN'}
                onClick={() => setShowPin(prev => !prev)}
                className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-1.5 text-[var(--sl-text-secondary)] hover:text-[var(--sl-text)]"
              >
                {showPin ? <EyeOff size={16} aria-hidden="true" /> : <Eye size={16} aria-hidden="true" />}
              </button>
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
            <h2 className="text-base font-semibold text-[var(--sl-text)]">Step 3: Confirm mock GCash payment</h2>
            <p className="mt-1 text-sm text-[var(--sl-text-secondary)]">
              Check the bill and exact amount before generating your Mock GCash receipt.
            </p>
          </div>

          <dl className="space-y-2.5 rounded-[8px] border border-[var(--sl-border)] bg-[var(--sl-surface-subtle)] p-4 text-sm">
            <div className="flex items-center justify-between gap-2">
              <dt className="text-[var(--sl-text-secondary)]">Recipient</dt>
              <dd className="font-semibold text-[var(--sl-text)]">{options.receiver.accountName}</dd>
            </div>
            <div className="flex items-center justify-between gap-2">
              <dt className="text-[var(--sl-text-secondary)]">Bill</dt>
              <dd className="font-medium text-[var(--sl-text)]">{options.description}</dd>
            </div>
            <div className="flex items-center justify-between gap-2">
              <dt className="text-[var(--sl-text-secondary)]">Sender mobile</dt>
              <dd className="font-mono font-semibold text-[var(--sl-text)]">{maskMobile(mobileNumber)}</dd>
            </div>
            <div className="flex items-center justify-between gap-2">
              <dt className="text-[var(--sl-text-secondary)]">Transaction fee</dt>
              <dd className="font-medium tabular-nums text-[var(--sl-text)]">₱0.00</dd>
            </div>
            <div className="flex items-center justify-between gap-2 border-t border-[var(--sl-border)] pt-2.5">
              <dt className="font-semibold text-[var(--sl-text)]">Exact total</dt>
              <dd className="text-lg font-bold tabular-nums text-[#0b5ea2]">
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
              onClick={() => void handleMockPay()}
              className="min-h-[44px] w-full sm:min-h-[40px] sm:w-auto"
            >
              {busy
                ? 'Generating Mock GCash receipt…'
                : `Pay ${paymentMoney(options.remainingCentavos)} with Mock GCash`}
            </Button>
          </div>
        </div>
      ) : null}

      {stage === 4 && checkout ? (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="flex items-center gap-2 text-base font-semibold text-[var(--sl-text)]">
                <CheckCircle2 size={18} className="text-[#16a34a]" aria-hidden="true" />
                Step 4: Mock GCash receipt ready
              </h2>
              <p className="mt-1 text-sm text-[var(--sl-text-secondary)]">
                {checkout.status === 'Settled'
                  ? 'Your Mock GCash payment was verified automatically. You can download your receipt below.'
                  : 'Download your Mock GCash receipt PNG or send it straight to Library Staff / Admin for verification.'}
              </p>
            </div>
            <StatusBadge
              tone={checkout.status === 'Settled' ? 'success' : 'info'}
              status={checkout.status === 'Settled' ? 'Verified' : 'Ready to send'}
            />
          </div>

          <dl className="grid grid-cols-1 gap-3 rounded-[8px] border border-[var(--sl-border)] bg-[var(--sl-surface-subtle)] p-3.5 text-sm sm:grid-cols-2">
            <div>
              <dt className="text-xs text-[var(--sl-text-secondary)]">Mock GCash Ref. No.</dt>
              <dd className="font-mono font-bold tabular-nums text-[var(--sl-text)]">
                {formatGcashReference(checkout.gcashReference)}
              </dd>
            </div>
            <div>
              <dt className="text-xs text-[var(--sl-text-secondary)]">Amount</dt>
              <dd className="font-semibold tabular-nums text-[var(--sl-text)]">
                {paymentMoney(checkout.amountCentavos)}
              </dd>
            </div>
          </dl>

          <div className="flex justify-center rounded-[8px] border border-[var(--sl-border)] bg-[var(--sl-surface-subtle)] p-3">
            <img
              src={mockGcashApi.receiptImageUrl(checkout.checkoutId)}
              alt={`Mock GCash practice receipt ${checkout.gcashReference}`}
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
              {downloading ? 'Downloading PNG…' : 'Download GCash receipt (PNG)'}
            </Button>

            {checkout.status === 'Settled' && checkout.submissionId ? (
              <Link
                to={`/payments/result?submission=${encodeURIComponent(checkout.submissionId)}`}
                className="inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-[6px] bg-[#0b5ea2] px-4 py-2 text-sm font-semibold text-white hover:bg-[#094e87] sm:min-h-[40px] sm:w-auto"
              >
                View payment record <ArrowRight size={16} aria-hidden="true" />
              </Link>
            ) : (
              <Button
                type="button"
                disabled={sending}
                onClick={() => void handleSendToAdmin()}
                className="min-h-[44px] w-full sm:min-h-[40px] sm:w-auto"
              >
                <Send size={16} aria-hidden="true" />
                {sending ? 'Sending to Admin…' : 'Send receipt to Admin'}
              </Button>
            )}
          </div>
        </div>
      ) : null}
    </div>
  )
}
