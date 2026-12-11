export type RegistrationStatus = 'not_registered' | 'registered_not_activated' | 'activated'

export const REGISTRATION_STATUS_LABELS: Record<RegistrationStatus, string> = {
  not_registered: 'Not registered',
  registered_not_activated: 'Registered (not activated)',
  activated: 'Activated',
}

export const REGISTRATION_STATUS_OPTIONS: Array<{ value: '' | RegistrationStatus; label: string }> = [
  { value: '', label: 'All registration states' },
  { value: 'not_registered', label: 'Not registered' },
  { value: 'registered_not_activated', label: 'Registered (not activated)' },
  { value: 'activated', label: 'Activated' },
]

export function normalizeRegistrationStatus(value: unknown): RegistrationStatus | null {
  if (typeof value !== 'string') return null
  const key = value.trim().toLowerCase().replace(/[\s-]+/g, '_')
  if (key === 'not_registered' || key === 'unregistered') return 'not_registered'
  if (key === 'registered_not_activated' || key === 'pending_activation' || key === 'unactivated') {
    return 'registered_not_activated'
  }
  if (key === 'activated' || key === 'active') return 'activated'
  return null
}

export function resolveRegistrationStatus(row: {
  registration_status?: string | null
  account_status?: string | null
  account_id?: number | null
  id?: number | null
  closed_status?: string | null
}): RegistrationStatus {
  const explicit = normalizeRegistrationStatus(row.registration_status)
  if (explicit) return explicit
  if (row.account_status === 'Not registered') return 'not_registered'
  if (row.account_id === null || row.id === null) return 'not_registered'
  return 'activated'
}

/**
 * Canonical combined Admin role is Librarian; legacy Admin remains authorized.
 * Staff, Student, and Faculty are strictly excluded from admin registration alerts.
 */
export function isLibraryAdminRole(role?: string | null): boolean {
  return role === 'Librarian' || role === 'Admin'
}

export function registrationStatusLabel(status: RegistrationStatus): string {
  return REGISTRATION_STATUS_LABELS[status]
}
