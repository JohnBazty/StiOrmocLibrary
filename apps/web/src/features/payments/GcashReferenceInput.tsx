import { useEffect, useId, useRef, useState } from 'react'
import { AlertCircle, CheckCircle2, Loader2 } from 'lucide-react'
import { cn } from '../../components/ui'
import { extractGcashReference, formatGcashReference, gcashApi, type GcashReferenceCheck } from './payments-api'

export type GcashReferenceStatus = 'idle' | 'checking' | 'available' | 'duplicate' | 'invalid'

type Props = {
  value: string
  onChange: (cleanDigits: string) => void
  scope?: 'user' | 'admin'
  disabled?: boolean
  label?: string
  helperText?: string
  externalError?: string
  checkReference?: (ref: string) => Promise<GcashReferenceCheck>
  onAvailabilityChange?: (status: GcashReferenceStatus) => void
}

export function GcashReferenceInput({
  value,
  onChange,
  scope = 'user',
  disabled = false,
  label = 'GCash reference number',
  helperText = 'Enter the 13-digit Ref. No. from your GCash receipt (or paste the GCash SMS).',
  externalError = '',
  checkReference,
  onAvailabilityChange,
}: Props) {
  const inputId = useId()
  const helperId = `${inputId}-helper`
  const errorId = `${inputId}-error`
  const [touched, setTouched] = useState(false)
  const [status, setStatus] = useState<GcashReferenceStatus>('idle')
  const [checkMessage, setCheckMessage] = useState('')
  const requestSeq = useRef(0)

  const clean = value.replace(/\D/g, '').slice(0, 13)
  const formatted = formatGcashReference(clean)
  const incompleteError = touched && clean.length > 0 && clean.length < 13
    ? `Enter all 13 digits from your GCash receipt (${13 - clean.length} more needed).`
    : ''

  useEffect(() => {
    onAvailabilityChange?.(status)
  }, [status, onAvailabilityChange])

  useEffect(() => {
    if (clean.length !== 13) {
      setStatus(clean.length > 0 && touched ? 'invalid' : 'idle')
      setCheckMessage('')
      return
    }

    const seq = ++requestSeq.current
    setStatus('checking')
    setCheckMessage('Checking reference number…')

    const timer = setTimeout(() => {
      const checker = checkReference ?? ((ref: string) => gcashApi.checkReference(ref, scope))
      void checker(clean)
        .then(result => {
          if (seq !== requestSeq.current) return
          if (result.available) {
            setStatus('available')
            setCheckMessage(result.message || 'Reference number is available.')
          } else {
            setStatus('duplicate')
            setCheckMessage(result.message || 'This 13-digit GCash reference number is already used.')
          }
        })
        .catch(() => {
          if (seq !== requestSeq.current) return
          // Do not block typing if network check fails; server enforces uniqueness on submit.
          setStatus('idle')
          setCheckMessage('')
        })
    }, 250)

    return () => clearTimeout(timer)
  }, [clean, scope, checkReference, touched])

  const inlineError = externalError || (status === 'duplicate' ? checkMessage : '') || incompleteError
  const isInvalid = Boolean(inlineError)

  function handleChange(raw: string) {
    const next = extractGcashReference(raw)
    onChange(next)
  }

  return (
    <div className="space-y-1.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <label htmlFor={inputId} className="text-[13px] font-semibold text-[var(--sl-text)]">
          {label} <span className="text-[#b42318]" aria-hidden="true">*</span>
        </label>
        <span
          className={cn(
            'inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-semibold tabular-nums',
            clean.length === 13 && status === 'available'
              ? 'bg-[#f0fdf4] text-[#166534] dark:bg-[rgba(22,101,52,0.24)] dark:text-[#86efac]'
              : isInvalid
                ? 'bg-[#fef2f2] text-[#991b1b] dark:bg-[rgba(180,35,24,0.22)] dark:text-[#fca5a5]'
                : 'bg-[var(--sl-surface-subtle)] text-[var(--sl-text-secondary)]',
          )}
        >
          {clean.length} / 13 digits
        </span>
      </div>

      <input
        id={inputId}
        type="text"
        inputMode="numeric"
        autoComplete="off"
        placeholder="0012 345 678901"
        value={formatted}
        disabled={disabled}
        aria-invalid={isInvalid ? 'true' : 'false'}
        aria-describedby={isInvalid ? errorId : helperId}
        onChange={event => handleChange(event.target.value)}
        onBlur={() => setTouched(true)}
        className={cn(
          'min-h-[44px] w-full rounded-[6px] border px-3 py-2 font-mono text-base tracking-wider tabular-nums transition sm:min-h-[40px] sm:text-sm',
          'bg-[var(--sl-surface)] text-[var(--sl-text)] placeholder:text-[var(--sl-text-muted)]',
          'focus:outline-none focus:ring-2 focus:ring-[#0b5ea2]/30',
          isInvalid
            ? 'border-[#b42318] bg-[#fef2f2]/60 focus:border-[#b42318] focus:ring-[#b42318]/25 dark:bg-[rgba(180,35,24,0.12)]'
            : 'border-[var(--sl-border)] focus:border-[#0b5ea2]',
        )}
      />

      {isInvalid ? (
        <p id={errorId} role="alert" className="flex items-start gap-1.5 text-[13px] leading-[1.35] text-[#991b1b] dark:text-[#fca5a5]">
          <AlertCircle size={15} className="mt-0.5 shrink-0" aria-hidden="true" />
          <span>{inlineError}</span>
        </p>
      ) : status === 'checking' ? (
        <p id={helperId} role="status" className="flex items-center gap-1.5 text-[13px] text-[var(--sl-text-secondary)]">
          <Loader2 size={14} className="animate-spin shrink-0" aria-hidden="true" />
          <span>{checkMessage}</span>
        </p>
      ) : status === 'available' ? (
        <p id={helperId} role="status" data-tone="success" className="flex items-center gap-1.5 text-[13px] text-[#166534] dark:text-[#86efac]">
          <CheckCircle2 size={14} className="shrink-0" aria-hidden="true" />
          <span>{checkMessage}</span>
        </p>
      ) : (
        <p id={helperId} className="text-[13px] leading-[1.35] text-[var(--sl-text-secondary)]">
          {helperText}
        </p>
      )}
    </div>
  )
}
