import assert from 'node:assert/strict'
import test from 'node:test'
import { validateAccountRegistration, validateRoleLogin } from './account-auth.validation.ts'

test('registration validator trims identity fields and accepts the mobile form contract', () => {
  const result = validateAccountRegistration({
    school_id: ' 02000123456 ', first_name: '  Juan  ', last_name: '  Dela   Cruz ',
    school_email: ' Juan.1234@ormoc.sti.edu ', program_strand: ' Bachelor of Science in Information Technology ', year_grade_level: ' 2nd Year ',
    password: 'LibraryPass9', confirm_password: 'LibraryPass9',
  })
  assert.equal(result.isValid, true)
  assert.equal(result.schoolId, '02000123456')
  assert.equal(result.firstName, 'Juan')
  assert.equal(result.lastName, 'Dela Cruz')
  assert.equal(result.role, 'Student')
  assert.equal(result.schoolEmail, 'juan.1234@ormoc.sti.edu')
  const nonNumeric = validateAccountRegistration({
    school_id: 'STI-2026-1234', first_name: 'Juan', last_name: 'Dela Cruz',
    school_email: 'juan.1234@ormoc.sti.edu.ph', program_strand: 'Bachelor of Science in Information Technology', year_grade_level: '2nd Year',
    password: 'LibraryPass9', confirm_password: 'LibraryPass9',
  })
  assert.equal(nonNumeric.isValid, false)
  assert.match(nonNumeric.errors.school_id ?? '', /numbers only/i)
})

test('nonstudent registration accepts optional academic fields but requires school email', () => {
  const result = validateAccountRegistration({
    role: 'Staff', school_id: 'STAFF-104', school_email: 'staff.104@ormoc.sti.edu.ph',
    first_name: 'Library', last_name: 'Assistant', password: 'LibraryPass9', confirm_password: 'LibraryPass9',
  })
  assert.equal(result.isValid, true)
  assert.equal(result.role, 'Staff')
  assert.equal(validateAccountRegistration({ ...result, role: 'Admin' }).isValid, false)
})

test('registration validator returns field errors for missing data and mismatched confirmation', () => {
  const result = validateAccountRegistration({
    school_id: ' ', first_name: '', last_name: '',
    program_strand: '', year_grade_level: '', password: 'Password9', confirm_password: 'Different9',
  })
  assert.equal(result.isValid, false)
  assert.equal(result.errors.school_id, 'Student ID is required.')
  assert.equal(result.errors.first_name, 'First name is required.')
  assert.equal(result.errors.last_name, 'Last name is required.')
  assert.equal(result.errors.confirm_password, 'Password confirmation does not match.')
})

test('login validator requires a supported portal, school ID, and password', () => {
  const invalid = validateRoleLogin({ portal: 'Visitor', school_id: '', password: '' })
  assert.equal(invalid.isValid, false)
  assert.ok(invalid.errors.portal)
  assert.equal(invalid.errors.school_id, 'ID is required.')
  assert.ok(invalid.errors.password)
})

test('login infers the role rather than requiring a role selection', () => {
  const result = validateRoleLogin({school_id:'STUDENT-123',password:'Password123'})
  assert.equal(result.isValid,true)
  assert.equal(result.portal,'user')
})

test('login accepts current portals and the previous personnel alias without a role selector', () => {
  for (const portal of ['user', 'staff', 'personnel']) {
    const result = validateRoleLogin({ portal, school_id: 'STI-2026-1234', password: 'LibraryPass9' })
    assert.equal(result.isValid, true)
    assert.equal(result.portal, portal === 'personnel' ? 'staff' : portal)
    assert.equal(result.role, '')
  }
  for (const portal of [null, 42, 'admin', '']) {
    assert.equal(validateRoleLogin({ portal, school_id: 'STI-2026-1234', password: 'LibraryPass9' }).isValid, false)
  }
})
