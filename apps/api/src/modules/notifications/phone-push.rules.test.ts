import assert from 'node:assert/strict'
import test from 'node:test'
import { groupForSend, isQuietHour, manilaHour, PHONE_PUSH_BUDGET_MS, PHONE_PUSH_CODES, PHONE_PUSH_CONCURRENCY, PHONE_PUSH_DEVICE_CAP } from './phone-push.rules.ts'

const utc = (hour: number, minute = 0) => new Date(Date.UTC(2026, 10, 29, hour, minute))

test('manilaHour is UTC plus eight and wraps at midnight', () => {
  assert.equal(manilaHour(utc(0)), 8)
  assert.equal(manilaHour(utc(15, 59)), 23)
  assert.equal(manilaHour(utc(16)), 0)
  assert.equal(manilaHour(utc(23)), 7)
})

test('isQuietHour: 20:59 Manila is awake, 21:00 is quiet (D-04)', () => {
  assert.equal(isQuietHour(utc(12, 59)), false)
  assert.equal(isQuietHour(utc(13, 0)), true)
})

test('isQuietHour: 06:59 Manila is quiet, 07:00 is awake (D-04)', () => {
  assert.equal(isQuietHour(utc(22, 59)), true)
  assert.equal(isQuietHour(utc(23, 0)), false)
})

test('isQuietHour: midnight Manila is quiet and midday is awake', () => {
  assert.equal(isQuietHour(utc(16, 0)), true)
  assert.equal(isQuietHour(utc(4, 0)), false)
})

test('groupForSend: one row is one push with its own code', () => {
  assert.deepEqual(groupForSend(['fine']), [{ type: 'fine', count: 1 }])
})

test('groupForSend: several rows of one code are one push with the count (D-05)', () => {
  assert.deepEqual(groupForSend(['due_soon', 'due_soon', 'due_soon']), [{ type: 'due_soon', count: 3 }])
})

test('groupForSend: announcements are their own push (D-29)', () => {
  assert.deepEqual(groupForSend(['announcement', 'announcement']), [{ type: 'announcement', count: 2 }])
})

test('groupForSend: reminders of different codes become "updates" (D-05)', () => {
  assert.deepEqual(groupForSend(['fine', 'due_soon']), [{ type: 'updates', count: 2 }])
})

test('groupForSend: a reminder and an announcement are two pushes, never merged (D-29)', () => {
  assert.deepEqual(groupForSend(['fine', 'announcement']), [{ type: 'fine', count: 1 }, { type: 'announcement', count: 1 }])
})

test('groupForSend: at most two groups, and "updates" never counts an announcement', () => {
  const groups = groupForSend(['fine', 'due_soon', 'announcement', 'announcement'])
  assert.deepEqual(groups, [{ type: 'updates', count: 2 }, { type: 'announcement', count: 2 }])
  for (const mix of [['overdue', 'announcement', 'print_ready'], ['announcement'], ['clearance', 'clearance', 'announcement']]) {
    const out = groupForSend(mix)
    assert.ok(out.length <= 2)
    const reminders = mix.filter(code => code !== 'announcement').length
    assert.equal(out.reduce((n, g) => n + (g.type === 'announcement' ? 0 : g.count), 0), reminders, 'no announcement is counted in a reminders push')
  }
})

test('groupForSend: nothing in, nothing out', () => {
  assert.deepEqual(groupForSend([]), [])
})

test('the run caps are positive whole numbers the job can tune, and every group type is a known code', () => {
  for (const cap of [PHONE_PUSH_DEVICE_CAP, PHONE_PUSH_CONCURRENCY, PHONE_PUSH_BUDGET_MS]) assert.ok(Number.isInteger(cap) && cap > 0)
  assert.ok(PHONE_PUSH_BUDGET_MS < 60_000, 'inside the 60 second function limit')
  for (const group of groupForSend(['fine', 'due_soon', 'announcement'])) assert.ok((PHONE_PUSH_CODES as readonly string[]).includes(group.type))
})
