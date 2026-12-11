import assert from 'node:assert/strict'
import test from 'node:test'
import { resendActivationConfirmation } from './activation-confirmation.ts'
import { sendSchoolActivationConfirmation } from './school-email.sender.ts'
import { HttpError } from '../../core/http-error.ts'

test('confirmation retry uses the authenticated account email and never creates an account', async () => {
  const queries:string[]=[]
  const database={execute:async(sql:string,values:unknown[])=>{
    queries.push(sql)
    assert.deepEqual(values,[12])
    return [[{email:'synthetic@ormoc.sti.edu.ph'}]]
  }}
  let recipients:string[]=[]
  const send=async(email:string)=>{recipients.push(email)}
  assert.equal((await resendActivationConfirmation(12,database as never,send)).confirmationEmail.status,'accepted')
  assert.equal((await resendActivationConfirmation(12,database as never,send)).confirmationEmail.status,'accepted')
  assert.deepEqual(recipients,['synthetic@ormoc.sti.edu.ph','synthetic@ormoc.sti.edu.ph'])
  assert.ok(queries.every(sql=>!/(INSERT|UPDATE|DELETE)/.test(sql)))
  await assert.rejects(resendActivationConfirmation(12,{execute:async()=>[[]]} as never,send),{code:'ACTIVATION_ACCOUNT_UNAVAILABLE'})
})

test('unconfigured sender is a separate retryable outcome and never exposes provider details', async () => {
  const result=await sendSchoolActivationConfirmation('synthetic@ormoc.sti.edu.ph',async()=>{throw new HttpError(503,'EMAIL_SENDER_NOT_CONFIGURED','synthetic private provider details')})
  assert.equal(result.status,'not_configured')
  assert.equal(result.retryable,true)
  assert.doesNotMatch(result.message,/private provider/)
})
