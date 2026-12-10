import { useEffect, useId, useRef, useState } from 'react'
import { QrCode, Upload } from 'lucide-react'
import { SelectedFilePreview } from '../../components/SelectedFilePreview'
import { RequiredMark, Button, NoticeBanner, SectionCard, cn } from '../../components/ui'
import { gcashApi, type GcashAdminConfig, type GcashCheckoutMode } from './payments-api'

const MAX_BYTES = 3 * 1024 * 1024

export function GcashAvailabilitySetup() {
  const [saved, setSaved] = useState<GcashAdminConfig | null>(null)
  const [enabled, setEnabled] = useState(true)
  const [accountName, setAccountName] = useState('STI College Ormoc Library')
  const [mobileNumber, setMobileNumber] = useState('')
  const [instructions, setInstructions] = useState('')
  const [checkoutMode, setCheckoutMode] = useState<GcashCheckoutMode>('Both')
  const [mockAcceptAny, setMockAcceptAny] = useState(true)
  const [mockAutoVerify, setMockAutoVerify] = useState(false)
  const [reason, setReason] = useState('')
  const [qrFile, setQrFile] = useState<File | null>(null)
  const [qrError, setQrError] = useState('')
  const [busy, setBusy] = useState(false)
  const [uploadingQr, setUploadingQr] = useState(false)
  const [error, setError] = useState('')
  const [message, setMessage] = useState('')

  const fileInputRef = useRef<HTMLInputElement>(null)
  const nameId = useId()
  const mobileId = useId()
  const instructionsId = useId()
  const reasonId = useId()
  const qrId = useId()

  async function load() {
    setError('')
    try {
      const data = await gcashApi.getConfig()
      setSaved(data)
      setEnabled(data.enabled)
      setAccountName(data.account_name || 'STI College Ormoc Library')
      setMobileNumber(data.mobile_number ?? '')
      setInstructions(data.instructions ?? '')
      setCheckoutMode(data.checkout_mode ?? 'Both')
      setMockAcceptAny(data.mock_accept_any_credentials !== false)
      setMockAutoVerify(data.mock_auto_verify === true)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Unable to load GCash settings.')
    }
  }

  useEffect(() => {
    void load()
  }, [])

  const trimmedMobile = mobileNumber.trim()
  const mobileInvalid = trimmedMobile.length > 0 && !/^09\d{9}$/.test(trimmedMobile)
  const nameInvalid = accountName.trim().length < 1 || accountName.trim().length > 120

  async function saveConfig(event: React.FormEvent) {
    event.preventDefault()
    if (!saved || busy || mobileInvalid || nameInvalid || reason.trim().length < 3) return
    setBusy(true)
    setError('')
    setMessage('')
    try {
      const updated = await gcashApi.updateConfig({
        enabled,
        account_name: accountName.trim(),
        mobile_number: trimmedMobile,
        instructions: instructions.trim(),
        checkout_mode: checkoutMode,
        mock_accept_any_credentials: mockAcceptAny,
        mock_auto_verify: mockAutoVerify,
        version: saved.version,
        reason: reason.trim(),
      })
      setSaved(updated)
      setReason('')
      setMessage(
        updated.enabled
          ? 'GCash receiver settings saved. Students and faculty can submit GCash payment records.'
          : 'GCash receiver settings saved. New GCash submissions are paused; borrowers can pay at the library counter.',
      )
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Unable to save GCash settings.')
    } finally {
      setBusy(false)
    }
  }

  function handleQrPick(file: File | null) {
    setQrError('')
    if (!file) {
      setQrFile(null)
      return
    }
    if (!['image/png', 'image/jpeg'].includes(file.type)) {
      setQrError('Choose a PNG or JPEG image for the library GCash QR code.')
      setQrFile(null)
      if (fileInputRef.current) fileInputRef.current.value = ''
      return
    }
    if (file.size > MAX_BYTES) {
      setQrError('QR image must be 3 MB or smaller.')
      setQrFile(null)
      if (fileInputRef.current) fileInputRef.current.value = ''
      return
    }
    setQrFile(file)
  }

  async function handleQrUpload() {
    if (!qrFile || uploadingQr) return
    setUploadingQr(true)
    setQrError('')
    setMessage('')
    try {
      const updated = await gcashApi.uploadQr(qrFile)
      setSaved(updated)
      setQrFile(null)
      if (fileInputRef.current) fileInputRef.current.value = ''
      setMessage('Library GCash QR image updated.')
    } catch (cause) {
      setQrError(cause instanceof Error ? cause.message : 'Unable to upload QR image.')
    } finally {
      setUploadingQr(false)
    }
  }

  return (
    <div className="grid max-w-4xl grid-cols-1 gap-5 lg:grid-cols-12">
      <SectionCard className="p-5 sm:p-6 lg:col-span-7">
        <h2 className="text-base font-semibold text-[var(--sl-text)]">GCash receiver &amp; availability</h2>
        <p className="mt-1 text-sm text-[var(--sl-text-secondary)]">
          Configure the official library GCash account shown to students and faculty on the Pay with GCash page.
        </p>

        {error ? (
          <NoticeBanner tone="error" title="Could not save settings" className="mt-4">
            <p>{error}</p>
          </NoticeBanner>
        ) : null}
        {message ? (
          <NoticeBanner tone="success" title="Settings updated" className="mt-4">
            <p>{message}</p>
          </NoticeBanner>
        ) : null}

        {saved ? (
          <form onSubmit={event => void saveConfig(event)} className="mt-5 space-y-4">
            <label className="flex min-h-[44px] items-center gap-3 rounded-[8px] border border-[var(--sl-border)] bg-[var(--sl-surface-subtle)] px-3.5 py-2 text-sm font-semibold text-[var(--sl-text)]">
              <input
                type="checkbox"
                checked={enabled}
                onChange={e => setEnabled(e.target.checked)}
                disabled={busy}
                className="h-4 w-4 rounded accent-[#0b5ea2]"
              />
              Accept new GCash payment submissions
            </label>

            <div className="space-y-1.5">
              <label htmlFor={nameId} className="block text-[13px] font-semibold text-[var(--sl-text)]">
                Library GCash account name<RequiredMark />
              </label>
              <input aria-required="true"
                id={nameId}
                type="text"
                maxLength={120}
                value={accountName}
                disabled={busy}
                onChange={e => setAccountName(e.target.value)}
                className={cn(
                  'min-h-[40px] w-full rounded-[6px] border px-3 py-2 text-sm bg-[var(--sl-surface)] text-[var(--sl-text)] focus:outline-none focus:ring-2 focus:ring-[#0b5ea2]/30',
                  nameInvalid ? 'border-[#b42318]' : 'border-[var(--sl-border)] focus:border-[#0b5ea2]',
                )}
              />
            </div>

            <div className="space-y-1.5">
              <label htmlFor={mobileId} className="block text-[13px] font-semibold text-[var(--sl-text)]">
                Library GCash mobile number
              </label>
              <input
                id={mobileId}
                type="tel"
                inputMode="numeric"
                maxLength={11}
                placeholder="09171234567"
                value={mobileNumber}
                disabled={busy}
                aria-invalid={mobileInvalid ? 'true' : 'false'}
                onChange={e => setMobileNumber(e.target.value.replace(/\D/g, '').slice(0, 11))}
                className={cn(
                  'min-h-[40px] w-full rounded-[6px] border px-3 py-2 font-mono text-sm tabular-nums bg-[var(--sl-surface)] text-[var(--sl-text)] focus:outline-none focus:ring-2 focus:ring-[#0b5ea2]/30',
                  mobileInvalid ? 'border-[#b42318]' : 'border-[var(--sl-border)] focus:border-[#0b5ea2]',
                )}
              />
              {mobileInvalid ? (
                <p role="alert" className="text-[13px] text-[#991b1b] dark:text-[#fca5a5]">
                  Enter an 11-digit Philippine mobile number starting with 09.
                </p>
              ) : null}
            </div>

            <div className="space-y-1.5">
              <label htmlFor={instructionsId} className="block text-[13px] font-semibold text-[var(--sl-text)]">
                Borrower payment instructions <span className="font-normal text-[var(--sl-text-secondary)]">(optional)</span>
              </label>
              <textarea
                id={instructionsId}
                rows={3}
                maxLength={1000}
                placeholder="Send the exact amount due, save your GCash receipt screenshot, and submit the 13-digit reference number."
                value={instructions}
                disabled={busy}
                onChange={e => setInstructions(e.target.value)}
                className="w-full rounded-[6px] border border-[var(--sl-border)] bg-[var(--sl-surface)] p-3 text-sm text-[var(--sl-text)] focus:border-[#0b5ea2] focus:outline-none focus:ring-2 focus:ring-[#0b5ea2]/30"
              />
            </div>

            <div className="space-y-3 rounded-[8px] border border-[var(--sl-border)] bg-[var(--sl-surface-subtle)] p-3.5">
              <p className="text-[13px] font-semibold text-[var(--sl-text)]">Mock GCash checkout settings (Practice mode)</p>

              <div className="space-y-1">
                <label htmlFor="gcash-checkout-mode" className="block text-xs font-semibold text-[var(--sl-text-secondary)]">
                  GCash checkout mode<RequiredMark />
                </label>
                <select aria-required="true"
                  id="gcash-checkout-mode"
                  value={checkoutMode}
                  disabled={busy}
                  onChange={e => setCheckoutMode(e.target.value as GcashCheckoutMode)}
                  className="min-h-[40px] w-full rounded-[6px] border border-[var(--sl-border)] bg-[var(--sl-surface)] px-3 py-2 text-sm text-[var(--sl-text)] focus:border-[#0b5ea2] focus:outline-none focus:ring-2 focus:ring-[#0b5ea2]/30"
                >
                  <option value="Both">Mock GCash + Manual Upload (Recommended)</option>
                  <option value="MockWallet">Mock GCash only</option>
                  <option value="ManualReceipt">Manual Upload only</option>
                </select>
              </div>

              <label className="flex cursor-pointer items-center gap-2.5 text-sm text-[var(--sl-text)]">
                <input
                  type="checkbox"
                  checked={mockAcceptAny}
                  disabled={busy}
                  onChange={e => setMockAcceptAny(e.target.checked)}
                  className="h-4 w-4 rounded accent-[#0b5ea2]"
                />
                <span>Accept any valid 09XXXXXXXXX mobile number + any 4-digit mock PIN</span>
              </label>

              <label className="flex cursor-pointer items-center gap-2.5 text-sm text-[var(--sl-text)]">
                <input
                  type="checkbox"
                  checked={mockAutoVerify}
                  disabled={busy}
                  onChange={e => setMockAutoVerify(e.target.checked)}
                  className="h-4 w-4 rounded accent-[#0b5ea2]"
                />
                <span>Auto-verify borrower Mock GCash payments instantly (skip Admin review queue)</span>
              </label>
            </div>

            <div className="space-y-1.5">
              <label htmlFor={reasonId} className="block text-[13px] font-semibold text-[var(--sl-text)]">
                Reason for this change<RequiredMark />
              </label>
              <input aria-required="true"
                id={reasonId}
                type="text"
                maxLength={1000}
                placeholder="e.g., Updated official STI Library GCash number"
                value={reason}
                disabled={busy}
                onChange={e => setReason(e.target.value)}
                className="min-h-[40px] w-full rounded-[6px] border border-[var(--sl-border)] bg-[var(--sl-surface)] px-3 py-2 text-sm text-[var(--sl-text)] focus:border-[#0b5ea2] focus:outline-none focus:ring-2 focus:ring-[#0b5ea2]/30"
              />
            </div>

            <Button type="submit" disabled={busy || mobileInvalid || nameInvalid || reason.trim().length < 3}>
              {busy ? 'Saving…' : 'Save GCash settings'}
            </Button>
          </form>
        ) : (
          <Button className="mt-4" variant="secondary" onClick={() => void load()}>
            Load GCash settings
          </Button>
        )}
      </SectionCard>

      <SectionCard className="space-y-4 p-5 sm:p-6 lg:col-span-5">
        <h2 className="flex items-center gap-2 text-base font-semibold text-[var(--sl-text)]">
          <QrCode size={18} className="text-[#0b5ea2]" aria-hidden="true" />
          Library GCash QR code
        </h2>
        <p className="text-sm text-[var(--sl-text-secondary)]">
          Upload a clear PNG or JPEG of the library GCash QR code (up to 3 MB).
        </p>

        {saved?.has_qr_image ? (
          <p className="rounded-[6px] bg-[#f0fdf4] px-3 py-2 text-xs font-semibold text-[#166534] dark:bg-[rgba(22,101,52,0.24)] dark:text-[#86efac]">
            A library GCash QR image is currently active. Upload a new file below to replace it.
          </p>
        ) : (
          <p className="rounded-[6px] bg-[var(--sl-surface-subtle)] px-3 py-2 text-xs text-[var(--sl-text-secondary)]">
            No QR image uploaded yet.
          </p>
        )}

        <div className="space-y-2">
          <label htmlFor={qrId} className="block text-[13px] font-semibold text-[var(--sl-text)]">
            Select QR image<RequiredMark />
          </label>
          <input aria-required="true"
            ref={fileInputRef}
            id={qrId}
            type="file"
            accept="image/png,image/jpeg"
            disabled={uploadingQr}
            onChange={e => handleQrPick(e.target.files?.[0] ?? null)}
            className="block w-full cursor-pointer rounded-[6px] border border-[var(--sl-border)] bg-[var(--sl-surface)] px-3 py-2 text-sm text-[var(--sl-text)] file:mr-3 file:rounded-[6px] file:border-0 file:bg-[#0b5ea2]/10 file:px-3 file:py-1.5 file:text-xs file:font-semibold file:text-[#0b5ea2]"
          />
          {qrError ? (
            <p role="alert" className="text-[13px] text-[#991b1b] dark:text-[#fca5a5]">
              {qrError}
            </p>
          ) : null}
          <SelectedFilePreview
            file={qrFile}
            disabled={uploadingQr}
            removeLabel="Remove selected QR image"
            onRemove={() => {
              setQrFile(null)
              if (fileInputRef.current) fileInputRef.current.value = ''
            }}
          />
        </div>

        <Button type="button" variant="secondary" disabled={!qrFile || uploadingQr} onClick={() => void handleQrUpload()}>
          <Upload size={15} aria-hidden="true" />
          {uploadingQr ? 'Uploading QR…' : 'Upload QR image'}
        </Button>
      </SectionCard>
    </div>
  )
}
