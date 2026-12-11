import { useState } from 'react'
import { matchesMaintainedOption } from './academic-options'

const CUSTOM_OPTION_VALUE = '__custom_department__'

export function AcademicSelect({
  id,
  ariaLabel,
  value,
  options,
  placeholder,
  required = false,
  disabled = false,
  allowCustom = false,
  className = '',
  onChange,
}: {
  id?: string
  ariaLabel?: string
  value: string
  options: string[]
  placeholder: string
  required?: boolean
  disabled?: boolean
  allowCustom?: boolean
  className?: string
  onChange: (value: string) => void
}) {
  const [customMode, setCustomMode] = useState(false)
  const trimmed = value.trim()
  const matched = trimmed ? matchesMaintainedOption(trimmed, options) : null
  const isUnlistedHistorical = Boolean(!allowCustom && trimmed && !matched)
  const selectValue = matched ?? value

  if (allowCustom && (options.length === 0 || customMode || (trimmed && !matched))) {
    return (
      <div className="space-y-1">
        <input
          id={id}
          type="text"
          aria-label={ariaLabel}
          required={required}
          aria-required={required}
          disabled={disabled}
          maxLength={100}
          placeholder={placeholder}
          value={value}
          onChange={event => onChange(event.target.value)}
          className={className}
        />
        {options.length > 0 ? (
          <button
            type="button"
            disabled={disabled}
            onClick={() => {
              setCustomMode(false)
              if (trimmed && !matched) onChange('')
            }}
            className="text-xs font-semibold text-[#0b5ea2] underline dark:text-sky-300"
          >
            Choose from existing list
          </button>
        ) : null}
      </div>
    )
  }

  return (
    <div className="space-y-1">
      <select
        id={id}
        aria-label={ariaLabel}
        required={required}
        aria-required={required}
        aria-invalid={isUnlistedHistorical ? true : undefined}
        disabled={disabled}
        value={selectValue}
        onChange={event => {
          if (allowCustom && event.target.value === CUSTOM_OPTION_VALUE) {
            setCustomMode(true)
            onChange('')
            return
          }
          onChange(event.target.value)
        }}
        className={className}
      >
        <option value="">{placeholder}</option>
        {isUnlistedHistorical ? (
          <option value={value}>{value} (Historical / unlisted — review)</option>
        ) : null}
        {options.map(option => (
          <option key={option} value={option}>
            {option}
          </option>
        ))}
        {allowCustom ? <option value={CUSTOM_OPTION_VALUE}>Other / enter new…</option> : null}
      </select>
      {isUnlistedHistorical ? (
        <p role="status" className="text-xs font-medium text-[#92400e] dark:text-[#fcd34d]">
          Existing value &ldquo;{value}&rdquo; is not in the maintained list. Select a current option to update it.
        </p>
      ) : null}
    </div>
  )
}
