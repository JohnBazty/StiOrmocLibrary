import assert from 'node:assert/strict'
import test from 'node:test'
import { PGlite } from '@electric-sql/pglite'
import { toPgPlaceholders } from '../../config/sql.js'
import { createJwtAuthService } from './jwt-auth.service.ts'
import { createPasswordResetLinks } from './password-reset-links.service.ts'

test('Faculty numeric aliases preserve leading zeroes and never replace an exact Student identity', async () => {
  const pg=new PGlite()
  try {
    await pg.exec(`CREATE TABLE accounts(account_id int PRIMARY KEY,user_id int,school_id text,role text,password_hash text,account_status text,auth_version int);
      CREATE TABLE users(user_id int PRIMARY KEY,email text,full_name text,account_status text);
      CREATE TABLE student_profiles(account_id int,first_name text,last_name text);
      CREATE TABLE account_recovery_challenges(account_id int PRIMARY KEY,public_id uuid,account_version int,code_hash text,code_expires_at timestamptz,code_sent_at timestamptz,code_attempts int,reset_token_hash text,reset_expires_at timestamptz,locked_until timestamptz,updated_at timestamptz);
      CREATE TABLE password_reset_link_deliveries(public_id uuid,account_id int,account_version int,recipient_hash text);
      INSERT INTO users VALUES(1,'student@ormoc.sti.edu.ph','Synthetic Student','Active'),(2,'faculty@ormoc.sti.edu.ph','Synthetic Faculty','Active'),(3,'other@ormoc.sti.edu.ph','Synthetic Other','Active');
      INSERT INTO accounts VALUES(2,2,'OMC00123','Faculty','hash','Active',1),(1,1,'00123','Student','hash','Active',1),(3,3,'OMC00045','Faculty','hash','Active',1);`)
    const execute=async(sql:string,values:unknown[]=[])=>{
      const result=await pg.query(toPgPlaceholders(sql),values)
      return [sql.startsWith('SELECT')?result.rows:{affectedRows:result.affectedRows}]
    }
    const q={execute,beginTransaction:()=>pg.exec('BEGIN'),commit:()=>pg.exec('COMMIT'),rollback:()=>pg.exec('ROLLBACK'),release(){}}
    const database={execute,getConnection:async()=>q}
    const auth=createJwtAuthService(database as never,{compare:async()=>true} as never)
    for(const [input,schoolId,role] of [['00123','00123','Student'],['00045','OMC00045','Faculty'],['omc00123','OMC00123','Faculty']]) {
      const identity=await auth.login({school_id:input,portal:'user',password:'synthetic-password'},true)
      assert.equal(identity.schoolId,schoolId)
      assert.equal(identity.role,role)
    }
    const reset=createPasswordResetLinks(database as never,async()=>{throw new Error('No real messages during tests')},()=>new Date(),'https://library.example.test')
    await reset.request({identifier:'00123'})
    await reset.request({identifier:'00045'})
    const queued=(await pg.query<{account_id:number}>('SELECT account_id FROM password_reset_link_deliveries ORDER BY account_id')).rows
    assert.deepEqual(queued.map(row=>row.account_id),[1,3])
  } finally {await pg.close()}
})
