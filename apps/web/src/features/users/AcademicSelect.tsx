import { matchesMaintainedOption } from './academic-options'

export function AcademicSelect({
  id,
  ariaLabel,
  value,
  options,
  placeholder,
  required = false,
  disabled = false,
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
  className?: string
  onChange: (value: string) => void
}) {
  const trimmed = value.trim()
  const matched = trimmed ? matchesMaintainedOption(trimmed, options) : null
  const isUnlistedHistorical = Boolean(trimmed && !matched)
  const selectValue = matched ?? value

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
        onChange={event => onChange(event.target.value)}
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
      </select>
      {isUnlistedHistorical ? (
        <p role="status" className="text-xs font-medium text-[#92400e] dark:text-[#fcd34d]">
          Existing value &ldquo;{value}&rdquo; is not in the maintained list. Select a current option to update it.
        </p>
      ) : null}
    </div>
  )
}
