/**
 * Non-destructive, idempotent sample (demo) data seeder for STI College Ormoc ILMS.
 *
 * Uses strictly synthetic demo accounts (RA 10173 compliant — no real student data):
 *   - 9990000001 (Demo Student One, BSIT, 2nd Year)
 *   - 9990000002 (Demo Student Two, BSCS, 3rd Year)
 *   - 9990000003 (Demo Student Three, STEM, Grade 12)
 *   - DEMO-FAC-001 (Demo Faculty One, IT Department)
 *
 * Usage (run only after Ethan's explicit go-ahead):
 *   npx tsx apps/api/scripts/seed-demo-data.ts --apply
 *   npx tsx apps/api/scripts/seed-demo-data.ts --remove
 */
import { createHash } from 'node:crypto'
import dotenv from 'dotenv'
import bcrypt from 'bcrypt'
import pg from 'pg'

dotenv.config({ path: new URL('../.env', import.meta.url) })

const TAG = 'DEMO DATA'
const DEMO_USERS = [
  { schoolId: '9990000001', firstName: 'Demo', lastName: 'Student One', email: 'demo.student1@ormoc.sti.edu.ph', role: 'Student', program: 'Bachelor of Science in Information Technology', yearLevel: '2nd Year', eduLevel: 'College' },
  { schoolId: '9990000002', firstName: 'Demo', lastName: 'Student Two', email: 'demo.student2@ormoc.sti.edu.ph', role: 'Student', program: 'Bachelor of Science in Computer Science', yearLevel: '3rd Year', eduLevel: 'College' },
  { schoolId: '9990000003', firstName: 'Demo', lastName: 'Student Three', email: 'demo.student3@ormoc.sti.edu.ph', role: 'Student', program: 'Science, Technology, Engineering, and Mathematics (STEM)', yearLevel: 'Grade 12', eduLevel: 'Senior High' },
  { schoolId: 'DEMO-FAC-001', firstName: 'Demo', lastName: 'Faculty One', email: 'demo.faculty1@ormoc.sti.edu.ph', role: 'Faculty', program: 'IT Department', yearLevel: '', eduLevel: 'College' },
] as const

const DEMO_SCHOOL_IDS = DEMO_USERS.map(u => u.schoolId)

async function applyDemoSeed(client: pg.PoolClient) {
  const passwordHash = await bcrypt.hash('DemoLibrary!2026', 10)
  const { rows: roleRows } = await client.query<{ role_id: number; role_name: string }>('SELECT role_id, role_name FROM roles')
  const roleIdByName = new Map(roleRows.map(r => [r.role_name, Number(r.role_id)]))

  const { rows: staffRows } = await client.query<{ account_id: number; user_id: number }>(
    `SELECT a.account_id, a.user_id FROM accounts a WHERE a.role IN ('Librarian', 'Admin') AND a.account_status = 'Active' AND a.user_id IS NOT NULL ORDER BY a.account_id ASC LIMIT 1`,
  )
  const staff = staffRows[0]
  if (!staff) throw new Error('No active Librarian/Admin account found to attribute demo records.')

  const userIds = new Map<string, number>()
  const accountIds = new Map<string, number>()

  for (const person of DEMO_USERS) {
    const fullName = `${person.firstName} ${person.lastName}`
    const roleId = roleIdByName.get(person.role) ?? roleIdByName.get('Student') ?? 1

    const existingUser = await client.query<{ user_id: number }>('SELECT user_id FROM users WHERE school_id = $1 LIMIT 1', [person.schoolId])
    let userId: number
    if (existingUser.rows[0]) {
      userId = Number(existingUser.rows[0].user_id)
    } else {
      const inserted = await client.query<{ user_id: number }>(
        `INSERT INTO users (institutional_id, school_id, full_name, email, password_hash, role_id, user_role, course_or_strand, section, educational_level, account_status)
         VALUES ($1, $1, $2, $3, $4, $5, $6, $7, $8, $9, 'Active') RETURNING user_id`,
        [person.schoolId, fullName, person.email, passwordHash, roleId, person.role, person.program, person.yearLevel || null, person.eduLevel],
      )
      userId = Number(inserted.rows[0].user_id)
    }
    userIds.set(person.schoolId, userId)

    const existingAcc = await client.query<{ account_id: number }>('SELECT account_id FROM accounts WHERE school_id = $1 LIMIT 1', [person.schoolId])
    let accountId: number
    if (existingAcc.rows[0]) {
      accountId = Number(existingAcc.rows[0].account_id)
    } else {
      const inserted = await client.query<{ account_id: number }>(
        `INSERT INTO accounts (school_id, password_hash, role, account_status, user_id)
         VALUES ($1, $2, $3, 'Active', $4) RETURNING account_id`,
        [person.schoolId, passwordHash, person.role, userId],
      )
      accountId = Number(inserted.rows[0].account_id)
    }
    accountIds.set(person.schoolId, accountId)

    if (person.role === 'Student') {
      await client.query(
        `INSERT INTO student_profiles (account_id, first_name, last_name, program_strand, year_grade_level)
         VALUES ($1, $2, $3, $4, $5) ON CONFLICT (account_id) DO NOTHING`,
        [accountId, person.firstName, person.lastName, person.program, person.yearLevel],
      )
    }
  }

  const s1 = userIds.get('9990000001')!
  const s2 = userIds.get('9990000002')!
  const s3 = userIds.get('9990000003')!
  const f1 = userIds.get('DEMO-FAC-001')!

  // 1. Attendance logs (idempotent by qr_reference)
  const attendanceSeeds = [
    { userId: s1, ref: 'DEMO-ATT-001', reason: `Study / Research (${TAG})`, hoursAgo: 2, outHoursAgo: null },
    { userId: s2, ref: 'DEMO-ATT-002', reason: `Borrow / Return Book (${TAG})`, hoursAgo: 26, outHoursAgo: 24 },
    { userId: f1, ref: 'DEMO-ATT-003', reason: `Printing Service (${TAG})`, hoursAgo: 5, outHoursAgo: 4 },
  ]
  for (const a of attendanceSeeds) {
    const exists = await client.query('SELECT 1 FROM attendance_logs WHERE qr_reference = $1 LIMIT 1', [a.ref])
    if (!exists.rows.length) {
      await client.query(
        `INSERT INTO attendance_logs (user_id, attendance_date, time_in, time_out, reason_for_visit, qr_reference, scan_method, checked_in_at, checked_in_by_user_id)
         VALUES ($1, (NOW() - ($2 || ' hours')::interval)::date, NOW() - ($2 || ' hours')::interval,
                 CASE WHEN $3::int IS NULL THEN NULL ELSE NOW() - ($3 || ' hours')::interval END,
                 $4, $5, 'Manual', NOW() - ($2 || ' hours')::interval, $6)`,
        [a.userId, String(a.hoursAgo), a.outHoursAgo, a.reason, a.ref, staff.user_id],
      )
    }
  }

  // 2. Borrow transactions, reservations & lost book report (using an existing catalog material if present)
  const { rows: materials } = await client.query<{ material_id: number }>('SELECT material_id FROM materials ORDER BY material_id ASC LIMIT 2')
  let overdueTxId: number | null = null
  let lostTxId: number | null = null
  if (materials.length > 0) {
    const mat1 = Number(materials[0].material_id)
    const mat2 = Number((materials[1] ?? materials[0]).material_id)

    const ensureLoan = async (groupKey: string, userId: number, materialId: number, status: string, daysAgo: number, dueDaysOffset: number, returnedDaysAgo: number | null) => {
      const exists = await client.query<{ transaction_id: number }>('SELECT transaction_id FROM borrow_transactions WHERE request_group_id = $1 LIMIT 1', [groupKey])
      if (exists.rows[0]) return Number(exists.rows[0].transaction_id)
      const ins = await client.query<{ transaction_id: number }>(
        `INSERT INTO borrow_transactions (user_id, material_id, borrowed_at, due_at, initial_due_at, returned_at, transaction_status, processed_by_user_id, request_group_id)
         VALUES ($1, $2, NOW() - ($3 || ' days')::interval, NOW() + ($4 || ' days')::interval, NOW() + ($4 || ' days')::interval,
                 CASE WHEN $5::int IS NULL THEN NULL ELSE NOW() - ($5 || ' days')::interval END, $6, $7, $8)
         RETURNING transaction_id`,
        [userId, materialId, String(daysAgo), String(dueDaysOffset), returnedDaysAgo, status, staff.user_id, groupKey],
      )
      return Number(ins.rows[0].transaction_id)
    }

    await ensureLoan('DEMO-LOAN-ACTIVE', s1, mat1, 'Borrowed', 1, 2, null)
    overdueTxId = await ensureLoan('DEMO-LOAN-OVERDUE', s2, mat1, 'Overdue', 7, -3, null)
    await ensureLoan('DEMO-LOAN-RETURNED', f1, mat2, 'Returned', 10, -7, 8)
    lostTxId = await ensureLoan('DEMO-LOAN-LOST', s3, mat2, 'Lost', 14, -10, null)

    const resExists = await client.query('SELECT 1 FROM reservations WHERE client_request_id = $1 LIMIT 1', ['DEMO-RES-001'])
    if (!resExists.rows.length) {
      await client.query(
        `INSERT INTO reservations (user_id, material_id, reservation_status, queue_position, reserved_at, client_request_id)
         VALUES ($1, $2, 'Queued', 1, NOW() - INTERVAL '3 hours', 'DEMO-RES-001')`,
        [s1, mat2],
      )
    }

    if (lostTxId) {
      const lostExists = await client.query('SELECT 1 FROM lost_book_reports WHERE transaction_id = $1 LIMIT 1', [lostTxId])
      if (!lostExists.rows.length) {
        await client.query(
          `INSERT INTO lost_book_reports (transaction_id, user_id, report_status, reported_at, verified_at, verified_by_user_id, charge_resolution, replacement_charge, payment_status, staff_notes)
           VALUES ($1, $2, 'Confirmed', NOW() - INTERVAL '5 days', NOW() - INTERVAL '4 days', $3, 'Book Price', 450.00, 'Unpaid', $4)`,
          [lostTxId, s3, staff.user_id, `${TAG}: sample confirmed lost book report`],
        )
      }
    }
  }

  // 3. Fines & payment receipt (unpaid overdue fine + paid overdue fine with receipt)
  const unpaidFineExists = await client.query(`SELECT fine_id FROM fines WHERE user_id = $1 AND notes = $2 LIMIT 1`, [s2, `${TAG}: Overdue book fine (unpaid)`])
  if (!unpaidFineExists.rows.length) {
    await client.query(
      `INSERT INTO fines (transaction_id, user_id, fine_type, fine_amount, payment_status, calculation_basis, overdue_units, rate_applied, applied_date, finalized_at, notes, updated_at)
       VALUES ($1, $2, 'Overdue', 30.00, 'Unpaid', 'Daily', 3, 10.00, NOW() - INTERVAL '1 day', NOW() - INTERVAL '1 day', $3, NOW())`,
      [overdueTxId, s2, `${TAG}: Overdue book fine (unpaid)`],
    )
  }

  const paidFineExists = await client.query<{ fine_id: number }>(`SELECT fine_id FROM fines WHERE user_id = $1 AND notes = $2 LIMIT 1`, [s1, `${TAG}: Settled overdue fine`])
  let paidFineId: number
  if (paidFineExists.rows[0]) {
    paidFineId = Number(paidFineExists.rows[0].fine_id)
  } else {
    const ins = await client.query<{ fine_id: number }>(
      `INSERT INTO fines (transaction_id, user_id, fine_type, fine_amount, payment_status, calculation_basis, overdue_units, rate_applied, applied_date, finalized_at, paid_at, notes, updated_at)
       VALUES (NULL, $1, 'Overdue', 20.00, 'Paid', 'Daily', 2, 10.00, NOW() - INTERVAL '6 days', NOW() - INTERVAL '6 days', NOW() - INTERVAL '5 days', $2, NOW())
       RETURNING fine_id`,
      [s1, `${TAG}: Settled overdue fine`],
    )
    paidFineId = Number(ins.rows[0].fine_id)
  }

  const receiptExists = await client.query('SELECT 1 FROM fine_payment_receipts WHERE request_key = $1 LIMIT 1', ['00000000-0000-4000-8000-000000000001'])
  if (!receiptExists.rows.length) {
    const rec = await client.query<{ fine_payment_receipt_id: number }>(
      `INSERT INTO fine_payment_receipts (user_id, receipt_number, amount_received, payment_method, received_by_user_id, received_at, receipt_status, request_key, notes)
       VALUES ($1, 'DEMO-FR-0001', 20.00, 'Cash', $2, NOW() - INTERVAL '5 days', 'Issued', '00000000-0000-4000-8000-000000000001', $3)
       RETURNING fine_payment_receipt_id`,
      [s1, staff.user_id, `${TAG}: sample counter cash receipt`],
    )
    await client.query(
      `INSERT INTO fine_payment_allocations (fine_payment_receipt_id, fine_id, amount_allocated, balance_before, balance_after)
       VALUES ($1, $2, 20.00, 20.00, 0.00)`,
      [rec.rows[0].fine_payment_receipt_id, paidFineId],
    )
  }

  // 4. Conduct violation (warning)
  const { rows: catRows } = await client.query<{ name: string }>('SELECT name FROM violation_categories WHERE is_active = TRUE ORDER BY sort_order ASC LIMIT 1')
  const categoryName = catRows[0]?.name ?? 'Noise'
  const demoViolationKey = '00000000-0000-4000-8000-000000000002'
  const violExists = await client.query('SELECT 1 FROM conduct_incidents WHERE request_key = $1 LIMIT 1', [demoViolationKey])
  if (!violExists.rows.length) {
    const details = `${TAG}: Loud conversation in quiet study area.`
    const payloadHash = createHash('sha256').update(`${s1}|${categoryName}|${details}`).digest('hex')
    const inc = await client.query<{ incident_id: number }>(
      `INSERT INTO conduct_incidents (user_id, category, incident_at, location, details, action, fine_id, recorded_by_account_id, request_key, payload_hash, source)
       VALUES ($1, $2, NOW() - INTERVAL '2 days', 'Reading Area', $3, 'First warning', NULL, $4, $5, $6, 'Recorded')
       RETURNING incident_id`,
      [s1, categoryName, details, staff.account_id, demoViolationKey, payloadHash],
    )
    await client.query(
      `INSERT INTO conduct_events (incident_id, actor_account_id, event_type, reason)
       VALUES ($1, $2, 'Recorded', $3)`,
      [inc.rows[0].incident_id, staff.account_id, details],
    )
  }

  // 5. Printing requests (1 unpaid counter cash, 1 paid GCash)
  const printSeeds = [
    { key: 'DEMO-PRINT-CASH-001', userId: s1, fileName: 'demo-lab-report.pdf', paymentStatus: 'Unpaid', jobStatus: 'Pending', method: 'Cash', cost: 16.00 },
    { key: 'DEMO-PRINT-PAID-002', userId: s2, fileName: 'demo-project-outline.pdf', paymentStatus: 'Paid', jobStatus: 'Completed', method: 'Online', cost: 24.00 },
  ]
  for (const pr of printSeeds) {
    const exists = await client.query('SELECT 1 FROM print_requests WHERE client_request_key = $1 LIMIT 1', [pr.key])
    if (!exists.rows.length) {
      await client.query(
        `INSERT INTO print_requests (user_id, service_kind, file_name, file_path, page_count, number_of_copies, print_type, output_mode, paper_size, total_sheets, calculated_cost, payment_status, preferred_payment_method, job_status, optional_notes, client_request_key)
         VALUES ($1, 'Print', $2, 'demo/placeholder.pdf', 8, 1, 'Monochrome', 'Monochrome', 'A4', 8, $3, $4, $5, $6, $7, $8)`,
        [pr.userId, pr.fileName, pr.cost, pr.paymentStatus, pr.method, pr.jobStatus, `${TAG}: sample print job`, pr.key],
      )
    }
  }

  console.log('Demo seed applied cleanly for synthetic accounts:', DEMO_SCHOOL_IDS.join(', '))
}

async function removeDemoSeed(client: pg.PoolClient) {
  const { rows: uRows } = await client.query<{ user_id: number }>('SELECT user_id FROM users WHERE school_id = ANY($1)', [DEMO_SCHOOL_IDS])
  const uIds = uRows.map(r => Number(r.user_id))
  if (!uIds.length) {
    console.log('No demo accounts found; nothing to remove.')
    return
  }

  await client.query('DELETE FROM fine_payment_allocations WHERE fine_payment_receipt_id IN (SELECT fine_payment_receipt_id FROM fine_payment_receipts WHERE user_id = ANY($1))', [uIds])
  await client.query('DELETE FROM fine_payment_receipts WHERE user_id = ANY($1)', [uIds])
  await client.query('DELETE FROM fine_infractions WHERE fine_id IN (SELECT fine_id FROM fines WHERE user_id = ANY($1))', [uIds])
  await client.query('DELETE FROM lost_book_reports WHERE user_id = ANY($1)', [uIds])
  await client.query('DELETE FROM print_requests WHERE user_id = ANY($1)', [uIds])
  await client.query('DELETE FROM reservations WHERE user_id = ANY($1)', [uIds])
  await client.query('DELETE FROM attendance_logs WHERE user_id = ANY($1)', [uIds])
  // Void demo conduct incidents rather than deleting immutable conduct_events rows.
  await client.query('UPDATE conduct_incidents SET voided_at = COALESCE(voided_at, NOW()) WHERE user_id = ANY($1)', [uIds])
  await client.query('DELETE FROM fines WHERE user_id = ANY($1) AND fine_id NOT IN (SELECT fine_id FROM conduct_incidents WHERE fine_id IS NOT NULL)', [uIds])
  await client.query('DELETE FROM borrow_transactions WHERE user_id = ANY($1)', [uIds])
  await client.query('DELETE FROM clearance_statuses WHERE user_id = ANY($1)', [uIds])
  await client.query('DELETE FROM notifications WHERE user_id = ANY($1)', [uIds])

  const { rows: incCount } = await client.query<{ cnt: string }>('SELECT COUNT(*) AS cnt FROM conduct_incidents WHERE user_id = ANY($1)', [uIds])
  if (Number(incCount[0]?.cnt ?? 0) === 0) {
    await client.query('DELETE FROM student_profiles WHERE account_id IN (SELECT account_id FROM accounts WHERE school_id = ANY($1))', [DEMO_SCHOOL_IDS])
    await client.query('DELETE FROM accounts WHERE school_id = ANY($1)', [DEMO_SCHOOL_IDS])
    await client.query('DELETE FROM users WHERE user_id = ANY($1)', [uIds])
  } else {
    await client.query(`UPDATE accounts SET account_status = 'Deactivated' WHERE school_id = ANY($1)`, [DEMO_SCHOOL_IDS])
    await client.query(`UPDATE users SET account_status = 'Deactivated' WHERE user_id = ANY($1)`, [uIds])
  }
  console.log('Demo seed removed cleanly for synthetic accounts:', DEMO_SCHOOL_IDS.join(', '))
}

async function main() {
  const mode = process.argv.includes('--apply') ? 'apply' : process.argv.includes('--remove') ? 'remove' : null
  if (!mode) {
    console.error('Usage: npx tsx apps/api/scripts/seed-demo-data.ts --apply | --remove')
    process.exit(1)
  }
  if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL is not set.')
  const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL })
  const client = await pool.connect()
  try {
    await client.query('BEGIN')
    if (mode === 'apply') await applyDemoSeed(client)
    else await removeDemoSeed(client)
    await client.query('COMMIT')
  } catch (cause) {
    await client.query('ROLLBACK')
    throw cause
  } finally {
    client.release()
    await pool.end()
  }
}

void main().catch(cause => {
  console.error(cause instanceof Error ? cause.message : cause)
  process.exit(1)
})
