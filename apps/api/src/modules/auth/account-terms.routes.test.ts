import assert from 'node:assert/strict'
import test from 'node:test'
import express from 'express'
import request from 'supertest'
import { createAccountTermsRouter } from './account-terms.routes.ts'
import { createActiveJwtAccountGuard,ACCESS_COOKIE,csrfTokenFor } from './jwt-auth.middleware.ts'
import { signSessionToken } from './login-security.service.ts'

test('acknowledgment requires the authenticated subject, cookie CSRF and an allowed role while pending',async()=>{
  let calls=0,subject=0
  const pending={implementationReady:true,approvedContentReady:true,enforcementEnabled:true,acknowledgmentRequired:true,terms:{version:'synthetic'}}
  const service={status:async()=>pending,acknowledge:async(id:number)=>{calls++;subject=id;return {...pending,acknowledgmentRequired:false}}}
  const db={execute:async(sql:string)=>sql.includes('library_login_sessions')?[[{ok:1}]]:sql.includes('enrollment_lifecycle')?[[]]:[[{account_status:'Active',user_status:'Active',auth_version:1,school_id:'001234',role:'Student',terms_ready:true}]]}
  const app=express();app.use(express.json());app.use('/api/v1/auth/terms',createAccountTermsRouter(service as never,createActiveJwtAccountGuard(db as never,service as never)))
  const token=signSessionToken({accountId:9,schoolId:'001234',role:'Student',authVersion:1,sessionId:'synthetic-session'})
  assert.equal((await request(app).get('/api/v1/auth/terms')).status,401)
  assert.equal((await request(app).get('/api/v1/auth/terms').set('Authorization',`Bearer ${token}`)).status,200)
  assert.equal((await request(app).post('/api/v1/auth/terms/acknowledge').set('Cookie',`${ACCESS_COOKIE}=${token}`).send({accepted:true})).status,403)
  const response=await request(app).post('/api/v1/auth/terms/acknowledge').set('Cookie',`${ACCESS_COOKIE}=${token}`).set('X-CSRF-Token',csrfTokenFor('synthetic-session')).send({accepted:true,account_id:100})
  assert.equal(response.status,200);assert.equal(calls,1);assert.equal(subject,9)
  const denied=express();denied.use(express.json());denied.use('/api/v1/auth/terms',createAccountTermsRouter(service as never,(_req,res,next)=>{res.locals.authenticatedUser.role='Staff';next()}))
  assert.equal((await request(denied).post('/api/v1/auth/terms/acknowledge').set('Authorization',`Bearer ${token}`).send({accepted:true})).status,403)
  assert.equal(calls,1)
})
