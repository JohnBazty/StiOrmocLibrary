import { useCallback, useEffect, useId, useRef, useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { ArrowLeft, ArrowRight, Check, Copy, QrCode, Upload, Wallet } from 'lucide-react'
import { SelectedFilePreview } from '../../components/SelectedFilePreview'
import { Button, NoticeBanner, PageHeader, SectionCard, StatusBadge, cn } from '../../components/ui'
import { getCurrentIdentity } from '../auth/auth-storage'
import { GcashReferenceInput, type GcashReferenceStatus } from './GcashReferenceInput'
import { MockGcashCheckoutCard } from './MockGcashCheckoutCard'
import { notifyPaymentUpdate } from './payment-updates'
import {
  formatGcashReference,
  gcashApi,
  paymentMoney,
  type GcashOptions,
  type PaymentKind,
} from './payments-api'

const VALID_KINDS: PaymentKind[] = ['Printing', 'Fine', 'LostBook', 'Other']
const MAX_BYTES = 3 * 1024 * 1024

function kindLabel(kind: PaymentKind): string {
  if (kind === 'Printing') return 'Printing request'
  if (kind === 'LostBook') return 'Lost-book replacement'
  if (kind === 'Other') return 'Library service charge'
  return 'Library fine'
}

export function GcashPaymentPage() {
  const [params] = useSearchParams()
  const navigate = useNavigate()
  const prefix = getCurrentIdentity()?.role === 'Faculty' ? '/faculty' : '/student'

  const rawKind = params.get('kind') ?? ''
  const rawTarget = params.get('targetId') ?? ''
  const kind = VALID_KINDS.includes(rawKind as PaymentKind) ? (rawKind as PaymentKind) : null
  const targetId = /^[1-9]\d*$/.test(rawTarget) ? Number(rawTarget) : null

  const [options, setOptions] = useState<GcashOptions | null>(null)
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState('')

  const [gcashReference, setGcashReference] = useState('')
  const [refStatus, setRefStatus] = useState<GcashReferenceStatus>('idle')
  const [senderMobile, setSenderMobile] = useState('')
  const [mobileTouched, setMobileTouched] = useState(false)
  const [receiptFile, setReceiptFile] = useState<File | null>(null)
  const [fileError, setFileError] = useState('')
  const [submitError, setSubmitError] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [copied, setCopied] = useState(false)
  const [selectedTab, setSelectedTab] = useState<'mock' | 'manual'>('mock')

  const fileInputRef = useRef<HTMLInputElement>(null)
  const requestKeyRef = useRef<string>(crypto.randomUUID())
  const mobileId = useId()
  const fileId = useId()

  const load = useCallback(async () => {
    if (!kind || !targetId) {
      setLoading(false)
      setOptions(null)
      setLoadError('')
      return
    }
    setLoading(true)
    setLoadError('')
    try {
      const data = await gcashApi.options(kind, targetId)
      setOptions(data)
      if (data.pendingMockCheckout || data.checkoutMode === 'MockWallet' || data.checkoutMode === 'Both') {
        setSelectedTab('mock')
      } else {
        setSelectedTab('manual')
      }
    } catch (error) {
      setOptions(null)
      setLoadError(error instanceof Error ? error.message : 'GCash payment details could not load. Please try again.')
    } finally {
      setLoading(false)
    }
  }, [kind, targetId])

  useEffect(() => {
    void load()
  }, [load])

  const backPath = kind === 'Printing' ? `${prefix}/printing` : `${prefix}/fines`
  const backLabel = kind === 'Printing' ? 'Back to Printing' : 'Back to Fines & Clearance'

  const trimmedMobile = senderMobile.trim()
  const mobileInvalid = mobileTouched && trimmedMobile.length > 0 && !/^09\d{9}$/.test(trimmedMobile)

  function handleFilePick(file: File | null) {
    setFileError('')
    if (!file) {
      setReceiptFile(null)
      return
    }
    if (!['image/png', 'image/jpeg'].includes(file.type)) {
      setFileError('Choose a PNG or JPEG screenshot of your GCash receipt.')
      setReceiptFile(null)
      if (fileInputRef.current) fileInputRef.current.value = ''
      return
    }
    if (file.size > MAX_BYTES) {
      setFileError('Receipt screenshot must be 3 MB or smaller.')
      setReceiptFile(null)
      if (fileInputRef.current) fileInputRef.current.value = ''
      return
    }
    setReceiptFile(file)
  }

  async function handleCopyNumber(mobile: string) {
    try {
      await navigator.clipboard.writeText(mobile)
      setCopied(true)
      setTimeout(() => setCopied(false), 2000)
    } catch {
      setCopied(false)
    }
  }

  const canSubmit =
    Boolean(options?.paymentAllowed) &&
    gcashReference.length === 13 &&
    refStatus !== 'duplicate' &&
    refStatus !== 'checking' &&
    !mobileInvalid &&
    Boolean(receiptFile) &&
    !submitting

  async function handleSubmit(event: React.FormEvent) {
    event.preventDefault()
    if (!kind || !targetId || !options?.paymentAllowed || !receiptFile || submitting) return
    setSubmitError('')
    setSubmitting(true)
    try {
      const submission = await gcashApi.submit({
        kind,
        targetId,
        gcashReference,
        senderMobile: trimmedMobile || undefined,
        requestKey: requestKeyRef.current,
        receipt: receiptFile,
      })
      notifyPaymentUpdate()
      setReceiptFile(null)
      if (fileInputRef.current) fileInputRef.current.value = ''
      navigate(`/payments/result?submission=${encodeURIComponent(submission.submissionId)}`)
    } catch (error) {
      // Keep draft values & selected file intact for retry with the same idempotency key.
      setSubmitError(error instanceof Error ? error.message : 'Your GCash payment could not be submitted. Please try again.')
    } finally {
      setSubmitting(false)
    }
  }

  if (!kind || !targetId) {
    return (
      <main className="mx-auto max-w-4xl space-y-5 px-4 py-6 sm:px-6">
        <PageHeader
          eyebrow="GCash payment"
          title="Select a bill to pay with GCash"
          description="Open a printing request, fine, or service charge first so we can load the exact amount due."
        />
        <SectionCard className="p-5 sm:p-6">
          <div className="flex flex-wrap gap-3">
            <Link
              to={`${prefix}/printing`}
              className="inline-flex min-h-[44px] items-center gap-2 rounded-[6px] bg-[#0b5ea2] px-4 py-2 text-sm font-semibold text-white hover:bg-[#094e87] sm:min-h-[40px]"
            >
              Open Printing Service <ArrowRight size={16} aria-hidden="true" />
            </Link>
            <Link
              to={`${prefix}/fines`}
              className="inline-flex min-h-[44px] items-center gap-2 rounded-[6px] border border-[var(--sl-border)] bg-[var(--sl-surface)] px-4 py-2 text-sm font-semibold text-[var(--sl-text)] hover:bg-[var(--sl-surface-subtle)] sm:min-h-[40px]"
            >
              Open Fines & Clearance <ArrowRight size={16} aria-hidden="true" />
            </Link>
          </div>
        </SectionCard>
      </main>
    )
  }

  return (
    <main className="mx-auto max-w-5xl space-y-5 px-4 py-6 sm:px-6">
      <div>
        <Link
          to={backPath}
          className="inline-flex min-h-[44px] items-center gap-1.5 text-sm font-semibold text-[#0b5ea2] hover:underline sm:min-h-0"
        >
          <ArrowLeft size={16} aria-hidden="true" />
          {backLabel}
        </Link>
      </div>

      <PageHeader
        eyebrow="GCash payment"
        title="Pay with GCash"
        description="Complete your payment directly with GCash Express Pay or upload a receipt screenshot from your GCash app."
      />

      {loading ? (
        <SectionCard className="p-6">
          <p role="status" className="text-sm text-[var(--sl-text-secondary)]">
            Loading bill and library GCash details…
          </p>
        </SectionCard>
      ) : loadError ? (
        <NoticeBanner tone="error" title="Could not load payment details">
          <p>{loadError}</p>
          <Button variant="secondary" className="mt-3" onClick={() => void load()}>
            Try again
          </Button>
        </NoticeBanner>
      ) : options ? (
        <>
          {options.activeSubmission?.reviewStatus === 'Pending' ? (
            <SectionCard className="space-y-4 p-5 sm:p-6">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 className="text-base font-semibold text-[var(--sl-text)]">GCash payment awaiting verification</h2>
                  <p className="mt-1 text-sm text-[var(--sl-text-secondary)]">
                    You already submitted a GCash receipt for <strong>{options.description}</strong>. Please wait for library staff to verify it before paying again.
                  </p>
                </div>
                <StatusBadge tone="warning" status="Awaiting staff verification" />
              </div>
              <dl className="grid grid-cols-1 gap-3 rounded-[8px] border border-[var(--sl-border)] bg-[var(--sl-surface-subtle)] p-4 text-sm sm:grid-cols-2">
                <div>
                  <dt className="text-xs text-[var(--sl-text-secondary)]">Amount submitted</dt>
                  <dd className="font-semibold tabular-nums text-[var(--sl-text)]">{paymentMoney(options.activeSubmission.amountCentavos)}</dd>
                </div>
                <div>
                  <dt className="text-xs text-[var(--sl-text-secondary)]">GCash reference</dt>
                  <dd className="font-mono font-semibold tabular-nums text-[var(--sl-text)]">
                    {formatGcashReference(options.activeSubmission.gcashReference)}
                  </dd>
                </div>
              </dl>
              <div className="flex flex-wrap gap-3">
                <Link
                  to={`/payments/result?submission=${encodeURIComponent(options.activeSubmission.submissionId)}`}
                  className="inline-flex min-h-[44px] items-center gap-2 rounded-[6px] bg-[#0b5ea2] px-4 py-2 text-sm font-semibold text-white hover:bg-[#094e87] sm:min-h-[40px]"
                >
                  View GCash status <ArrowRight size={16} aria-hidden="true" />
                </Link>
                <Link
                  to={backPath}
                  className="inline-flex min-h-[44px] items-center gap-2 rounded-[6px] border border-[var(--sl-border)] bg-[var(--sl-surface)] px-4 py-2 text-sm font-semibold text-[var(--sl-text)] hover:bg-[var(--sl-surface-subtle)] sm:min-h-[40px]"
                >
                  {backLabel}
                </Link>
              </div>
            </SectionCard>
          ) : !options.paymentAllowed ? (
            <SectionCard className="space-y-4 p-5 sm:p-6">
              <NoticeBanner tone="warning" title="GCash payment is not available for this charge">
                <p>{options.blockedReason || 'This charge cannot be paid through GCash right now.'}</p>
              </NoticeBanner>
              <p className="text-sm text-[var(--sl-text-secondary)]">
                You can still settle eligible charges in person at the library counter with no added transaction fee.
              </p>
              <div className="flex flex-wrap gap-3">
                <Link
                  to={backPath}
                  className="inline-flex min-h-[44px] items-center gap-2 rounded-[6px] bg-[#0b5ea2] px-4 py-2 text-sm font-semibold text-white hover:bg-[#094e87] sm:min-h-[40px]"
                >
                  {backLabel}
                </Link>
              </div>
            </SectionCard>
          ) : (
            <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
              {/* Left Column — Library GCash Details & Bill Summary */}
              <SectionCard className="space-y-5 p-5 sm:p-6 lg:col-span-5">
                <div className="space-y-3 border-b border-[var(--sl-border)] pb-4">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold uppercase tracking-wide text-[var(--sl-text-secondary)]">
                      {kindLabel(options.kind)}
                    </span>
                    <StatusBadge tone="info" status="₱0.00 fee" />
                  </div>
                  <h2 className="text-base font-semibold text-[var(--sl-text)]">{options.description}</h2>
                  <dl className="space-y-1.5 text-sm">
                    <div className="flex items-center justify-between">
                      <dt className="text-[var(--sl-text-secondary)]">Amount due</dt>
                      <dd className="text-xl font-semibold tabular-nums text-[var(--sl-text)]">
                        {paymentMoney(options.remainingCentavos)}
                      </dd>
                    </div>
                    <div className="flex items-center justify-between">
                      <dt className="text-[var(--sl-text-secondary)]">Transaction fee</dt>
                      <dd className="font-medium tabular-nums text-[var(--sl-text)]">₱0.00</dd>
                    </div>
                  </dl>
                </div>

                {selectedTab === 'manual' || options.checkoutMode === 'ManualReceipt' || !options.checkoutMode ? (
                  <div className="space-y-3">
                    <h3 className="flex items-center gap-2 text-sm font-semibold text-[var(--sl-text)]">
                      <QrCode size={16} className="text-[#0b5ea2]" aria-hidden="true" />
                      Library GCash account
                    </h3>

                    {options.receiver.hasQrImage ? (
                      <div className="flex justify-center rounded-[8px] border border-[var(--sl-border)] bg-white p-4">
                        <img
                          src={gcashApi.qrUrl()}
                          alt={`GCash QR code for ${options.receiver.accountName}`}
                          className="max-h-56 w-auto object-contain"
                        />
                      </div>
                    ) : (
                      <div className="rounded-[8px] border border-dashed border-[var(--sl-border)] bg-[var(--sl-surface-subtle)] p-4 text-center text-xs text-[var(--sl-text-secondary)]">
                        Library QR image is not uploaded yet. Send using the mobile number below or ask library staff.
                      </div>
                    )}

                    <dl className="space-y-2 rounded-[8px] border border-[var(--sl-border)] bg-[var(--sl-surface-subtle)] p-3.5 text-sm">
                      <div>
                        <dt className="text-xs text-[var(--sl-text-secondary)]">Account name</dt>
                        <dd className="font-semibold text-[var(--sl-text)]">{options.receiver.accountName}</dd>
                      </div>
                      <div>
                        <dt className="text-xs text-[var(--sl-text-secondary)]">GCash mobile number</dt>
                        <dd className="mt-0.5 flex flex-wrap items-center justify-between gap-2">
                          <span className="font-mono font-semibold tabular-nums text-[var(--sl-text)]">
                            {options.receiver.mobileNumber || 'Ask library counter'}
                          </span>
                          {options.receiver.mobileNumber ? (
                            <Button
                              type="button"
                              variant="secondary"
                              className="min-h-[36px] px-2.5 text-xs"
                              onClick={() => void handleCopyNumber(options.receiver.mobileNumber!)}
                            >
                              {copied ? <Check size={14} aria-hidden="true" /> : <Copy size={14} aria-hidden="true" />}
                              {copied ? 'Copied' : 'Copy number'}
                            </Button>
                          ) : null}
                        </dd>
                      </div>
                    </dl>

                    <div className="space-y-1 text-xs leading-relaxed text-[var(--sl-text-secondary)]">
                      <p className="font-semibold text-[var(--sl-text)]">How to pay</p>
                      {options.receiver.instructions ? (
                        <p className="whitespace-pre-line">{options.receiver.instructions}</p>
                      ) : (
                        <ol className="list-decimal space-y-1 pl-4">
                          <li>Send exactly <strong>{paymentMoney(options.remainingCentavos)}</strong> to the library GCash account.</li>
                          <li>Save a clear screenshot of your GCash receipt showing the 13-digit Ref. No.</li>
                          <li>Enter the 13-digit reference and upload your screenshot on the right.</li>
                        </ol>
                      )}
                    </div>
                  </div>
                ) : (
                  <div className="space-y-3">
                    <dl className="space-y-2 rounded-[8px] border border-[var(--sl-border)] bg-[var(--sl-surface-subtle)] p-3.5 text-sm">
                      <div>
                        <dt className="text-xs text-[var(--sl-text-secondary)]">Pay to</dt>
                        <dd className="font-semibold text-[var(--sl-text)]">{options.receiver.accountName}</dd>
                      </div>
                      {options.receiver.mobileNumber ? (
                        <div>
                          <dt className="text-xs text-[var(--sl-text-secondary)]">Library GCash number</dt>
                          <dd className="font-mono font-semibold tabular-nums text-[var(--sl-text)]">
                            {options.receiver.mobileNumber}
                          </dd>
                        </div>
                      ) : null}
                    </dl>
                    <div className="space-y-1.5 text-xs leading-relaxed text-[var(--sl-text-secondary)]">
                      <p className="font-semibold text-[var(--sl-text)]">What happens next</p>
                      <ol className="list-decimal space-y-1 pl-4">
                        <li>Enter your GCash mobile number and 4-digit MPIN.</li>
                        <li>Review the exact bill amount ({paymentMoney(options.remainingCentavos)}) and confirm payment.</li>
                        <li>Download your GCash receipt and send it to library staff for verification.</li>
                      </ol>
                    </div>
                  </div>
                )}
              </SectionCard>

              {/* Right Column — Mock GCash Checkout or Record Your GCash Payment */}
              <SectionCard className="p-5 sm:p-6 lg:col-span-7">
                {options.checkoutMode === 'Both' ? (
                  <div
                    role="tablist"
                    aria-label="GCash checkout method"
                    className="mb-5 grid grid-cols-2 gap-1.5 rounded-[8px] border border-[var(--sl-border)] bg-[var(--sl-surface-subtle)] p-1"
                  >
                    <button
                      type="button"
                      role="tab"
                      aria-selected={selectedTab === 'mock'}
                      onClick={() => setSelectedTab('mock')}
                      className={cn(
                        'min-h-[40px] whitespace-nowrap rounded-[6px] px-3 py-2 text-xs font-semibold transition sm:text-sm',
                        selectedTab === 'mock'
                          ? 'bg-[#0b5ea2] text-white shadow-sm'
                          : 'text-[var(--sl-text-secondary)] hover:text-[var(--sl-text)]',
                      )}
                    >
                      GCash Express Pay
                    </button>
                    <button
                      type="button"
                      role="tab"
                      aria-selected={selectedTab === 'manual'}
                      onClick={() => setSelectedTab('manual')}
                      className={cn(
                        'min-h-[40px] whitespace-nowrap rounded-[6px] px-3 py-2 text-xs font-semibold transition sm:text-sm',
                        selectedTab === 'manual'
                          ? 'bg-[#0b5ea2] text-white shadow-sm'
                          : 'text-[var(--sl-text-secondary)] hover:text-[var(--sl-text)]',
                      )}
                    >
                      Upload Receipt
                    </button>
                  </div>
                ) : null}

                {options.checkoutMode === 'MockWallet' ||
                (options.checkoutMode === 'Both' && selectedTab === 'mock') ||
                (options.pendingMockCheckout && options.checkoutMode !== 'ManualReceipt') ? (
                  <MockGcashCheckoutCard options={options} backPath={backPath} />
                ) : (
                <form onSubmit={event => void handleSubmit(event)} className="space-y-5" noValidate>
                  <div>
                    <h2 className="flex items-center gap-2 text-base font-semibold text-[var(--sl-text)]">
                      <Wallet size={18} className="text-[#0b5ea2]" aria-hidden="true" />
                      Record your GCash payment
                    </h2>
                    <p className="mt-1 text-sm text-[var(--sl-text-secondary)]">
                      Staff verify your receipt against the library GCash account before issuing your official payment record.
                    </p>
                  </div>

                  {options.activeSubmission?.reviewStatus === 'Rejected' ? (
                    <NoticeBanner tone="warning" title="Previous submission returned for correction">
                      <p>{options.activeSubmission.reviewNote || 'Please check your reference number and upload a clearer screenshot.'}</p>
                    </NoticeBanner>
                  ) : null}

                  {submitError ? (
                    <NoticeBanner tone="error" title="Could not submit GCash payment">
                      <p>{submitError}</p>
                    </NoticeBanner>
                  ) : null}

                  <GcashReferenceInput
                    value={gcashReference}
                    onChange={setGcashReference}
                    scope="user"
                    disabled={submitting}
                    onAvailabilityChange={setRefStatus}
                  />

                  <div className="space-y-1.5">
                    <label htmlFor={mobileId} className="text-[13px] font-semibold text-[var(--sl-text)]">
                      Your GCash mobile number <span className="font-normal text-[var(--sl-text-secondary)]">(optional)</span>
                    </label>
                    <input
                      id={mobileId}
                      type="tel"
                      inputMode="numeric"
                      maxLength={11}
                      placeholder="09171234567"
                      value={senderMobile}
                      disabled={submitting}
                      aria-invalid={mobileInvalid ? 'true' : 'false'}
                      onChange={event => setSenderMobile(event.target.value.replace(/\D/g, '').slice(0, 11))}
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
                        Enter an 11-digit Philippine mobile number starting with 09, or leave blank.
                      </p>
                    ) : null}
                  </div>

                  <div className="rounded-[8px] border border-[var(--sl-border)] bg-[var(--sl-surface-subtle)] px-3.5 py-2.5 text-sm">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[var(--sl-text-secondary)]">Exact amount to record</span>
                      <strong className="tabular-nums text-[var(--sl-text)]">{paymentMoney(options.remainingCentavos)}</strong>
                    </div>
                  </div>

                  <div className="space-y-2">
                    <label htmlFor={fileId} className="block text-[13px] font-semibold text-[var(--sl-text)]">
                      GCash receipt screenshot <span className="text-[#b42318]" aria-hidden="true">*</span>
                    </label>
                    <input
                      ref={fileInputRef}
                      id={fileId}
                      type="file"
                      accept="image/png,image/jpeg"
                      disabled={submitting}
                      onChange={event => handleFilePick(event.target.files?.[0] ?? null)}
                      className="block w-full cursor-pointer rounded-[6px] border border-[var(--sl-border)] bg-[var(--sl-surface)] px-3 py-2 text-sm text-[var(--sl-text)] file:mr-3 file:rounded-[6px] file:border-0 file:bg-[#0b5ea2]/12 file:px-3 file:py-1.5 file:text-xs file:font-semibold file:text-[#0b5ea2] hover:file:bg-[#0b5ea2]/20 dark:file:bg-[#0b5ea2]/35 dark:file:text-[#bfdbfe] dark:hover:file:bg-[#0b5ea2]/50"
                    />
                    <p className="text-[13px] text-[var(--sl-text-secondary)]">
                      PNG or JPEG up to 3 MB. Make sure the amount and 13-digit Ref. No. are clearly readable.
                    </p>
                    {fileError ? (
                      <p role="alert" className="text-[13px] text-[#991b1b] dark:text-[#fca5a5]">
                        {fileError}
                      </p>
                    ) : null}
                    <SelectedFilePreview
                      file={receiptFile}
                      disabled={submitting}
                      removeLabel="Remove receipt screenshot"
                      onRemove={() => {
                        setReceiptFile(null)
                        if (fileInputRef.current) fileInputRef.current.value = ''
                      }}
                    />
                  </div>

                  <div className="flex flex-col-reverse gap-2.5 border-t border-[var(--sl-border)] pt-4 sm:flex-row sm:items-center sm:justify-end sm:gap-3">
                    <Link
                      to={backPath}
                      className="inline-flex min-h-[44px] items-center justify-center rounded-[6px] border border-[var(--sl-border)] px-4 py-2 text-sm font-semibold text-[var(--sl-text)] hover:bg-[var(--sl-surface-subtle)] sm:min-h-[40px]"
                    >
                      Cancel
                    </Link>
                    <Button type="submit" disabled={!canSubmit} className="min-h-[44px] w-full sm:min-h-[40px] sm:w-auto">
                      <Upload size={16} aria-hidden="true" />
                      {submitting ? 'Submitting GCash payment…' : 'Submit GCash payment'}
                    </Button>
                  </div>
                </form>
                )}
              </SectionCard>
            </div>
          )}
        </>
      ) : null}
    </main>
  )
}
