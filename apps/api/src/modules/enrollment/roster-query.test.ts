import assert from 'node:assert/strict'
import test from 'node:test'
import { PGlite } from '@electric-sql/pglite'
import { toPgPlaceholders } from '../../config/sql.js'
import { readEnrollmentRoster } from './roster-query.ts'
import { parseUserFilters, UsersRepository } from '../users/users.repository.ts'

test('effective roster counts, lifecycle, filters and pages share one Postgres snapshot', async () => {
  const pg = new PGlite()
  try {
    await pg.exec(`
      CREATE TABLE enrollment_roster_imports(roster_id int PRIMARY KEY,semester_id int,roster_role text,complete boolean,uploaded_by int);
      CREATE TABLE enrollment_roster_students(roster_id int,school_id text,student_name text,school_email text,program text,year_level text);
      CREATE TABLE accounts(account_id int PRIMARY KEY,school_id text UNIQUE,role text,account_status text,user_id int);
      CREATE TABLE users(user_id int PRIMARY KEY,email text,school_id text,institutional_id text);
      CREATE TABLE enrollment_semester_members(semester_id int,school_id text,account_id int,closed_status text,closed_auth_version int);
      CREATE TABLE enrollment_signup_challenges(semester_id int,roster_role text,school_id text,school_email text,roster_id int,expires_at timestamptz,code_hash text,grant_hash text);
      CREATE TABLE registration_requests(school_id text,requested_role text,status text,email text);
      INSERT INTO enrollment_roster_imports VALUES(1,1,'Student',true,1),(2,1,'Student',false,1),(3,1,'Student',true,1),(4,1,'Student',false,1),(5,1,'Faculty',true,1),(6,2,'Student',true,1);
      INSERT INTO enrollment_roster_students VALUES
        (1,'obsolete','Old','old@ormoc.sti.edu.ph','BSIT','1st Year'),
        (2,'obsolete-late','Old late','late@ormoc.sti.edu.ph','BSIT','1st Year'),
        (3,'001','Alpha','a@ormoc.sti.edu.ph','BSIT','1st Year'),
        (3,'002','Beta','b@ormoc.sti.edu.ph','BSIT','2nd Year'),
        (3,'003','Gamma','c@ormoc.sti.edu.ph','BSIT','2nd Year'),
        (3,'004','Delta','d@ormoc.sti.edu.ph','BSIT','2nd Year'),
        (3,'005','Epsilon','e@ormoc.sti.edu.ph','BSIT','2nd Year'),
        (4,'001','Alpha updated','a@ormoc.sti.edu.ph','BSHM','1st Year'),
        (4,'006','Zeta','z@ormoc.sti.edu.ph','BSIT','1st Year'),
        (5,'OMC001','Faculty','f@ormoc.sti.edu.ph','GE',''),
        (6,'other-term','Other','o@ormoc.sti.edu.ph','BSIT','1st Year');
      INSERT INTO accounts VALUES(2,'002','Student','Active',2),(3,'003','Student','Deactivated',3),(4,'004','Student','Archived',4);
      INSERT INTO users(user_id,email) VALUES(2,'b@ormoc.sti.edu.ph'),(3,'c@ormoc.sti.edu.ph'),(4,'d@ormoc.sti.edu.ph');
      INSERT INTO enrollment_signup_challenges VALUES(1,'Student','005','e@ormoc.sti.edu.ph',3,NOW()+interval '1 hour','hash',NULL);
    `)
    const q = { execute: async (sql: string, values: unknown[]) => [(await pg.query(toPgPlaceholders(sql), values)).rows] }
    const read = (filters = {}, page = 1) => readEnrollmentRoster(q as never, 'Student', 1, page, '', filters)
    const all = await read()
    assert.equal(all.totalImported, 6)
    assert.equal(all.filteredTotal, 6)
    assert.deepEqual(all.counts, { totalImported: 6, filteredTotal: 6, unregistered: 2, registeredNotActivated: 1, activated: 3, inconsistent: 0 })
    assert.equal(all.rows[0].student_name, 'Alpha updated')
    assert.deepEqual(all.rows.slice(1,4).map(row => row.registration_status), ['activated','activated','activated'])
    const filtered = await read({ program: 'BSIT', yearLevel: '1st Year', registrationStatus: 'not_registered' })
    assert.equal(filtered.filteredTotal, 1)
    assert.equal(filtered.rows[0].school_id, '006')
    const emptyPage = await read({}, 2)
    assert.equal(emptyPage.rows.length, 0)
    assert.equal(emptyPage.totalImported, 6)
    assert.equal((await read({ program: 'missing' })).filteredTotal, 0)
    assert.equal((await readEnrollmentRoster(q as never,'Faculty',1,1,'',{})).totalImported, 1)
    await pg.exec(`INSERT INTO users VALUES(6,'other-address@ormoc.sti.edu.ph','006','006')`)
    assert.equal((await read()).counts.inconsistent,1)
    assert.equal((await read()).counts.unregistered,1)
    await pg.exec('DELETE FROM users WHERE user_id=6')
    await pg.exec(`INSERT INTO accounts VALUES(6,'006','Faculty','Active',NULL)`)
    assert.equal((await read()).rows.find(row=>row.school_id==='006')?.registration_status,null)
    await pg.exec('DELETE FROM accounts WHERE account_id=6')
    await pg.exec(`CREATE TABLE enrollment_semesters(semester_id int,ended_at timestamptz,started_at timestamptz,scheduled_end_at timestamptz);
      INSERT INTO enrollment_semesters VALUES(1,NULL,NOW()-interval '1 hour',NOW()+interval '1 hour')`)
    const previous = process.env.ENROLLMENT_ROSTER_ENABLED
    process.env.ENROLLMENT_ROSTER_ENABLED = 'true'
    try {
      const repository = new UsersRepository(q as never)
      const summary = await repository.summary()
      assert.equal(summary.unregistered_students, 2)
      assert.equal(summary.registered_not_activated_students, 1)
      const pending = await repository.directory(parseUserFilters({ registration_status:'registered_not_activated' }))
      assert.equal(pending.rows.length, 1)
      assert.equal(pending.rows[0].school_id, '005')
    } finally { if (previous === undefined) delete process.env.ENROLLMENT_ROSTER_ENABLED; else process.env.ENROLLMENT_ROSTER_ENABLED = previous }
    await pg.exec(`INSERT INTO enrollment_roster_students SELECT 4,'extra-'||n,'Extra '||n,'extra'||n||'@ormoc.sti.edu.ph','BSIT','1st Year' FROM generate_series(1,60) n`)
    const page1 = await read(), page2 = await read({}, 2)
    assert.equal(page1.rows.length, 50)
    assert.equal(page2.rows.length, 16)
    assert.equal(page1.totalImported, page2.totalImported)
    assert.equal(new Set([...page1.rows,...page2.rows].map(row => row.school_id)).size, 66)
    await assert.rejects(read({ registrationStatus: 'invalid' }), { code: 'ROSTER_FILTER_INVALID' })
  } finally { await pg.close() }
})
