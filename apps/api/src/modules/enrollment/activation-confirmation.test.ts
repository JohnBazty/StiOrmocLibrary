import assert from 'node:assert/strict'
import test from 'node:test'
import { createAutoRosterRegistration, createRosterRegistration } from './roster-registration.service.ts'

for (const role of ['Student','Faculty'] as const) for (const auto of [false,true]) for (const fails of [false,true]) test(`${auto?'automatic ':''}${role} activation commits before confirmation and reports ${fails?'failure':'provider acceptance'}`, async () => {
  let transaction = false, challenge: Record<string,unknown> | null = null, code = '', created = 0, confirmations = 0
  const student = {roster_id:1,school_id:role==='Faculty'?'OMC00123':'02000123456',school_email:'synthetic@ormoc.sti.edu.ph',first_name:'Synthetic',last_name:role,student_name:`Synthetic ${role}`,program:role==='Faculty'?'GE':'BSIT',year_level:role==='Faculty'?'':'1st Year'}
  const q = {
    beginTransaction: async()=>{transaction=true}, commit:async()=>{transaction=false}, rollback:async()=>{transaction=false}, release(){},
    async execute(sql:string, values:unknown[]=[]) {
      if (sql.includes('enrollment_lifecycle')) return [[{started:true}]]
      if (sql.includes('FROM enrollment_semesters')) return [[{semester_id:1}]]
      if (sql.includes('SELECT * FROM enrollment_signup_challenges')) return [challenge?[challenge]:[]]
      if (sql.includes('SELECT * FROM (SELECT DISTINCT ON')) return [sql.includes(`roster_role='${role}'`)?[student]:[]]
      if (sql.includes('SELECT role_id')) return [[{role_id:1}]]
      if (sql.startsWith('SELECT')) return [[]]
      if (sql.includes('INSERT INTO enrollment_signup_challenges')) {
        challenge={challenge_id:values[0],semester_id:values[1],roster_id:values[2],school_id:values[3],school_email:values[4],code_hash:values[5],expires_at:values[7],roster_role:values[8],attempts:0}
      }
      if (sql.includes('SET code_hash=NULL,grant_hash=')) {challenge!.code_hash=null;challenge!.grant_hash=values[0];challenge!.expires_at=values[1]}
      if (sql.includes('INSERT INTO accounts')) created++
      if (sql.includes('DELETE FROM enrollment_signup_challenges')) challenge=null
      return [{affectedRows:1,insertId:10}]
    },
  }
  const db={getConnection:async()=>q,execute:q.execute}
  const sendCode=async (_email:string,value:string)=>{code=value}
  const sendConfirmation=async (email:string)=>{
    assert.equal(transaction,false)
    assert.equal(email,student.school_email)
    confirmations++
    if(fails)throw new Error('synthetic provider failure')
  }
  const service=auto?createAutoRosterRegistration(db as never,sendCode,()=>true,sendConfirmation):createRosterRegistration(db as never,sendCode,()=>true,role,sendConfirmation)
  const {challengeId}=await service.begin({school_id:student.school_id})
  await assert.rejects(service.verify({challenge_id:challengeId,code:'invalid'}),{code:'ROSTER_CODE_INVALID'})
  const expiration=challenge!.expires_at
  challenge!.expires_at=new Date(0)
  await assert.rejects(service.verify({challenge_id:challengeId,code}),{code:'ROSTER_CODE_INVALID'})
  challenge!.expires_at=expiration
  const {grant}=await service.verify({challenge_id:challengeId,code})
  const body={challenge_id:challengeId,grant,password:'SyntheticPassword123',confirm_password:'SyntheticPassword123'}
  await assert.rejects(service.complete({...body,grant:'f'.repeat(64)}),{code:'ROSTER_CODE_INVALID'})
  const result=await service.complete(body)
  assert.equal(result.status,'Active')
  assert.equal(result.confirmationEmail.status,fails?'failed':'accepted')
  assert.equal(result.confirmationEmail.retryable,fails)
  assert.equal(created,1)
  assert.equal(confirmations,1)
  await assert.rejects(service.complete(body),{code:'ROSTER_CODE_INVALID'})
  assert.equal(created,1)
  assert.equal(confirmations,1)
})
