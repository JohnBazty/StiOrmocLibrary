import { describe, expect, it } from 'vitest'
import { formatMmDdYy, formatMmDdYyTime } from './date-format'

describe('date-format (mm/dd/yy in Asia/Manila)', () => {
  it('formats dates consistently as mm/dd/yy', () => {
    expect(formatMmDdYy('2026-12-09T10:30:00+08:00')).toBe('12/09/26')
    expect(formatMmDdYy('2026-01-05T00:15:00+08:00')).toBe('01/05/26')
    expect(formatMmDdYy(null)).toBe('—')
  })

  it('formats timestamps as mm/dd/yy with 12-hour time', () => {
    expect(formatMmDdYyTime('2026-12-09T23:59:00+08:00')).toBe('12/09/26, 11:59 PM')
  })
})
