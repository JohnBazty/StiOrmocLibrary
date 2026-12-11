import assert from 'node:assert/strict'
import test from 'node:test'
import { runMigrationInPglite } from '../../test-utils/pglite-migration.ts'
import { toPgPlaceholders } from '../../config/sql.js'
import { createAccountTermsService } from './account-terms.ts'

test('terms migration defaults off, preserves existing accounts, versions acceptance and rejects stale or forged acknowledgment',async()=>{
  const pg=await runMigrationInPglite('097_account_terms_acknowledgment.sql',`
    CREATE TABLE accounts(account_id bigint PRIMARY KEY,role text,account_status text);
    INSERT INTO accounts VALUES(1,'Librarian','Active'),(2,'Student','Active'),(3,'Faculty','Active');`)
  const q={execute:async(sql:string,values:unknown[]=[])=>{
    const literal=toPgPlaceholders(sql).replace(/\$(\d+)/g,(_,n)=>{
      const value=values[Number(n)-1];return value===null?'NULL':typeof value==='number'?String(value):typeof value==='boolean'?String(value):`'${String(value).replaceAll("'","''")}'`
    })
    const result=await pg.queryAs('library_owner',literal)
    return [sql.trimStart().startsWith('SELECT')?result.rows:{affectedRows:result.rows.length}]
  },beginTransaction:async()=>{await pg.queryAs('library_owner','BEGIN')},commit:async()=>{await pg.queryAs('library_owner','COMMIT')},rollback:async()=>{await pg.queryAs('library_owner','ROLLBACK')},release(){}}
  const exec=async(sql:string)=>{for(const statement of sql.split(';').filter(s=>s.trim()))await pg.queryAs('library_owner',statement)}
  const service=createAccountTermsService({execute:q.execute,getConnection:async()=>q} as never)
  try {
    const empty=await service.configuration()
    assert.equal(empty.implementationReady,true);assert.equal(empty.approvedContentReady,false);assert.equal(empty.enforcementEnabled,false)
    await assert.rejects(service.acknowledge(2,{accepted:true,terms_version:'v1',terms_content_hash:'0'.repeat(64)}),{code:'TERMS_NOT_CONFIGURED'})
    await assert.rejects(pg.queryAs('library_owner',`UPDATE account_terms_policy SET enabled=true WHERE policy_id=1`))
    await pg.queryAs('library_owner',`INSERT INTO account_terms_versions(version,title,content,approved_by_account_id,approved_at) VALUES('test-v1','Synthetic test terms','Synthetic approved test fixture, not institutional legal content.',1,NOW())`)
    await exec(`INSERT INTO accounts VALUES(4,'Student','Active'); UPDATE account_terms_policy SET current_version='test-v1',enabled=true WHERE policy_id=1; INSERT INTO accounts VALUES(5,'Student','Active'),(6,'Faculty','Active'),(7,'Staff','Active')`)
    assert.equal((await service.status(2)).acknowledgmentRequired,false)
    assert.equal((await service.status(4)).exemptReason,'existing_account')
    assert.equal((await service.status(5)).acknowledgmentRequired,true)
    assert.equal((await service.status(7)).exemptReason,'role_not_subject')
    const state=await service.status(5), hash=state.terms!.contentHash
    await assert.rejects(service.acknowledge(5,{accepted:false,terms_version:'test-v1',terms_content_hash:hash}),{code:'TERMS_ACCEPTANCE_REQUIRED'})
    await assert.rejects(service.acknowledge(5,{accepted:true,terms_version:'stale',terms_content_hash:hash}),{code:'TERMS_VERSION_CHANGED'})
    await assert.rejects(service.acknowledge(5,{accepted:true,terms_version:'test-v1',terms_content_hash:'0'.repeat(64)}),{code:'TERMS_VERSION_CHANGED'})
    const body={accepted:true,terms_version:'test-v1',terms_content_hash:hash,account_id:6,acknowledged_at:'1900-01-01'}
    const first=await service.acknowledge(5,body), repeat=await service.acknowledge(5,body)
    assert.equal(first.acknowledgmentRequired,false)
    assert.equal(first.acknowledgedAt,repeat.acknowledgedAt)
    assert.ok(new Date(first.acknowledgedAt!).getUTCFullYear()>2020)
    assert.equal((await service.status(6)).acknowledgmentRequired,true)
    assert.equal((await service.acknowledge(6,{accepted:true,terms_version:'test-v1'})).accepted,true)
    await assert.rejects(service.acknowledge(7,body),{status:403})
    await assert.rejects(pg.queryAs('library_owner',`UPDATE account_terms_versions SET content='Changed' WHERE version='test-v1'`))
    await assert.rejects(pg.queryAs('library_owner',`DELETE FROM account_terms_acknowledgments WHERE account_id=5`))
    await exec(`INSERT INTO account_terms_versions(version,title,content,approved_by_account_id,approved_at) VALUES('test-v2','Synthetic v2','Synthetic second approved fixture.',1,NOW()); UPDATE account_terms_policy SET current_version='test-v2' WHERE policy_id=1`)
    assert.equal((await service.status(5)).acknowledgmentRequired,true)
    await exec(`UPDATE account_terms_policy SET enabled=false WHERE policy_id=1; INSERT INTO accounts VALUES(8,'Student','Active'); UPDATE account_terms_policy SET enabled=true WHERE policy_id=1`)
    assert.equal((await service.status(8)).acknowledgmentRequired,true)
    assert.equal((await pg.queryAs('library_owner','SELECT COUNT(*)::int n FROM account_terms_acknowledgments')).rows[0].n,2)
    await assert.rejects(pg.queryAs('library_owner',`UPDATE account_terms_policy SET grandfathered_through=100 WHERE policy_id=1`))
    await assert.rejects(pg.queryAs('library_owner',`INSERT INTO account_terms_versions(version,title,content,approved_by_account_id,approved_at) VALUES('bad','Synthetic','Synthetic unapproved by Staff',7,NOW())`))
    for(const role of ['anon','authenticated'])for(const table of ['account_terms_versions','account_terms_policy','account_terms_acknowledgments'])await assert.rejects(pg.queryAs(role,`SELECT * FROM ${table}`))
  }finally{await pg.close()}
})

test('installations without migration 097 report infrastructure unavailable without claiming acceptance',async()=>{
  const service=createAccountTermsService({execute:async()=>{throw Object.assign(new Error('missing test schema'),{code:'42P01'})}} as never)
  assert.equal((await service.configuration()).implementationReady,false)
  const state=await service.status(1)
  assert.equal(state.accepted,false);assert.equal(state.enforcementEnabled,false);assert.equal(state.approvedContentReady,false)
})
