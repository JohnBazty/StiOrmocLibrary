import assert from 'node:assert/strict'
import test from 'node:test'
import { promoteYearLevel } from './student-promotion.ts'

test('promoteYearLevel advances SHS and college year levels on a new academic year', () => {
  assert.deepEqual(promoteYearLevel('Grade 11', false), {
    previousYearLevel: 'Grade 11',
    nextYearLevel: 'Grade 12',
    promoted: true,
    graduating: false,
  })
  assert.deepEqual(promoteYearLevel('1st Year', false), {
    previousYearLevel: '1st Year',
    nextYearLevel: '2nd Year',
    promoted: true,
    graduating: false,
  })
  assert.deepEqual(promoteYearLevel('3rd Year', false), {
    previousYearLevel: '3rd Year',
    nextYearLevel: '4th Year',
    promoted: true,
    graduating: false,
  })
})

test('promoteYearLevel flags graduating Grade 12 and 4th Year students and keeps same-year unchanged', () => {
  const gradShs = promoteYearLevel('Grade 12', false)
  assert.equal(gradShs?.graduating, true)
  assert.equal(gradShs?.nextYearLevel, 'Graduating (Grade 12)')

  const gradCollege = promoteYearLevel('4th Year', false)
  assert.equal(gradCollege?.graduating, true)

  const sameYear = promoteYearLevel('2nd Year', true)
  assert.equal(sameYear?.promoted, false)
  assert.equal(sameYear?.nextYearLevel, '2nd Year')
})
