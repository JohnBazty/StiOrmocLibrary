import assert from 'node:assert/strict'
import test from 'node:test'
import type { PoolConnection } from '../../config/db.js'
import { calculateOperatingFine, loadFineContext, selectFinePolicy } from './fine-calculator.ts'

const policy={hourlyRate:2,dailyRate:10,maximumPenalty:30}
test('defense example charges ₱36 across two open Manila dates', () => {
  const calendar = {
    openDays: new Set([3, 4]),
    closedDates: new Set<string>(),
    opensAt: new Map([[3, '08:00'], [4, '08:00']]),
    closesAt: new Map([[3, '19:00'], [4, '19:00']]),
  }
  const result = calculateOperatingFine(
    new Date('2026-12-16T08:59:00+08:00'),
    new Date('2026-12-17T09:50:00+08:00'),
    { ...policy, maximumPenalty: 100 },
    calendar,
  )
  assert.equal(result.amount, 36)
  assert.equal(result.hourlySubtotal, 26)
  assert.equal(result.dailySubtotal, 10)
  assert.deepEqual(result.hourlyByDate.map(day => [day.date, day.billableMinutes, day.billableHours, day.subtotal, day.dailyCharge]), [
    ['2026-12-16', 601, 11, 22, 0],
    ['2026-12-17', 110, 2, 4, 10],
  ])
})
test('same-day overdue fines round up started hours',()=>{
  const result = calculateOperatingFine(new Date('2026-09-02T08:59:00+08:00'), new Date('2026-09-02T10:01:00+08:00'), policy)
  assert.equal(result.amount, 4)
  assert.equal(result.totalBillableHours, 2)
  assert.equal(result.dailySubtotal, 0)
  assert.equal(result.basis, 'Hourly')
})
test('daily fines exclude closed dates and apply the configured cap',()=>{
  const result=calculateOperatingFine(new Date('2026-09-01T08:59:00+08:00'),new Date('2026-09-07T10:00:00+08:00'),policy,{openDays:new Set([1,2,3,4,5,6]),closedDates:new Set(['2026-09-03'])})
  assert.equal(result.hourlySubtotal, 76)
  assert.equal(result.dailySubtotal, 40)
  assert.equal(result.rawAmount, 116)
  assert.equal(result.amount, 30)
  assert.equal(result.capAdjustment, 86)
  assert.equal(result.capApplied, true)
  assert.deepEqual(result.hourlyByDate.map(day => day.date), ['2026-09-01', '2026-09-02', '2026-09-04', '2026-09-05', '2026-09-07'])
})

test('a fine uses the rule in force on the loan due date',()=>{
  const versions=[
    {effectiveFrom:new Date('2026-12-01T00:00:00+08:00'),policy:{hourlyRate:5,dailyRate:20,maximumPenalty:500}},
    {effectiveFrom:new Date('2026-01-01T00:00:00+08:00'),policy:{hourlyRate:2,dailyRate:10,maximumPenalty:500}},
  ]
  assert.equal(selectFinePolicy(versions,new Date('2026-11-30T08:59:00+08:00')).dailyRate,10)
  assert.equal(selectFinePolicy(versions,new Date('2026-12-01T08:59:00+08:00')).dailyRate,20)
  assert.equal(selectFinePolicy(versions,new Date('2025-06-01T08:59:00+08:00')).dailyRate,10,'loans older than every rule use the oldest rule')
  assert.deepEqual(selectFinePolicy([],new Date()),{hourlyRate:2,dailyRate:10,maximumPenalty:500})
})

// Revision 12 supersedes the earlier daily-rate limit and uses the same opening calendar for both charges.
const fair={hourlyRate:2,dailyRate:10,maximumPenalty:500}
const week={openDays:new Set([1,2,3,4,5,6]),closedDates:new Set<string>()}
const fine=(due:string,at:string,calendar:Parameters<typeof calculateOperatingFine>[3]=week,rule=fair)=>calculateOperatingFine(new Date(due),new Date(at),rule,calendar).amount
test('due-date hours stop at closing and can exceed the daily rate',()=>{
  assert.equal(fine('2026-09-02T08:59:00+08:00','2026-09-02T10:01:00+08:00'),4)
  assert.equal(fine('2026-09-02T08:59:00+08:00','2026-09-02T17:00:00+08:00'),18,'return exactly at closing')
  assert.equal(fine('2026-09-02T08:59:00+08:00','2026-09-02T23:59:00+08:00'),18,'the evening balance stops climbing')
})
test('a closed day after the due date keeps the due-date amount',()=>{
  assert.equal(fine('2026-09-05T08:59:00+08:00','2026-09-06T12:00:00+08:00'),18,'due Saturday, shown Sunday')
  assert.equal(fine('2026-09-05T08:59:00+08:00','2026-09-07T09:00:00+08:00'),30,'due Saturday, returned Monday')
})
test('later library days add hourly and daily charges',()=>{
  assert.equal(fine('2026-09-02T08:59:00+08:00','2026-09-04T09:00:00+08:00'),58)
})
test('the hourly charge pauses overnight and the next open date adds a daily charge',()=>{
  const result=calculateOperatingFine(new Date('2026-09-02T08:59:00+08:00'),new Date('2026-09-03T00:01:00+08:00'),fair,week)
  assert.equal(result.hourlySubtotal, 18)
  assert.equal(result.dailySubtotal, 10)
  assert.equal(result.amount, 28)
  assert.equal(result.hourlyByDate.at(-1)?.billableHours, 0)
})
test('a custom closing time limits the due-date hours',()=>{
  const calendar={...week,closesAt:new Map([[3,'10:00:00']])}
  assert.equal(fine('2026-09-02T08:59:00+08:00','2026-09-02T16:00:00+08:00',calendar),4,'Wednesday closes at 10:00')
  assert.equal(fine('2026-09-02T10:30:00+08:00','2026-09-02T16:00:00+08:00',calendar),0,'due after closing costs nothing that day')
})
test('a day without a closing time falls back to 17:00',()=>{
  const calendar={...week,closesAt:new Map([[4,'12:00:00']])}
  assert.equal(fine('2026-09-02T16:00:00+08:00','2026-09-02T20:00:00+08:00',calendar),2,'Wednesday has no closes_at')
})
test('the cap still applies last',()=>{
  assert.equal(fine('2026-09-02T08:59:00+08:00','2026-09-02T17:00:00+08:00',week,{hourlyRate:2,dailyRate:10,maximumPenalty:6}),6)
})
test('the due date never gets a daily charge, even if hourly charges exceed that rate',()=>{
  const result=calculateOperatingFine(new Date('2026-09-05T08:59:00+08:00'),new Date('2026-09-06T12:00:00+08:00'),fair,week)
  assert.equal(result.amount, 18)
  assert.equal(result.billableDays, 0)
  assert.equal(result.basis, 'Hourly')
  assert.equal(result.units*result.rate,result.amount)
})
test('due after closing costs nothing that day, then both rates',()=>{
  assert.equal(fine('2026-09-02T17:30:00+08:00','2026-09-03T09:00:00+08:00'),12)
})
test('a malformed closing time falls back to 17:00',()=>{
  assert.equal(fine('2026-09-02T08:59:00+08:00','2026-09-02T20:00:00+08:00',{...week,closesAt:new Map([[3,'25:99']])}),18)
})

test('only time after the deadline and during opening hours accrues hourly charges', () => {
  const due = '2026-09-02T07:30:00+08:00'
  const calendar = { ...week, opensAt: new Map([[3, '09:00']]) }
  assert.equal(fine(due, '2026-09-02T07:29:59+08:00', calendar), 0)
  assert.equal(fine(due, due, calendar), 0)
  assert.equal(fine(due, '2026-09-02T09:00:00+08:00', calendar), 0)
  assert.equal(fine(due, '2026-09-02T09:00:01+08:00', calendar), 2)
  assert.equal(fine(due, '2026-09-02T10:00:00+08:00', calendar), 2)
  assert.equal(fine(due, '2026-09-02T10:00:01+08:00', calendar), 4)
  assert.equal(fine(due, '2026-09-02T10:00:01+08:00', { ...calendar, closedDates: new Set(['2026-09-02']) }), 0)
})

test('a partial closure pauses billing and rounds the whole date once', () => {
  const calendar = { ...week, partialClosures: new Map([['2026-09-02', { startsAt: '11:30', endsAt: '12:30' }]]) }
  const result = calculateOperatingFine(new Date('2026-09-02T11:00:00+08:00'), new Date('2026-09-02T13:00:00+08:00'), fair, calendar)
  assert.deepEqual(result.hourlyByDate, [{
    date: '2026-09-02', operatingHours: '08:00–11:30, 12:30–17:00', billableMinutes: 60,
    billableHours: 1, rate: 2, subtotal: 2, dailyCharge: 0,
  }])
})

test('Manila dates remain correct across UTC midnight, holidays and year rollover', () => {
  const calendar = { ...week, closedDates: new Set(['2027-01-01']) }
  const result = calculateOperatingFine(new Date('2026-12-31T08:40:00Z'), new Date('2027-01-02T00:10:00Z'), fair, calendar)
  assert.equal(result.amount, 14)
  assert.deepEqual(result.hourlyByDate.map(day => day.date), ['2026-12-31', '2027-01-02'])
})

test('rates and the final cap use cents without intermediate currency rounding', () => {
  const due = new Date('2026-09-02T16:59:00+08:00')
  const evaluated = new Date('2026-09-03T10:00:00+08:00')
  const rule = { hourlyRate: 0.1, dailyRate: 0.2, maximumPenalty: 0.5 }
  const exactCap = calculateOperatingFine(due, evaluated, rule, week)
  assert.equal(exactCap.hourlySubtotal, 0.3)
  assert.equal(exactCap.dailySubtotal, 0.2)
  assert.equal(exactCap.amount, 0.5)
  assert.equal(exactCap.capApplied, false)
  const zeroCap = calculateOperatingFine(due, evaluated, { ...rule, maximumPenalty: 0 }, week)
  assert.equal(zeroCap.amount, 0)
  assert.equal(zeroCap.capAdjustment, 0.5)
  assert.equal(zeroCap.capApplied, true)
})

test('loads closure dates by Manila calendar boundaries and preserves the fine policy version', async () => {
  const due = new Date('2026-12-16T15:59:00Z')
  const evaluated = new Date('2026-12-16T16:05:00Z')
  const executor = {
    async execute(sql: string, params: string[]) {
      if (sql.includes('FROM fine_policy_versions')) {
        assert.match(sql, /effective_from AT TIME ZONE 'Asia\/Manila'/)
        return [[{ fine_policy_id: 5, effective_from: due, hourly_rate: '2.00', daily_rate: '10.00', maximum_penalty: '100.00' }]]
      }
      if (sql.includes('FROM library_operating_schedule')) return [[{ day_of_week: 4, is_open: true, opens_at: '08:00:00', closes_at: '19:00:00' }]]
      assert.match(sql, /to_char\(closed_date,'YYYY-MM-DD'\)/)
      assert.deepEqual(params, ['2026-12-16', '2026-12-17'])
      return [[{ closed_date: '2026-12-16', reason: '[11:30-12:30] Event' }, { closed_date: '2026-12-17', reason: 'Holiday' }]]
    },
  } as unknown as PoolConnection
  const context = await loadFineContext(executor, due, evaluated)
  assert.equal(context.policyFor(due).versionId, 5)
  assert.equal(context.calendar.opensAt.get(4), '08:00:00')
  assert.deepEqual(context.calendar.partialClosures.get('2026-12-16'), { startsAt: '11:30', endsAt: '12:30' })
  assert.deepEqual([...context.calendar.closedDates], ['2026-12-17'])
})
