import { useEffect, useId, useRef, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { ArrowLeft, ArrowRight, CheckCircle2, Download, Eye, EyeOff, Lock, Send, Wallet } from 'lucide-react'
import { NoticeBanner, cn } from '../../components/ui'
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
    <div className="mx-auto w-full max-w-[440px] overflow-hidden rounded-[16px] border border-[#0b5ea2]/20 bg-white text-[#132a3f] shadow-[0_16px_40px_-8px_rgba(11,94,162,0.28)]">
      {/* Iconic GCash-style blue header banner */}
      <div className="bg-gradient-to-b from-[#0b5ea2] to-[#094e87] px-6 pb-14 pt-7 text-center text-white">
        <div className="inline-flex items-center justify-center gap-2.5">
          <span className="flex h-10 w-10 items-center justify-center rounded-full bg-white text-[#0b5ea2] shadow-sm">
            <Wallet size={21} aria-hidden="true" />
          </span>
          <span className="font-display text-2xl font-extrabold tracking-tight">GCash</span>
        </div>
        <p className="mt-1.5 text-xs font-medium text-white/80">
          {options.description}
        </p>
      </div>

      {/* Overlapping white checkout card body */}
      <div className="-mt-9 mx-4 mb-5 rounded-[12px] border border-slate-200/90 bg-white p-5 shadow-md sm:mx-5 sm:p-6">
        {/* Merchant & Amount Due strip */}
        <div className="mb-5 space-y-2 border-b border-slate-100 pb-4 text-sm">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-medium text-slate-500">Merchant</span>
            <span className="font-semibold text-[#132a3f]">{options.receiver.accountName}</span>
          </div>
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-medium text-slate-500">Amount Due</span>
            <span className="text-lg font-extrabold tabular-nums text-[#0b5ea2]">
              {paymentMoney(options.remainingCentavos)}
            </span>
          </div>
        </div>

        {error ? (
          <NoticeBanner tone="error" title="Payment could not continue" className="mb-4">
            <p>{error}</p>
          </NoticeBanner>
        ) : null}

        {stage === 1 ? (
          <div className="space-y-5">
            <div className="text-center">
              <h2 className="text-base font-bold text-[#132a3f]">Login to pay with GCash</h2>
              <p className="mt-1 text-xs text-slate-500">
                Enter your 11-digit Philippine mobile number.
              </p>
            </div>

            <div className="space-y-1.5">
              <label htmlFor={mobileId} className="block text-xs font-semibold text-slate-600">
                GCash mobile number
              </label>
              <div
                className={cn(
                  'flex items-center border-b-2 pb-2 transition-colors',
                  mobileInvalid ? 'border-[#b42318]' : 'border-slate-300 focus-within:border-[#0b5ea2]',
                )}
              >
                <span className="mr-2.5 border-r border-slate-300 pr-2.5 font-mono text-sm font-bold text-slate-500">
                  +63
                </span>
                <input
                  id={mobileId}
                  type="tel"
                  inputMode="numeric"
                  autoComplete="tel-national"
                  autoFocus
                  placeholder="0917 123 6315"
                  value={mobileNumber}
                  aria-invalid={mobileInvalid ? 'true' : 'false'}
                  onChange={event => {
                    setMobileNumber(normalizePhMobile(event.target.value))
                    setError('')
                  }}
                  onBlur={() => setMobileTouched(true)}
                  className="w-full bg-transparent font-mono text-base font-semibold tracking-wide text-[#132a3f] placeholder:font-normal placeholder:text-slate-400 focus:outline-none"
                />
                <span className="ml-2 shrink-0 font-mono text-[11px] tabular-nums text-slate-400">
                  {mobileNumber.length}/11
                </span>
              </div>
              {mobileInvalid ? (
                <p role="alert" className="text-xs font-medium text-[#b42318]">
                  Enter a valid 11-digit mobile number starting with 09.
                </p>
              ) : null}
            </div>

            {demoAccounts.length > 0 ? (
              <div className="space-y-1.5 rounded-[8px] bg-slate-50 p-3">
                <p className="text-[11px] font-semibold text-slate-500">Saved numbers</p>
                <div className="flex flex-wrap gap-1.5">
                  {demoAccounts.slice(0, 4).map(acc => (
                    <button
                      key={acc.mobileNumber}
                      type="button"
                      onClick={() => {
                        setMobileNumber(acc.mobileNumber)
                        setMobileTouched(true)
                        setError('')
                      }}
                      className="rounded-full border border-slate-200 bg-white px-2.5 py-1 font-mono text-xs font-medium text-[#0b5ea2] hover:bg-[#0b5ea2]/10"
                    >
                      {acc.mobileNumber}
                    </button>
                  ))}
                </div>
              </div>
            ) : null}

            <div className="space-y-2.5 pt-1">
              <button
                type="button"
                disabled={!mobileValid}
                onClick={() => {
                  setMobileTouched(true)
                  if (mobileValid) setStage(2)
                }}
                className="inline-flex min-h-[46px] w-full items-center justify-center gap-2 rounded-full bg-[#0b5ea2] px-5 py-2.5 text-sm font-bold tracking-wide text-white shadow-sm transition hover:bg-[#094e87] disabled:cursor-not-allowed disabled:opacity-45"
              >
                Continue <ArrowRight size={16} aria-hidden="true" />
              </button>
              <Link
                to={backPath}
                className="inline-flex min-h-[40px] w-full items-center justify-center rounded-full text-xs font-semibold text-slate-500 hover:bg-slate-100 hover:text-[#132a3f]"
              >
                Cancel and return
              </Link>
            </div>
          </div>
        ) : null}

        {stage === 2 ? (
          <div className="space-y-5">
            <div className="text-center">
              <h2 className="text-base font-bold text-[#132a3f]">Enter your 4-digit MPIN</h2>
              <p className="mt-1 text-xs text-slate-500">
                Account <span className="font-mono font-semibold text-[#132a3f]">{maskMobile(mobileNumber)}</span>{' '}
                <button
                  type="button"
                  onClick={() => {
                    setPin('')
                    setShowPin(false)
                    setStage(1)
                  }}
                  className="ml-1 font-semibold text-[#0b5ea2] hover:underline"
                >
                  Change
                </button>
              </p>
            </div>

            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <label htmlFor={pinId} className="text-xs font-semibold text-slate-600">
                  4-digit MPIN
                </label>
                <button
                  type="button"
                  aria-label={showPin ? 'Hide MPIN' : 'Show MPIN'}
                  onClick={() => setShowPin(prev => !prev)}
                  className="inline-flex items-center gap-1 text-xs font-semibold text-[#0b5ea2] hover:underline"
                >
                  {showPin ? <EyeOff size={14} aria-hidden="true" /> : <Eye size={14} aria-hidden="true" />}
                  {showPin ? 'Hide' : 'Show'}
                </button>
              </div>

              {/* Iconic GCash 4-dot MPIN indicator */}
              <div className="flex justify-center gap-4 py-1" aria-hidden="true">
                {[0, 1, 2, 3].map(idx => (
                  <span
                    key={idx}
                    className={cn(
                      'h-4 w-4 rounded-full border-2 transition-all',
                      pin.length > idx
                        ? 'scale-110 border-[#0b5ea2] bg-[#0b5ea2]'
                        : 'border-slate-300 bg-white',
                    )}
                  />
                ))}
              </div>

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
                className="min-h-[46px] w-full rounded-[10px] border border-slate-300 bg-slate-50 px-4 py-2 text-center font-mono text-xl font-bold tracking-[0.65em] text-[#132a3f] focus:border-[#0b5ea2] focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#0b5ea2]/25"
              />
            </div>

            <div className="space-y-2.5 pt-1">
              <button
                type="button"
                disabled={!pinValid}
                onClick={() => setStage(3)}
                className="inline-flex min-h-[46px] w-full items-center justify-center gap-2 rounded-full bg-[#0b5ea2] px-5 py-2.5 text-sm font-bold tracking-wide text-white shadow-sm transition hover:bg-[#094e87] disabled:cursor-not-allowed disabled:opacity-45"
              >
                Review payment <ArrowRight size={16} aria-hidden="true" />
              </button>
              <button
                type="button"
                onClick={() => {
                  setPin('')
                  setShowPin(false)
                  setStage(1)
                }}
                className="inline-flex min-h-[40px] w-full items-center justify-center gap-1.5 rounded-full text-xs font-semibold text-slate-500 hover:bg-slate-100 hover:text-[#132a3f]"
              >
                <ArrowLeft size={14} aria-hidden="true" /> Back
              </button>
            </div>
          </div>
        ) : null}

        {stage === 3 ? (
          <div className="space-y-5">
            <div className="space-y-2">
              <p className="text-[11px] font-bold uppercase tracking-wider text-slate-400">Pay With</p>
              <div className="flex items-center justify-between rounded-[10px] border border-[#0b5ea2]/25 bg-[#0b5ea2]/5 px-3.5 py-2.5">
                <div className="flex items-center gap-2.5">
                  <span className="flex h-8 w-8 items-center justify-center rounded-full bg-[#0b5ea2] text-white">
                    <Wallet size={15} aria-hidden="true" />
                  </span>
                  <div>
                    <p className="text-sm font-bold text-[#132a3f]">GCash</p>
                    <p className="font-mono text-xs text-slate-500">{maskMobile(mobileNumber)}</p>
                  </div>
                </div>
                <span className="h-4 w-4 rounded-full border-4 border-[#0b5ea2] bg-white" aria-hidden="true" />
              </div>
            </div>

            <div className="space-y-2">
              <p className="text-[11px] font-bold uppercase tracking-wider text-slate-400">You are about to pay</p>
              <dl className="space-y-2 rounded-[10px] bg-slate-50 p-3.5 text-sm">
                <div className="flex items-center justify-between gap-2">
                  <dt className="text-slate-500">Amount</dt>
                  <dd className="font-semibold tabular-nums text-[#132a3f]">
                    {paymentMoney(options.remainingCentavos)}
                  </dd>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <dt className="text-slate-500">Transaction Fee</dt>
                  <dd className="font-semibold tabular-nums text-[#132a3f]">₱0.00</dd>
                </div>
                <div className="flex items-center justify-between gap-2 border-t border-slate-200 pt-2.5">
                  <dt className="font-bold text-[#132a3f]">Total</dt>
                  <dd className="text-xl font-extrabold tabular-nums text-[#0b5ea2]">
                    {paymentMoney(options.remainingCentavos)}
                  </dd>
                </div>
              </dl>
            </div>

            <div className="space-y-2.5 pt-1">
              <button
                type="button"
                disabled={busy}
                onClick={() => void handlePay()}
                className="inline-flex min-h-[48px] w-full items-center justify-center gap-2 rounded-full bg-[#0b5ea2] px-5 py-2.5 text-sm font-bold tracking-wide text-white shadow-sm transition hover:bg-[#094e87] disabled:cursor-not-allowed disabled:opacity-50"
              >
                <Lock size={15} aria-hidden="true" />
                {busy ? 'Processing payment…' : `Pay ${paymentMoney(options.remainingCentavos)}`}
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => {
                  setPin('')
                  setShowPin(false)
                  setStage(2)
                }}
                className="inline-flex min-h-[40px] w-full items-center justify-center gap-1.5 rounded-full text-xs font-semibold text-slate-500 hover:bg-slate-100 hover:text-[#132a3f]"
              >
                <ArrowLeft size={14} aria-hidden="true" /> Back
              </button>
            </div>
          </div>
        ) : null}

        {stage === 4 && checkout ? (
          <div className="space-y-4">
            <div
              role="status"
              data-tone="success"
              className="flex flex-col items-center rounded-[10px] border border-[#bbf7d0] bg-[#f0fdf4] px-4 py-4 text-center text-[#166534]"
            >
              <CheckCircle2 size={32} className="text-[#16a34a]" aria-hidden="true" />
              <p className="mt-2 text-base font-bold">Payment sent</p>
              <p className="mt-0.5 font-mono text-xs font-semibold text-[#166534]/85">
                Ref. No. {formatGcashReference(checkout.gcashReference)}
              </p>
            </div>

            <div className="flex justify-center rounded-[10px] border border-slate-200 bg-slate-50 p-2.5">
              <img
                src={mockGcashApi.receiptImageUrl(checkout.checkoutId)}
                alt={`GCash payment receipt ${checkout.gcashReference}`}
                className="max-h-80 w-auto rounded-[6px] object-contain shadow-sm"
              />
            </div>

            <div className="space-y-2.5 pt-1">
              {checkout.status === 'Settled' && checkout.submissionId ? (
                <Link
                  to={`/payments/result?submission=${encodeURIComponent(checkout.submissionId)}`}
                  className="inline-flex min-h-[46px] w-full items-center justify-center gap-2 rounded-full bg-[#0b5ea2] px-5 py-2.5 text-sm font-bold text-white shadow-sm hover:bg-[#094e87]"
                >
                  View Payment Record <ArrowRight size={16} aria-hidden="true" />
                </Link>
              ) : (
                <button
                  type="button"
                  disabled={sending}
                  onClick={() => void handleSendToAdmin()}
                  className="inline-flex min-h-[46px] w-full items-center justify-center gap-2 rounded-full bg-[#0b5ea2] px-5 py-2.5 text-sm font-bold text-white shadow-sm hover:bg-[#094e87] disabled:opacity-50"
                >
                  <Send size={15} aria-hidden="true" />
                  {sending ? 'Sending…' : 'Send receipt to Library Staff'}
                </button>
              )}

              <button
                type="button"
                disabled={downloading || sending}
                onClick={() => void handleDownloadPng()}
                className="inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-full border border-slate-300 bg-white px-5 py-2 text-sm font-semibold text-[#132a3f] hover:bg-slate-50 disabled:opacity-50"
              >
                <Download size={15} aria-hidden="true" />
                {downloading ? 'Downloading…' : 'Download Receipt (PNG)'}
              </button>
            </div>
          </div>
        ) : null}
      </div>
    </div>
  )
}
