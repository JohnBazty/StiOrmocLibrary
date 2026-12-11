import assert from 'node:assert/strict'
import test from 'node:test'
import express from 'express'
import request from 'supertest'
import { HttpError } from '../../core/http-error.ts'
import { createActiveJwtAccountGuard } from './jwt-auth.middleware.ts'

test('terms guard blocks pending portal access but permits exact recovery routes and preserves normal security checks',async()=>{
  const status={implementationReady:true,approvedContentReady:true,enforcementEnabled:true,acknowledgmentRequired:true,terms:{version:'synthetic-v1'},acknowledgedAt:null,exemptReason:null}
  let enabled=true,active=true,reads=0,role='Student'
  const database={execute:async(sql:string)=>sql.includes('library_login_sessions')?[[{ok:1}]]:sql.includes('enrollment_lifecycle')?[[]]:[[{account_status:active?'Active':'Deactivated',user_status:'Active',auth_version:1,school_id:'001234',role,terms_ready:enabled}]]}
  const guard=createActiveJwtAccountGuard(database as never,{status:async()=>{reads++;return status}} as never)
  const app=express()
  app.use((_req,res,next)=>{res.locals.authenticatedUser={accountId:10,schoolId:'001234',role,authVersion:1,sessionId:'synthetic-session'};next()})
  app.use(guard)
  app.use((_req,res)=>res.json({ok:true}))
  assert.equal((await request(app).get('/api/v1/catalog/books')).body.code,'TERMS_ACKNOWLEDGMENT_REQUIRED')
  for(const [method,path] of [['get','/api/v1/auth/me'],['get','/api/v1/auth/terms'],['post','/api/v1/auth/terms/accept'],['post','/api/v1/auth/terms/acknowledge'],['post','/api/v1/auth/activity'],['post','/api/v1/auth/change-password'],['post','/api/v1/auth/account-activation/resend-confirmation'],['post','/api/auth/logout'],['post','/auth/logout']] as const) {
    assert.equal((await request(app)[method](path)).status,200,path)
  }
  assert.equal((await request(app).get('/api/v1/auth/terms/private')).status,403)
  status.acknowledgmentRequired=false
  assert.equal((await request(app).get('/api/v1/catalog/books')).status,200)
  enabled=false;const before=reads
  assert.equal((await request(app).get('/api/v1/catalog/books')).status,200)
  assert.equal(reads,before)
  active=false
  assert.equal((await request(app).post('/api/v1/auth/terms/acknowledge')).status,401)
  active=true;enabled=true;status.acknowledgmentRequired=true
  for(role of ['Librarian','Admin','Staff']) {
    const count=reads
    assert.equal((await request(app).get('/api/v1/catalog/books')).status,200)
    assert.equal(reads,count)
  }
  role='Student';status.implementationReady=false
  assert.equal((await request(app).get('/api/v1/catalog/books')).status,503)
})

test('terms readiness failures preserve session recovery and block protected access',async()=>{
  const database={execute:async(sql:string)=>sql.includes('library_login_sessions')?[[{ok:1}]]:sql.includes('enrollment_lifecycle')?[[]]:[[{account_status:'Active',user_status:'Active',auth_version:1,school_id:'001234',role:'Student',terms_ready:true}]]}
  const guard=createActiveJwtAccountGuard(database as never,{status:async()=>{throw new HttpError(503,'TERMS_NOT_READY','Library terms are unavailable.')}} as never)
  const app=express()
  app.use((_req,res,next)=>{res.locals.authenticatedUser={accountId:10,schoolId:'001234',role:'Student',authVersion:1,sessionId:'synthetic-session'};next()})
  app.use(guard)
  app.use((_req,res)=>res.json({termsAcknowledgment:res.locals.accountTerms??null}))
  app.use((error:HttpError,_req:express.Request,res:express.Response,_next:express.NextFunction)=>{res.status(error.status).json({code:error.code})})
  const session=await request(app).get('/api/v1/auth/me')
  assert.equal(session.status,200)
  assert.deepEqual(session.body.termsAcknowledgment,{unavailable:true})
  assert.equal((await request(app).get('/api/v1/catalog/books')).status,503)
  assert.equal((await request(app).post('/api/auth/logout')).status,200)
  assert.equal((await request(app).post('/api/v1/auth/account-activation/resend-confirmation')).status,200)
})
