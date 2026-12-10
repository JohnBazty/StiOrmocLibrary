import { describe, expect, it } from 'vitest'
import {
  intervalsOverlap,
  isValidCalendarDate,
  validateDateRange,
  validateDateTimeRange,
  validateTimeRange,
} from './date-time-validation'

describe('date-time-validation', () => {
  it('validates real calendar dates and rejects impossible dates', () => {
    expect(isValidCalendarDate('2026-03-09')).toBe(true)
    expect(isValidCalendarDate('2026-02-29')).toBe(false)
    expect(isValidCalendarDate('2024-02-29')).toBe(true)
    expect(isValidCalendarDate('2026-13-01')).toBe(false)
  })

  it('rejects equal or reversed open/close times and half-filled optional windows', () => {
    expect(validateTimeRange('08:00', '17:00', { label: 'Library hours' })).toBeNull()
    expect(validateTimeRange('17:00', '08:00', { label: 'Library hours' })).toMatch(/closing time must be after opening time/i)
    expect(validateTimeRange('08:00', '08:00', { label: 'Library hours' })).toMatch(/closing time must be after opening time/i)
    expect(validateTimeRange('08:00', '', { label: 'Borrowing', allowBothBlank: true })).toMatch(/both/i)
    expect(validateTimeRange('', '', { label: 'Borrowing', allowBothBlank: true })).toBeNull()
  })

  it('rejects reversed date ranges and future/past violations', () => {
    expect(validateDateRange('2026-03-01', '2026-03-09')).toBeNull()
    expect(validateDateRange('2026-03-09', '2026-03-09')).toBeNull()
    expect(validateDateRange('2026-03-10', '2026-03-09')).toMatch(/on or after/i)
    expect(validateDateRange('2026-03-01', '', { minDate: '2026-03-05' })).toMatch(/cannot be earlier/i)
    expect(validateDateRange('2026-03-12', '', { maxDate: '2026-03-10' })).toMatch(/future/i)
  })

  it('rejects reversed datetime-local ranges and detects overlapping intervals', () => {
    expect(validateDateTimeRange('2026-03-09T08:00', '2026-03-09T17:00')).toBeNull()
    expect(validateDateTimeRange('2026-03-09T17:00', '2026-03-09T08:00')).toMatch(/must be after/i)
    const a1 = Date.parse('2026-03-09T08:00:00+08:00')
    const a2 = Date.parse('2026-03-09T12:00:00+08:00')
    const b1 = Date.parse('2026-03-09T11:00:00+08:00')
    const b2 = Date.parse('2026-03-09T15:00:00+08:00')
    const c1 = Date.parse('2026-03-09T12:00:00+08:00')
    const c2 = Date.parse('2026-03-09T17:00:00+08:00')
    expect(intervalsOverlap(a1, a2, b1, b2)).toBe(true)
    expect(intervalsOverlap(a1, a2, c1, c2)).toBe(false)
  })
})
