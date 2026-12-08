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
    <div className="mx-auto w-full max-w-[440px] overflow-hidden rounded-[16px] border border-[#0b5ea2]/20 bg-white text-[#132a3f] shadow-[0_16px_40px_-8px_rgba(11,94,162,0.28)] dark:border-white/12 dark:bg-[#191b24] dark:text-[#f7f9ff] dark:shadow-[0_18px_42px_-10px_rgba(0,0,0,0.65)]">
      {/* Iconic GCash-style blue header banner */}
      <div className="bg-gradient-to-b from-[#0b5ea2] to-[#094e87] px-6 pb-14 pt-7 text-center text-white">
        <div className="inline-flex items-center justify-center gap-2.5">
          <span className="flex h-10 w-10 items-center justify-center rounded-full bg-white text-[#0b5ea2] shadow-sm dark:bg-[#132a3f] dark:text-[#93c5fd]">
            <Wallet size={21} aria-hidden="true" />
          </span>
          <span className="font-display text-2xl font-extrabold tracking-tight text-white">GCash</span>
        </div>
        <p className="mt-1.5 text-xs font-medium text-white/85">
          {options.description}
        </p>
      </div>

      {/* Overlapping checkout card body */}
      <div className="-mt-9 mx-4 mb-5 rounded-[12px] border border-slate-200/90 bg-white p-5 shadow-md sm:mx-5 sm:p-6 dark:border-white/12 dark:bg-[#1e202b] dark:shadow-lg">
        {/* Merchant & Amount Due strip */}
        <div className="mb-5 space-y-2 border-b border-slate-100 pb-4 text-sm dark:border-white/10">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-medium text-slate-500 dark:text-slate-400">Merchant</span>
            <span className="font-semibold text-[#132a3f] dark:text-[#f7f9ff]">{options.receiver.accountName}</span>
          </div>
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-medium text-slate-500 dark:text-slate-400">Amount Due</span>
            <span className="text-lg font-extrabold tabular-nums text-[#0b5ea2] dark:text-[#93c5fd]">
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
              <h2 className="text-base font-bold text-[#132a3f] dark:text-[#f7f9ff]">Login to pay with GCash</h2>
              <p className="mt-1 text-xs text-slate-500 dark:text-slate-300">
                Enter your 11-digit Philippine mobile number.
              </p>
            </div>

            <div className="space-y-1.5">
              <label htmlFor={mobileId} className="block text-xs font-semibold text-slate-600 dark:text-slate-200">
                GCash mobile number
              </label>
              <div
                className={cn(
                  'flex items-center border-b-2 pb-2 transition-colors',
                  mobileInvalid
                    ? 'border-[#b42318] dark:border-[#f87171]'
                    : 'border-slate-300 focus-within:border-[#0b5ea2] dark:border-white/20 dark:focus-within:border-[#60a5fa]',
                )}
              >
                <span className="mr-2.5 border-r border-slate-300 pr-2.5 font-mono text-sm font-bold text-slate-500 dark:border-white/15 dark:text-slate-300">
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
                  className="w-full !border-0 !bg-transparent !shadow-none font-mono text-base font-semibold tracking-wide text-[#132a3f] placeholder:font-normal placeholder:text-slate-400 focus:outline-none dark:text-[#f7f9ff] dark:placeholder:text-slate-500"
                />
                <span className="ml-2 shrink-0 font-mono text-[11px] tabular-nums text-slate-400 dark:text-slate-300">
                  {mobileNumber.length}/11
                </span>
              </div>
              {mobileInvalid ? (
                <p role="alert" className="field-error text-xs font-medium text-[#b42318] dark:text-[#ffb4ab]">
                  Enter a valid 11-digit mobile number starting with 09.
                </p>
              ) : null}
            </div>

            <div className="space-y-2.5 pt-1">
              <button
                type="button"
                disabled={!mobileValid}
                onClick={() => {
                  setMobileTouched(true)
                  if (mobileValid) setStage(2)
                }}
                className="inline-flex min-h-[46px] w-full items-center justify-center gap-2 rounded-full bg-[#0b5ea2] px-5 py-2.5 text-sm font-bold tracking-wide text-white shadow-sm transition hover:bg-[#094e87] disabled:cursor-not-allowed disabled:opacity-50 dark:bg-[#156bb5] dark:hover:bg-[#1b7cd0]"
              >
                Continue <ArrowRight size={16} aria-hidden="true" />
              </button>
              <Link
                to={backPath}
                className="inline-flex min-h-[40px] w-full items-center justify-center rounded-full text-xs font-semibold text-slate-500 hover:bg-slate-100 hover:text-[#132a3f] dark:text-slate-300 dark:hover:bg-white/10 dark:hover:text-white"
              >
                Cancel and return
              </Link>
            </div>
          </div>
        ) : null}

        {stage === 2 ? (
          <div className="space-y-5">
            <div className="text-center">
              <h2 className="text-base font-bold text-[#132a3f] dark:text-[#f7f9ff]">Enter your 4-digit MPIN</h2>
              <p className="mt-1 text-xs text-slate-500 dark:text-slate-300">
                Account <span className="font-mono font-semibold text-[#132a3f] dark:text-[#f7f9ff]">{maskMobile(mobileNumber)}</span>{' '}
                <button
                  type="button"
                  onClick={() => {
                    setPin('')
                    setShowPin(false)
                    setStage(1)
                  }}
                  className="ml-1 font-semibold text-[#0b5ea2] hover:underline dark:text-[#93c5fd]"
                >
                  Change
                </button>
              </p>
            </div>

            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <label htmlFor={pinId} className="text-xs font-semibold text-slate-600 dark:text-slate-200">
                  4-digit MPIN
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

              {/* Iconic GCash 4-dot MPIN indicator */}
              <div className="flex justify-center gap-4 py-1" aria-hidden="true">
                {[0, 1, 2, 3].map(idx => (
                  <span
                    key={idx}
                    className={cn(
                      'h-4 w-4 rounded-full border-2 transition-all',
                      pin.length > idx
                        ? 'scale-110 border-[#0b5ea2] bg-[#0b5ea2] dark:border-[#60a5fa] dark:bg-[#60a5fa]'
                        : 'border-slate-300 bg-white dark:border-white/25 dark:bg-[#252836]',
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
                className="min-h-[46px] w-full rounded-[10px] border border-slate-300 bg-slate-50 px-4 py-2 text-center font-mono text-xl font-bold tracking-[0.65em] text-[#132a3f] focus:border-[#0b5ea2] focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#0b5ea2]/25 dark:border-white/15 dark:bg-[#252836] dark:text-[#f7f9ff] dark:placeholder:text-slate-500 dark:focus:border-[#60a5fa] dark:focus:bg-[#2a2e3d]"
              />
            </div>

            <div className="space-y-2.5 pt-1">
              <button
                type="button"
                disabled={!pinValid}
                onClick={() => setStage(3)}
                className="inline-flex min-h-[46px] w-full items-center justify-center gap-2 rounded-full bg-[#0b5ea2] px-5 py-2.5 text-sm font-bold tracking-wide text-white shadow-sm transition hover:bg-[#094e87] disabled:cursor-not-allowed disabled:opacity-50 dark:bg-[#156bb5] dark:hover:bg-[#1b7cd0]"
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
                className="inline-flex min-h-[40px] w-full items-center justify-center gap-1.5 rounded-full text-xs font-semibold text-slate-500 hover:bg-slate-100 hover:text-[#132a3f] dark:text-slate-300 dark:hover:bg-white/10 dark:hover:text-white"
              >
                <ArrowLeft size={14} aria-hidden="true" /> Back
              </button>
            </div>
          </div>
        ) : null}

        {stage === 3 ? (
          <div className="space-y-5">
            <div className="space-y-2">
              <p className="text-[11px] font-bold uppercase tracking-wider text-slate-400 dark:text-slate-400">Pay With</p>
              <div className="flex items-center justify-between rounded-[10px] border border-[#0b5ea2]/25 bg-[#0b5ea2]/5 px-3.5 py-2.5 dark:border-[#60a5fa]/30 dark:bg-[#0b5ea2]/20">
                <div className="flex items-center gap-2.5">
                  <span className="flex h-8 w-8 items-center justify-center rounded-full bg-[#0b5ea2] text-white">
                    <Wallet size={15} aria-hidden="true" />
                  </span>
                  <div>
                    <p className="text-sm font-bold text-[#132a3f] dark:text-[#f7f9ff]">GCash</p>
                    <p className="font-mono text-xs text-slate-500 dark:text-slate-300">{maskMobile(mobileNumber)}</p>
                  </div>
                </div>
                <span className="h-4 w-4 rounded-full border-4 border-[#0b5ea2] bg-white dark:border-[#60a5fa] dark:bg-[#1e202b]" aria-hidden="true" />
              </div>
            </div>

            <div className="space-y-2">
              <p className="text-[11px] font-bold uppercase tracking-wider text-slate-400 dark:text-slate-400">You are about to pay</p>
              <dl className="space-y-2 rounded-[10px] bg-slate-50 p-3.5 text-sm dark:border dark:border-white/10 dark:bg-[#252836]">
                <div className="flex items-center justify-between gap-2">
                  <dt className="text-slate-500 dark:text-slate-300">Amount</dt>
                  <dd className="font-semibold tabular-nums text-[#132a3f] dark:text-[#f7f9ff]">
                    {paymentMoney(options.remainingCentavos)}
                  </dd>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <dt className="text-slate-500 dark:text-slate-300">Transaction Fee</dt>
                  <dd className="font-semibold tabular-nums text-[#132a3f] dark:text-[#f7f9ff]">₱0.00</dd>
                </div>
                <div className="flex items-center justify-between gap-2 border-t border-slate-200 pt-2.5 dark:border-white/10">
                  <dt className="font-bold text-[#132a3f] dark:text-[#f7f9ff]">Total</dt>
                  <dd className="text-xl font-extrabold tabular-nums text-[#0b5ea2] dark:text-[#93c5fd]">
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
                className="inline-flex min-h-[48px] w-full items-center justify-center gap-2 rounded-full bg-[#0b5ea2] px-5 py-2.5 text-sm font-bold tracking-wide text-white shadow-sm transition hover:bg-[#094e87] disabled:cursor-not-allowed disabled:opacity-50 dark:bg-[#156bb5] dark:hover:bg-[#1b7cd0]"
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
                className="inline-flex min-h-[40px] w-full items-center justify-center gap-1.5 rounded-full text-xs font-semibold text-slate-500 hover:bg-slate-100 hover:text-[#132a3f] dark:text-slate-300 dark:hover:bg-white/10 dark:hover:text-white"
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
              className="flex flex-col items-center rounded-[10px] border border-[#bbf7d0] bg-[#f0fdf4] px-4 py-4 text-center text-[#166534] dark:border-[#166534] dark:bg-[#166534] dark:text-white"
            >
              <CheckCircle2 size={32} className="text-[#16a34a] dark:text-[#86efac]" aria-hidden="true" />
              <p className="mt-2 text-base font-bold">Payment sent</p>
              <p className="mt-0.5 font-mono text-xs font-semibold opacity-90">
                Ref. No. {formatGcashReference(checkout.gcashReference)}
              </p>
            </div>

            <div className="flex justify-center rounded-[10px] border border-slate-200 bg-slate-50 p-2.5 dark:border-white/12 dark:bg-[#252836]">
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
                  className="inline-flex min-h-[46px] w-full items-center justify-center gap-2 rounded-full bg-[#0b5ea2] px-5 py-2.5 text-sm font-bold text-white shadow-sm hover:bg-[#094e87] dark:bg-[#156bb5] dark:hover:bg-[#1b7cd0]"
                >
                  View Payment Record <ArrowRight size={16} aria-hidden="true" />
                </Link>
              ) : (
                <button
                  type="button"
                  disabled={sending}
                  onClick={() => void handleSendToAdmin()}
                  className="inline-flex min-h-[46px] w-full items-center justify-center gap-2 rounded-full bg-[#0b5ea2] px-5 py-2.5 text-sm font-bold text-white shadow-sm hover:bg-[#094e87] disabled:opacity-50 dark:bg-[#156bb5] dark:hover:bg-[#1b7cd0]"
                >
                  <Send size={15} aria-hidden="true" />
                  {sending ? 'Sending…' : 'Send receipt to Library Staff'}
                </button>
              )}

              <button
                type="button"
                disabled={downloading || sending}
                onClick={() => void handleDownloadPng()}
                className="inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-full border border-slate-300 bg-white px-5 py-2 text-sm font-semibold text-[#132a3f] hover:bg-slate-50 disabled:opacity-50 dark:border-white/20 dark:bg-[#252836] dark:text-[#f7f9ff] dark:hover:bg-white/10"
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
