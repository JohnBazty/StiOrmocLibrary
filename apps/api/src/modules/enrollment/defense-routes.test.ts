import assert from 'node:assert/strict'
import test from 'node:test'
import express from 'express'
import request from 'supertest'
import { createEnrollmentRouter } from './enrollment.routes.ts'
import { createEnrollmentService } from './enrollment.service.ts'
import { usersRouter } from '../users/users.routes.ts'
import { jwtAuthRouter } from '../auth/jwt-auth.routes.ts'
import { requireLibraryPermission } from '../auth/jwt-auth.middleware.ts'

test('roster and summary remain private; permitted roster requests forward all filters', async () => {
  const calls:unknown[][]=[]
  const service={roster:async(...args:unknown[])=>{calls.push(args);return {rows:[],totalImported:12,filteredTotal:0}},academicOptions:async()=>({programs:['BSIT'],departments:[]})}
  for(const role of ['Student','Faculty','Staff','Librarian','Admin']) {
    const app=express()
    app.use((_req,res,next)=>{res.locals.authenticatedUser={accountId:1,role};next()})
    app.use('/enrollment',createEnrollmentRouter(service as never,'Faculty'))
    app.use('/users',requireLibraryPermission('accounts.manage'),usersRouter)
    const response=await request(app).get('/enrollment/semesters/2/roster?page=3&department=GE&registration_status=not_registered&year_level=1st%20Year&account_status=Not%20registered')
    const allowed=['Librarian','Admin'].includes(role)
    assert.equal(response.status,allowed?200:403)
    if(allowed) {
      assert.deepEqual(response.body.data,{rows:[],totalImported:12,filteredTotal:0})
      assert.match(response.headers['cache-control'],/no-store/)
      assert.equal((await request(app).get('/enrollment/academic-options')).status,200)
    } else assert.equal((await request(app).get('/users/summary')).status,403)
  }
  assert.equal(calls.length,2)
  assert.deepEqual(calls[0],[1,'2','3',undefined,{program:'GE',registrationStatus:'not_registered',yearLevel:'1st Year',accountStatus:'Not registered',sort:undefined}])
  const app=express();app.use('/auth',jwtAuthRouter)
  assert.equal((await request(app).post('/auth/account-activation/resend-confirmation')).status,401)
})

test('final import independently rejects a missing school email before writing a roster', async () => {
  const statements:string[]=[]
  const q={beginTransaction:async()=>{},commit:async()=>{},rollback:async()=>{},release(){},execute:async(sql:string)=>{
    statements.push(sql)
    if(sql.includes('SELECT a.role'))return [[{role:'Librarian',account_status:'Active'}]]
    if(sql.includes('enrollment_semesters'))return [[{semester_id:1,academic_year:'2026-2027',term_name:'1st Semester'}]]
    return [[]]
  }}
  const service=createEnrollmentService({getConnection:async()=>q} as never,()=>true)
  const file={originalname:'synthetic.csv',buffer:Buffer.from('Student ID,Name,Program,Year Level\n02000123456,Synthetic Student,BSIT,1st Year')}
  await assert.rejects(service.upload(1,1,file,{sourceDate:'2026-12-11',scope:'Complete'}),{code:'ROSTER_ROWS_INVALID'})
  assert.ok(statements.every(sql=>!/(INSERT|UPDATE|DELETE)/.test(sql)))
})
