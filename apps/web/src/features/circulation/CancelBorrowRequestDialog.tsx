import { useState } from 'react'
import { Button, FormField, LumoDialog, NoticeBanner } from '../../components/ui'

export function CancelBorrowRequestDialog({
  title,
  busy,
  error,
  onCancel,
  onConfirm,
  requireReason = false,
  eyebrow = 'Pending request',
  dialogTitle = 'Cancel counter claim?',
  confirmLabel = 'Cancel request',
  keepLabel = 'Keep request',
  placeholder = 'Student cancelled or did not proceed',
}: {
  title: string
  busy: boolean
  error: string
  onCancel: () => void
  onConfirm: (reason: string) => void
  requireReason?: boolean
  eyebrow?: string
  dialogTitle?: string
  confirmLabel?: string
  keepLabel?: string
  placeholder?: string
}) {
  const [reason, setReason] = useState('')
  const trimmedReason = reason.trim()
  const submitDisabled = busy || (requireReason && !trimmedReason)
  return (
    <LumoDialog
      eyebrow={eyebrow}
      title={dialogTitle}
      busy={busy}
      onClose={onCancel}
      footer={
        <>
          <Button variant="secondary" disabled={busy} onClick={onCancel}>{keepLabel}</Button>
          <Button variant="danger" disabled={submitDisabled} onClick={() => onConfirm(trimmedReason)}>{busy ? 'Cancelling…' : confirmLabel}</Button>
        </>
      }
    >
      <div className="space-y-4">
        <NoticeBanner tone="warning" className="mb-0">
          Cancel <strong>{title}</strong>? Its physical copy will be released for other catalog users.
        </NoticeBanner>
        {error ? <NoticeBanner tone="error" className="mb-0">{error}</NoticeBanner> : null}
        <FormField
          id="cancel-borrow-reason"
          label={requireReason ? 'Reason for cancellation *' : 'Reason (optional)'}
          helperText={requireReason ? 'This reason will be sent to the borrower so they know why the handover was cancelled.' : undefined}
        >
          <textarea
            id="cancel-borrow-reason"
            required={requireReason}
            value={reason}
            maxLength={255}
            onChange={(event) => setReason(event.target.value)}
            rows={3}
            className="sl-input"
            placeholder={placeholder}
          />
        </FormField>
      </div>
    </LumoDialog>
  )
}
