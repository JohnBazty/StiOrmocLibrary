import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { OverdueFineBreakdownCard } from './OverdueFineBreakdownCard'
import { normalizeFineBreakdown } from './fine-breakdown-types'

afterEach(() => cleanup())

const defensePdfBreakdown = {
  currency: 'PHP',
  timezone: 'Asia/Manila',
  mode: 'estimated' as const,
  isOverdue: true,
  dueAt: '2026-12-16T08:59:00+08:00',
  evaluatedAt: '2026-12-17T09:50:00+08:00',
  hourlyRate: 2,
  dailyRate: 10,
  maximumFine: 500,
  totalBillableHours: 13,
  hourlySubtotal: 26,
  billableDays: 1,
  dailySubtotal: 10,
  combinedBeforeCap: 36,
  capAdjustment: 0,
  capApplied: false,
  finalAmount: 36,
  hourlyByDate: [
    {
      date: '2026-12-16',
      operatingHours: '08:00–19:00',
      billableMinutes: 601,
      billableHours: 11,
      rate: 2,
      subtotal: 22,
      dailyCharge: 0,
    },
    {
      date: '2026-12-17',
      operatingHours: '08:00–19:00',
      billableMinutes: 110,
      billableHours: 2,
      rate: 2,
      subtotal: 4,
      dailyCharge: 10,
    },
  ],
  notes: null,
}

describe('OverdueFineBreakdownCard (Revision 12)', () => {
  it('renders the exact cumulative PHP 36 defense example from backend breakdown data', () => {
    const normalized = normalizeFineBreakdown(defensePdfBreakdown)
    render(<OverdueFineBreakdownCard breakdown={normalized} mode="estimated" />)

    expect(screen.getByText('Estimated preview')).toBeTruthy()
    expect(screen.getByText('Overdue')).toBeTruthy()
    expect(screen.getByText('Dec 16, 2026')).toBeTruthy()
    expect(screen.getByText('Dec 17, 2026')).toBeTruthy()
    expect(screen.getByText('11 hrs')).toBeTruthy()
    expect(screen.getByText('2 hrs')).toBeTruthy()
    expect(screen.getByText('₱22.00')).toBeTruthy()
    expect(screen.getByText('₱4.00')).toBeTruthy()
    expect(screen.getByText('₱26.00')).toBeTruthy()
    expect(screen.getByText('₱10.00')).toBeTruthy()
    expect(screen.getAllByText('₱36.00').length).toBeGreaterThanOrEqual(2)
    expect(screen.getByText('Final estimated fine')).toBeTruthy()
  })

  it('displays maximum fine cap adjustments and finalized labels accurately', () => {
    const capped = normalizeFineBreakdown({
      mode: 'finalized',
      is_overdue: true,
      due_at: '2026-12-16T08:59:00+08:00',
      evaluated_at: '2026-12-17T09:50:00+08:00',
      hourly_rate: 2,
      daily_rate: 10,
      maximum_fine: 30,
      total_billable_hours: 13,
      hourly_subtotal: 26,
      billable_days: 1,
      daily_subtotal: 10,
      combined_before_cap: 36,
      cap_adjustment: 6,
      cap_applied: true,
      final_amount: 30,
      hourly_by_date: defensePdfBreakdown.hourlyByDate,
    })

    render(<OverdueFineBreakdownCard breakdown={capped} mode="finalized" />)

    expect(screen.getByText('Finalized')).toBeTruthy()
    expect(screen.getByText('₱36.00')).toBeTruthy()
    expect(screen.getByText('−₱6.00')).toBeTruthy()
    expect(screen.getByText('₱30.00')).toBeTruthy()
    expect(screen.getByText('Final recorded fine')).toBeTruthy()
  })

  it('renders on-time zero balance without client-side calculation and handles missing backend breakdown honestly', () => {
    const { rerender } = render(
      <OverdueFineBreakdownCard
        breakdown={normalizeFineBreakdown({
          mode: 'estimated',
          isOverdue: false,
          dueAt: '2026-12-16T17:00:00+08:00',
          evaluatedAt: '2026-12-16T16:30:00+08:00',
          finalAmount: 0,
        })}
        mode="estimated"
      />,
    )

    expect(screen.getByText('On time')).toBeTruthy()
    expect(screen.getByText('₱0.00')).toBeTruthy()

    rerender(<OverdueFineBreakdownCard breakdown={null} mode="estimated" />)
    expect(screen.getByText(/backend calculation service responds/i)).toBeTruthy()
  })
})
