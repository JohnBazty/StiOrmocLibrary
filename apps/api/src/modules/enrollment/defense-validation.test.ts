import assert from 'node:assert/strict'
import test from 'node:test'
import { parseLateEnrollmentForm, parseEnrollmentFile, applyRosterRowOverrides } from './enrollment-parser.ts'
import { normalizeFacultyId } from '../auth/account-auth.validation.ts'

const student = { schoolId:'02000123456', firstName:'Synthetic', lastName:'Student', program:'Bachelor of Science in Information Technology', yearLevel:'1st Year', email:'fixture@ormoc.sti.edu.ph' }
test('all enrollment entry points require a valid Ormoc school email and maintained academic choices', async () => {
  for (const email of ['', 'invalid', 'fixture@other.sti.edu.ph', 'a b@ormoc.sti.edu.ph']) {
    assert.ok(parseLateEnrollmentForm({...student,email}).errors)
    const roster = await parseEnrollmentFile({originalname:'fixture.csv',buffer:Buffer.from(`Student ID,Name,Program,Year Level,School Email\n02000123456,Synthetic Student,BSIT,1st Year,${email}`)}, {listedEnrolled:true,academicYear:'2026-2027',termName:'1st Semester'})
    assert.ok(roster.errors)
    applyRosterRowOverrides(roster,{'sheet1:2':{email}})
    assert.ok(roster.errors)
  }
  assert.equal(parseLateEnrollmentForm({...student,email:' FIXTURE@ORMOC.STI.EDU.PH '}).errors,0)
  assert.ok(parseLateEnrollmentForm({...student,program:'Made up program'}).errors)
  assert.ok(parseLateEnrollmentForm({...student,yearLevel:'9th Year'}).errors)
  assert.ok(parseLateEnrollmentForm({...student,yearLevel:'Grade 11'}).errors)
  assert.equal(parseLateEnrollmentForm({...student,program:'STEM',yearLevel:'Grade 11'}).errors,0)
})

test('Sex is optional and old Sex columns are ignored without modifying other fields', async () => {
  for (const extra of ['',',Sex']) {
    const roster = await parseEnrollmentFile({originalname:'fixture.csv',buffer:Buffer.from(`Student ID,Name,Program,Year Level,School Email${extra}\n02000123456,Synthetic Student,BSIT,1st Year,fixture@ormoc.sti.edu.ph${extra?',Female':''}`)}, {listedEnrolled:true,academicYear:'2026-2027',termName:'1st Semester'})
    assert.equal(roster.errors,0)
    assert.equal('sex' in roster.rows[0].data,false)
  }
})

test('Faculty normalization adds one prefix, preserves zeroes and rejects malformed identifiers', () => {
  for (const [input,expected] of [['00123','OMC00123'],[' omc00123 ','OMC00123'],['OMC00123','OMC00123']]) {
    assert.equal(normalizeFacultyId(input),expected)
    assert.equal(normalizeFacultyId(normalizeFacultyId(input)),expected)
  }
  for (const input of ['OMCOMC123','OMC-123','1 23','12/3','','OMC']) assert.equal(normalizeFacultyId(input),'')
  assert.equal(parseLateEnrollmentForm({schoolId:'00123',firstName:'Synthetic',lastName:'Faculty',program:'GE',email:'faculty@ormoc.sti.edu.ph'},'Faculty').rows[0].data.schoolId,'OMC00123')
})

test('Faculty department validation preserves legitimate legacy names and rejects unsafe values',()=>{
  const faculty={schoolId:'00123',firstName:'Synthetic',lastName:'Faculty',email:'faculty@ormoc.sti.edu.ph'}
  assert.equal(parseLateEnrollmentForm({...faculty,program:'Legacy GE Department'},'Faculty').errors,0)
  assert.ok(parseLateEnrollmentForm({...faculty,program:'GE\u0000Department'},'Faculty').errors)
  assert.ok(parseLateEnrollmentForm({...faculty,program:''},'Faculty').errors)
})
