import { useId } from 'react'
import { RequiredMark } from '../../components/ui'
import {
  extractFacultyIdSuffix,
  FACULTY_ID_HINT,
  FACULTY_ID_PREFIX,
  formatFacultyId,
  isValidFacultyId,
} from '../../lib/campus-validation'

type FacultyIdInputProps = {
  id?: string
  label?: string
  ariaLabel?: string
  value: string
  onChange: (formattedFacultyId: string) => void
  required?: boolean
  disabled?: boolean
  placeholder?: string
  className?: string
  showHint?: boolean
}

export function FacultyIdInput({
  id: providedId,
  label,
  ariaLabel,
  value,
  onChange,
  required = true,
  disabled = false,
  placeholder = '12345',
  className = '',
  showHint = true,
}: FacultyIdInputProps) {
  const generatedId = useId()
  const inputId = providedId ?? generatedId
  const hintId = `${inputId}-hint`
  const errorId = `${inputId}-error`

  const suffix = extractFacultyIdSuffix(value)
  const formatted = formatFacultyId(value)
  const hasChars = suffix.length > 0
  const invalid = hasChars && !isValidFacultyId(formatted)

  function handleChange(raw: string) {
    const cleaned = extractFacultyIdSuffix(raw)
    onChange(cleaned ? `${FACULTY_ID_PREFIX}${cleaned}` : '')
  }

  return (
    <div className="space-y-1">
      {label ? (
        <label htmlFor={inputId} className="block text-sm font-semibold">
          {label}
          {required ? <RequiredMark /> : null}
        </label>
      ) : null}
      <div
        className={`flex min-h-11 w-full overflow-hidden rounded-xl border bg-white text-slate-950 focus-within:border-[#0b5ea2] focus-within:ring-2 focus-within:ring-[#0b5ea2]/15 dark:bg-slate-900 dark:text-white ${
          invalid ? 'border-[#b42318]' : 'border-[#0b5ea2]/25 dark:border-slate-600'
        } ${className}`}
      >
        <span
          aria-hidden="true"
          className="inline-flex shrink-0 select-none items-center border-r border-[#0b5ea2]/20 bg-[#f0f7ff] px-3 font-mono text-sm font-bold text-[#0b5ea2] dark:border-slate-600 dark:bg-slate-800 dark:text-sky-300"
        >
          {FACULTY_ID_PREFIX}
        </span>
        <input
          id={inputId}
          type="text"
          inputMode="text"
          autoComplete="off"
          required={required}
          disabled={disabled}
          maxLength={47}
          aria-label={label ? undefined : ariaLabel ?? 'Faculty ID'}
          aria-required={required}
          aria-invalid={invalid ? true : undefined}
          aria-describedby={invalid ? errorId : showHint ? hintId : undefined}
          placeholder={placeholder}
          value={suffix}
          onChange={event => handleChange(event.target.value)}
          onPaste={event => {
            const pasted = event.clipboardData?.getData('text')
            if (pasted !== undefined) {
              event.preventDefault()
              handleChange(pasted)
            }
          }}
          className="min-w-0 flex-1 bg-transparent px-3 py-2 font-mono text-sm uppercase outline-none placeholder:normal-case placeholder:text-slate-400"
        />
      </div>
      {showHint ? (
        <p id={hintId} className="text-xs text-[var(--sl-text-secondary)]">
          {formatted ? (
            <>
              Formatted ID: <strong className="font-mono text-[var(--sl-text-header)]">{formatted}</strong>
            </>
          ) : (
            FACULTY_ID_HINT
          )}
        </p>
      ) : null}
      {invalid ? (
        <p id={errorId} role="alert" className="text-xs font-semibold text-[#b42318] dark:text-red-300">
          Enter valid letters or digits after {FACULTY_ID_PREFIX} (e.g., 12345 or 00123).
        </p>
      ) : null}
    </div>
  )
}
