const ORMOC_SCHOOL_EMAIL_PATTERN = /^[a-z0-9](?:[a-z0-9._-]{0,62}[a-z0-9])?@ormoc\.sti\.edu(?:\.ph)?$/i
const NUMERIC_STUDENT_ID_PATTERN = /^\d{6,15}$/
const FACULTY_ID_PATTERN = /^OMC[A-Z0-9._-]{1,47}$/

export const ORMOC_EMAIL_HINT = 'Use an Ormoc school email ending in @ormoc.sti.edu.ph or @ormoc.sti.edu.'
export const STUDENT_ID_NUMERIC_HINT = 'Student ID uses numbers only (6 to 15 digits).'
export const FACULTY_ID_PREFIX = 'OMC'
export const FACULTY_ID_HINT = 'Enter only the Faculty ID number/code (e.g., 12345 or 00123). The OMC prefix is added automatically.'

export function isOrmocSchoolEmail(value: string): boolean {
  const normalized = value.trim().toLowerCase()
  return normalized.length <= 191 && ORMOC_SCHOOL_EMAIL_PATTERN.test(normalized)
}

export function stripNonDigits(value: string): string {
  return value.replace(/\D+/g, '')
}

export function isNumericStudentId(value: string): boolean {
  return NUMERIC_STUDENT_ID_PATTERN.test(value.trim())
}

/** Extracts the variable suffix of a Faculty ID while stripping repeated OMC prefixes and keeping leading zeroes. */
export function extractFacultyIdSuffix(value: string): string {
  let normalized = value.trim().toUpperCase().replace(/\s+/g, '')
  while (normalized.startsWith(FACULTY_ID_PREFIX)) {
    normalized = normalized.slice(FACULTY_ID_PREFIX.length)
  }
  return normalized
}

/** Formats a Faculty ID with a single canonical OMC prefix (no separator), preserving leading zeroes. */
export function formatFacultyId(value: string): string {
  const suffix = extractFacultyIdSuffix(value)
  return suffix ? `${FACULTY_ID_PREFIX}${suffix}` : ''
}

/** Collapses duplicate leading OMC prefixes on unified User ID inputs without modifying Student IDs. */
export function collapseDuplicateFacultyPrefix(value: string): string {
  const normalized = value.trim().toUpperCase()
  if (/^(?:OMC){2,}/i.test(normalized)) {
    return `${FACULTY_ID_PREFIX}${extractFacultyIdSuffix(normalized)}`
  }
  return value.trim().toUpperCase()
}

export function isValidFacultyId(value: string): boolean {
  const formatted = formatFacultyId(value)
  return formatted.length > FACULTY_ID_PREFIX.length && FACULTY_ID_PATTERN.test(formatted)
}
