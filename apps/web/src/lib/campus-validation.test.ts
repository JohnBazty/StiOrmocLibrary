import { describe, expect, it } from 'vitest'
import { isNumericStudentId, isOrmocSchoolEmail, stripNonDigits } from './campus-validation'

describe('isOrmocSchoolEmail', () => {
  it('accepts @ormoc.sti.edu.ph and @ormoc.sti.edu regardless of case or whitespace', () => {
    expect(isOrmocSchoolEmail('student.123456@ormoc.sti.edu.ph')).toBe(true)
    expect(isOrmocSchoolEmail('  FACULTY.NAME@ORMOC.STI.EDU  ')).toBe(true)
    expect(isOrmocSchoolEmail('dean@ormoc.sti.edu')).toBe(true)
  })

  it('rejects look-alike and non-Ormoc domains', () => {
    expect(isOrmocSchoolEmail('user@ormoc.sti.edu.ph.evil.com')).toBe(false)
    expect(isOrmocSchoolEmail('user@xormoc.sti.edu')).toBe(false)
    expect(isOrmocSchoolEmail('user@ormoc.sti.edu.net')).toBe(false)
    expect(isOrmocSchoolEmail('student@gmail.com')).toBe(false)
    expect(isOrmocSchoolEmail('')).toBe(false)
  })
})

describe('Student ID numeric helpers', () => {
  it('accepts 6 to 15 digits and preserves leading zeros', () => {
    expect(isNumericStudentId('02000123456')).toBe(true)
    expect(isNumericStudentId('123456')).toBe(true)
    expect(isNumericStudentId('123456789012345')).toBe(true)
  })

  it('rejects letters, hyphens, and out-of-range lengths', () => {
    expect(isNumericStudentId('STI-123456')).toBe(false)
    expect(isNumericStudentId('02000-12345')).toBe(false)
    expect(isNumericStudentId('12345')).toBe(false)
    expect(isNumericStudentId('1234567890123456')).toBe(false)
  })

  it('strips non-digit characters while keeping leading zeros', () => {
    expect(stripNonDigits('02000-123a456')).toBe('02000123456')
  })
})
