import { describe, expect, it } from 'vitest'
import { idLabel } from './id-label'

describe('idLabel', () => {
  it('returns Student ID for students', () => {
    expect(idLabel('Student')).toBe('Student ID')
    expect(idLabel('student')).toBe('Student ID')
  })

  it('returns Employee ID for faculty, staff, librarian, and admin', () => {
    expect(idLabel('Faculty')).toBe('Employee ID')
    expect(idLabel('Staff')).toBe('Employee ID')
    expect(idLabel('Librarian')).toBe('Employee ID')
    expect(idLabel('Admin')).toBe('Employee ID')
  })

  it('returns Student or Employee ID for mixed or unknown roles', () => {
    expect(idLabel(undefined)).toBe('Student or Employee ID')
    expect(idLabel(null)).toBe('Student or Employee ID')
    expect(idLabel('')).toBe('Student or Employee ID')
  })
})
