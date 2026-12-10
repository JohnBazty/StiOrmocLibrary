export type IdLabelText = 'Student ID' | 'Employee ID' | 'Student or Employee ID'

const EMPLOYEE_ROLES = new Set(['faculty', 'staff', 'librarian', 'admin'])

export function idLabel(role?: string | null): IdLabelText {
  const normalized = role?.trim().toLowerCase() ?? ''
  if (normalized === 'student') return 'Student ID'
  if (EMPLOYEE_ROLES.has(normalized)) return 'Employee ID'
  return 'Student or Employee ID'
}
