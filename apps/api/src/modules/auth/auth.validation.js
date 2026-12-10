const ORMOC_SCHOOL_EMAIL_PATTERN = /^[a-z0-9](?:[a-z0-9._-]{0,62}[a-z0-9])?@ormoc\.sti\.edu(?:\.ph)?$/i
const INSTITUTIONAL_EMAIL_PATTERN = /^[a-z0-9](?:[a-z0-9._-]{0,62}[a-z0-9])?@(?:ormoc\.sti\.edu(?:\.ph)?|sti\.edu)$/i
const NUMERIC_STUDENT_ID_PATTERN = /^\d{6,15}$/

export function normalizeEmail(value) {
  return typeof value === 'string' ? value.trim().toLowerCase() : ''
}

export function isOrmocSchoolEmail(value) {
  const email = normalizeEmail(value)
  return email.length <= 191 && ORMOC_SCHOOL_EMAIL_PATTERN.test(email)
}

export function isInstitutionalEmail(value) {
  const email = normalizeEmail(value)
  return email.length <= 191 && INSTITUTIONAL_EMAIL_PATTERN.test(email)
}

export function isNumericStudentId(value) {
  if (typeof value !== 'string') return false
  return NUMERIC_STUDENT_ID_PATTERN.test(value.trim())
}

export function validateLoginInput(body) {
  const email = normalizeEmail(body?.email)
  const password = typeof body?.password === 'string' ? body.password : ''
  const errors = {}

  if (!email) errors.email = 'School email address is required.'
  else if (!isInstitutionalEmail(email)) errors.email = 'Use your Ormoc school email (ending in @ormoc.sti.edu.ph or @ormoc.sti.edu).'

  if (!password) errors.password = 'Password is required.'
  else if (password.length > 72) errors.password = 'Password must not exceed 72 characters.'

  return { email, password, errors, isValid: Object.keys(errors).length === 0 }
}
