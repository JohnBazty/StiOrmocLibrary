const ORMOC_SCHOOL_EMAIL_PATTERN = /^[a-z0-9](?:[a-z0-9._-]{0,62}[a-z0-9])?@ormoc\.sti\.edu(?:\.ph)?$/i
const NUMERIC_STUDENT_ID_PATTERN = /^\d{6,15}$/

export const ORMOC_EMAIL_HINT = 'Use your Ormoc school email (ending in @ormoc.sti.edu.ph or @ormoc.sti.edu).'
export const STUDENT_ID_NUMERIC_HINT = 'Student ID uses numbers only (6 to 15 digits).'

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
