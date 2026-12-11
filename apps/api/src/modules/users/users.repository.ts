import { randomInt } from 'node:crypto'
import bcrypt from 'bcrypt'
import type { Pool, PoolConnection, RowDataPacket } from '../../config/db.js'
import { db } from '../../config/db.js'
import { HttpError } from '../../core/http-error.ts'
import { requireLibraryActor } from '../../core/library-permissions.ts'
import { activeEnrollmentSemester, currentRosterSql, enrollmentEnabled, linkSemesterMember, rosterRegistrationRequired, rosterStudent, type RosterRole } from '../enrollment/enrollment-policy.ts'
import { rosterAccountsSql } from '../enrollment/roster-query.ts'
import { accountLockIdentifier } from '../auth/login-security.service.ts'

const statuses = ['Active', 'Deactivated', 'Archived'] as const
type Status = typeof statuses[number]
const notRegistered = 'Not registered'
const unregisteredStudents = `FROM (${rosterAccountsSql('Student')}) r WHERE r.registration_status='not_registered'`
export type UserFilters = { q: string; role: string; program: string; yearLevel: string; clearance: string; status: string; sort: string; registrationStatus?: string; page: number; limit: number }

function id(value: unknown) {
  const number = Number(value)
  if (!Number.isSafeInteger(number) || number < 1) throw new HttpError(422, 'USER_ID_INVALID', 'Choose a valid account.')
  return number
}
function reason(value: unknown) {
  const result = typeof value === 'string' ? value.trim() : ''
  if (result.length < 3 || result.length > 500) throw new HttpError(422, 'USER_REASON_REQUIRED', 'Give a reason between 3 and 500 characters.')
  return result
}
export function parseUserFilters(q: Record<string, unknown>): UserFilters {
  const status = String(q.status ?? '').trim()
  if (status && status !== 'Inactive' && status !== notRegistered && !statuses.includes(status as Status)) throw new HttpError(422, 'USER_STATUS_INVALID', 'Choose a valid account status.')
  const registrationStatus = String(q.registration_status ?? '').trim()
  if (!['','not_registered','registered_not_activated','activated'].includes(registrationStatus)) throw new HttpError(422,'ROSTER_FILTER_INVALID','Choose a valid registration status.')
  const page = Number(q.page), limit = Number(q.limit)
  return { q: String(q.q ?? '').trim().slice(0, 150), role: String(q.role ?? '').trim().slice(0, 30),
    program: String(q.program ?? '').trim().slice(0, 150),
    yearLevel: String(q.year_level ?? q.yearLevel ?? '').trim().slice(0, 50),
    clearance: String(q.clearance ?? '').trim().slice(0, 30), status, registrationStatus,
    sort: String(q.sort ?? '').trim().slice(0, 30),
    page: Number.isFinite(page) ? Math.max(1, Math.min(100000, Math.trunc(page))) : 1,
    limit: Number.isFinite(limit) ? Math.max(1, Math.min(100, Math.trunc(limit))) : 25 }
}
const TEMPORARY_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789'
const temporaryPassword = () => Array.from({ length: 16 }, () => TEMPORARY_ALPHABET[randomInt(TEMPORARY_ALPHABET.length)]).join('')
export const parseActiveUserFilters = (q: Record<string, unknown>) => parseUserFilters({ ...q, status: 'Active' })

export class UsersRepository {
  private readonly pool: Pool
  private readonly hasher: Pick<typeof bcrypt, 'hash'>
  constructor(pool: Pool = db, hasher: Pick<typeof bcrypt, 'hash'> = bcrypt) { this.pool = pool; this.hasher = hasher }
  /**
   * Admin sign-in actions. Never the actor's own account. A Librarian may act only on Student, Faculty and Staff
   * accounts; an Admin also on Librarians, and may unlock (never reset) another Admin.
   */
  private async signInTarget<T>(value: unknown, actorValue: unknown, body: Record<string, unknown>, allowAdminTarget: boolean,
    work: (connection: PoolConnection, account: RowDataPacket, actor: number, auditReason: string, lock: RowDataPacket) => Promise<T>) {
    const accountId = id(value), actor = id(actorValue), auditReason = reason(body.reason)
    const connection = await this.pool.getConnection()
    try {
      await connection.beginTransaction()
      const actorRole = await requireLibraryActor(connection, actor, 'accounts.manage')
      // Same lock order as sign-in: the attempt row first, then the account (avoids a deadlock with login()).
      const identifier = accountLockIdentifier(accountId)
      await connection.execute('INSERT INTO login_attempt_windows(identifier_hash) VALUES (?) ON CONFLICT DO NOTHING', [identifier])
      const [locks] = await connection.execute<RowDataPacket[]>('SELECT locked_until FROM login_attempt_windows WHERE identifier_hash=? FOR UPDATE', [identifier])
      const [accounts] = await connection.execute<RowDataPacket[]>('SELECT account_id,user_id,role,account_status FROM accounts WHERE account_id=? FOR UPDATE', [accountId])
      const account = accounts[0]
      if (!account) throw new HttpError(404, 'USER_NOT_FOUND', 'Account not found.')
      const allowed = accountId !== actor && (['Student', 'Faculty', 'Staff'].includes(account.role)
        || (actorRole === 'Admin' && (account.role === 'Librarian' || (account.role === 'Admin' && allowAdminTarget))))
      if (!allowed) throw new HttpError(403, 'USER_STATUS_PROTECTED', 'This account cannot be changed from User Management.')
      if (account.account_status !== 'Active') throw new HttpError(409, 'USER_ACCOUNT_INACTIVE', 'Only active accounts can use sign-in recovery actions.')
      if(account.role==='Librarian'&&!allowAdminTarget){const [owners]=await connection.execute<RowDataPacket[]>('SELECT owner_account_id FROM library_ownership WHERE owner_account_id=?',[accountId]);if(owners[0])throw new HttpError(403,'USER_STATUS_PROTECTED','The administrator owner changes their password through account security or Forgot password.')}
      const result = await work(connection, account, actor, auditReason, locks[0] ?? {})
      await connection.commit()
      return result
    } catch (error) { await connection.rollback(); throw error }
    finally { connection.release() }
  }
  private audit(connection: PoolConnection, account: RowDataPacket, actor: number, action: string, auditReason: string) {
    return connection.execute(`INSERT INTO account_management_events(account_id,actor_account_id,action_code,previous_status,new_status,reason)
      VALUES (?,?,?,?,?,?)`, [account.account_id, actor, action, account.account_status, account.account_status, auditReason])
  }
  async unlockSignIn(value: unknown, actorValue: unknown, body: Record<string, unknown>) {
    return this.signInTarget(value, actorValue, body, true, async (connection, account, actor, auditReason, lock) => {
      // App clock, as login() uses.
      if (!lock.locked_until || new Date(lock.locked_until).getTime() <= Date.now()) throw new HttpError(409, 'USER_NOT_LOCKED', 'This account is not locked.')
      await connection.execute('DELETE FROM login_attempt_windows WHERE identifier_hash=?', [accountLockIdentifier(Number(account.account_id))])
      await this.audit(connection, account, actor, 'SignInUnlocked', auditReason)
      return { id: Number(account.account_id), unlocked: true }
    })
  }
  /** For accounts that cannot use the email reset. The password is returned once and never stored in plain text. */
  async setTemporaryPassword(value: unknown, actorValue: unknown, body: Record<string, unknown>) {
    const password = temporaryPassword(), hash = await this.hasher.hash(password, 12)
    return this.signInTarget(value, actorValue, body, false, async (connection, account, actor, auditReason) => {
      await connection.execute('UPDATE accounts SET password_hash=?,must_change_password=TRUE,auth_version=auth_version+1,updated_at=NOW() WHERE account_id=?', [hash, account.account_id])
      if (account.user_id) await connection.execute('UPDATE users SET password_hash=?,auth_version=auth_version+1,updated_at=NOW() WHERE user_id=?', [hash, account.user_id])
      await connection.execute('UPDATE library_login_sessions SET revoked_at=NOW() WHERE account_id=? AND revoked_at IS NULL', [account.account_id])
      await connection.execute('DELETE FROM login_attempt_windows WHERE identifier_hash=?', [accountLockIdentifier(Number(account.account_id))])
      await this.audit(connection, account, actor, 'TemporaryPasswordSet', auditReason)
      return { id: Number(account.account_id), temporary_password: password }
    })
  }
  private base() { return 'FROM accounts a LEFT JOIN users u ON u.user_id=a.user_id LEFT JOIN student_profiles sp ON sp.account_id=a.account_id LEFT JOIN clearance_statuses cs ON cs.user_id=u.user_id' }
  private where(f: UserFilters) {
    const clauses = ['1=1'], values: Array<string | number> = []
    if (f.status === 'Inactive') clauses.push("a.account_status IN ('Deactivated','Archived')")
    else if (f.status) { clauses.push('a.account_status=?'); values.push(f.status) }
    if (f.q) { const q = `%${f.q}%`; clauses.push("(a.school_id ILIKE ? OR CONCAT_WS(' ',sp.first_name,sp.last_name) ILIKE ? OR u.full_name ILIKE ? OR u.email ILIKE ?)"); values.push(q, q, q, q) }
    if (f.role) { clauses.push('a.role=?'); values.push(f.role) }
    if (f.program) { clauses.push("COALESCE(sp.program_strand,u.course_or_strand,'')=?"); values.push(f.program) }
    if (f.yearLevel) { clauses.push("LOWER(COALESCE(sp.year_grade_level,u.section,''))=LOWER(?)"); values.push(f.yearLevel) }
    if (f.clearance) { clauses.push("COALESCE(cs.standing_status,'Cleared')=?"); values.push(f.clearance) }
    return { sql: clauses.join(' AND '), values }
  }
  async summary() {
    const counts = `COUNT(*) FILTER (WHERE account_status='Active') active_accounts,COUNT(*) FILTER (WHERE account_status='Deactivated') deactivated_accounts,
         COUNT(*) FILTER (WHERE account_status='Archived') archived_accounts,
         COUNT(*) FILTER (WHERE role='Student' AND account_status='Active') student_accounts,
         COUNT(*) FILTER (WHERE role='Faculty' AND account_status='Active') faculty_accounts,
         COUNT(*) FILTER (WHERE role IN ('Admin','Librarian','Staff') AND account_status='Active') staff_accounts`
    const [rows] = await this.pool.execute<RowDataPacket[]>(`SELECT ${counts} FROM accounts`)
    const semesterId = await this.latestImportedSemester()
    if (semesterId === null) return { ...rows[0], unregistered_students:0, registered_not_activated_students:0, registration_semester_id:null }
    const [registration] = await this.pool.execute<RowDataPacket[]>(`SELECT
      COUNT(*) FILTER(WHERE registration_status='not_registered')::int AS unregistered_students,
      COUNT(*) FILTER(WHERE registration_status='registered_not_activated')::int AS registered_not_activated_students
      FROM (${rosterAccountsSql('Student')}) roster`,[semesterId])
    return { ...rows[0], unregistered_students:Number(registration[0]?.unregistered_students ?? 0), registered_not_activated_students:Number(registration[0]?.registered_not_activated_students ?? 0), registration_semester_id:Number(semesterId),
      unregistered_roster_path:`/librarian/enrollment?semester=${semesterId}&registration_status=not_registered` }
  }
  private async latestImportedSemester() {
    if (!enrollmentEnabled()) return null
    const [rows] = await this.pool.execute<RowDataPacket[]>(`SELECT s.semester_id
      FROM enrollment_roster_imports b JOIN enrollment_semesters s USING(semester_id)
      WHERE b.roster_role='Student' AND s.ended_at IS NULL AND (s.started_at IS NULL OR s.scheduled_end_at>clock_timestamp())
      ORDER BY (s.started_at IS NOT NULL) DESC, b.roster_id DESC LIMIT 1`)
    return rows[0]?.semester_id ?? null
  }
  async programs(status = '') {
    if (status === notRegistered) {
      const semesterId = await this.latestImportedSemester()
      if (semesterId === null) return []
      const [rows] = await this.pool.execute<RowDataPacket[]>(`SELECT DISTINCT r.program ${unregisteredStudents} ORDER BY r.program`, [semesterId])
      return rows.map(row => row.program)
    }
    const [rows] = await this.pool.execute<RowDataPacket[]>(`SELECT DISTINCT COALESCE(sp.program_strand,u.course_or_strand) program ${this.base()} WHERE COALESCE(sp.program_strand,u.course_or_strand) IS NOT NULL ORDER BY program`)
    return rows.map(row => row.program)
  }
  private async rosterDirectory(filters: UserFilters) {
    const { q, program, yearLevel, role, clearance, sort, page, limit } = filters
    const pagination = { page, limit, total: 0, total_pages: 0 }
    if (clearance || (role && role !== 'Student') || (filters.status && filters.status !== notRegistered)
      || (filters.status === notRegistered && filters.registrationStatus && filters.registrationStatus !== 'not_registered')) return { rows: [], pagination }
    const semesterId = await this.latestImportedSemester()
    if (semesterId === null) return { rows: [], pagination }
    const orderBy: Record<string, string> = {
      name_asc: 'full_name ASC, school_id ASC',
      name_desc: 'full_name DESC, school_id ASC',
      id_asc: 'school_id ASC',
      id_desc: 'school_id DESC',
      year_asc: "COALESCE(year_or_unit,'') ASC, full_name ASC",
      year_desc: "COALESCE(year_or_unit,'') DESC, full_name ASC",
    }
    const orderSql = orderBy[sort] ?? orderBy.name_asc
    const [results] = await this.pool.execute<RowDataPacket[]>(`WITH matches AS (
      SELECT NULL AS id, r.school_id, 'Student' AS role, CASE WHEN r.registration_status='registered_not_activated' THEN 'Pending activation' ELSE 'Not registered' END AS account_status,
        r.registration_status,r.school_email,'Enrolled'::text AS enrollment_status,
        r.student_name AS full_name, COALESCE(r.school_email,'—') AS email,
        r.program, r.year_level AS year_or_unit, '—' AS clearance_status
      FROM (${rosterAccountsSql('Student')}) r WHERE r.registration_status=?
        AND STRPOS(LOWER(CONCAT_WS(' ',r.school_id,r.student_name,r.school_email)),LOWER(?))>0
        AND (?='' OR r.program=?)
        AND (?='' OR LOWER(COALESCE(r.year_level,''))=LOWER(?))
    ), visible AS (
      SELECT * FROM matches ORDER BY ${orderSql} LIMIT ? OFFSET ?
    )
    SELECT (SELECT COUNT(*) FROM matches) AS total,
      COALESCE(json_agg(visible ORDER BY ${orderSql}),'[]'::json) AS rows FROM visible`,
    [semesterId, filters.registrationStatus || 'not_registered', q, program, program, yearLevel, yearLevel, limit, (page - 1) * limit])
    const total = Number(results[0]?.total ?? 0)
    return { rows: results[0]?.rows ?? [], pagination: { ...pagination, total, total_pages: Math.ceil(total / limit) } }
  }
  async directory(filters: UserFilters) {
    if (filters.status === notRegistered || ['not_registered','registered_not_activated'].includes(filters.registrationStatus ?? '')) return this.rosterDirectory(filters)
    const where = this.where(filters), offset = (filters.page - 1) * filters.limit
    const orderBy: Record<string, string> = {
      name_asc: 'full_name ASC, a.school_id ASC',
      name_desc: 'full_name DESC, a.school_id ASC',
      id_asc: 'a.school_id ASC',
      id_desc: 'a.school_id DESC',
      year_asc: 'year_or_unit ASC, full_name ASC',
      year_desc: 'year_or_unit DESC, full_name ASC',
    }
    const orderSql = orderBy[filters.sort] ?? orderBy.name_asc
    const [counts] = await this.pool.execute<RowDataPacket[]>(`SELECT COUNT(*) total ${this.base()} WHERE ${where.sql}`, where.values)
    const [rows] = await this.pool.execute<RowDataPacket[]>(
      `SELECT a.account_id id,a.school_id,a.role,a.account_status,'activated'::text AS registration_status,u.email AS school_email,
              COALESCE(NULLIF(CONCAT_WS(' ',sp.first_name,sp.last_name),''),u.full_name,a.school_id) full_name,
              COALESCE(u.email,'—') email,COALESCE(sp.program_strand,u.course_or_strand,'—') program,
              COALESCE(sp.year_grade_level,u.section,'—') year_or_unit,COALESCE(cs.standing_status,'Cleared') clearance_status
         ${this.base()} WHERE ${where.sql} ORDER BY ${orderSql} LIMIT ${filters.limit} OFFSET ${offset}`, where.values)
    const total = Number(counts[0]?.total ?? 0)
    return { rows, pagination: { page: filters.page, limit: filters.limit, total, total_pages: Math.ceil(total / filters.limit) } }
  }
  active(filters: UserFilters) { return this.directory({ ...filters, status: 'Active' }) }
  async ownProfile(value: unknown) {
    const accountId = id(value)
    const [rows] = await this.pool.execute<RowDataPacket[]>(
      `SELECT a.account_id id,a.school_id,a.role,a.account_status,u.email,u.user_id,
              sp.first_name,sp.last_name,sp.program_strand,sp.year_grade_level,
              COALESCE(u.full_name,a.school_id) full_name, u.course_or_strand
         FROM accounts a LEFT JOIN users u ON u.user_id=a.user_id
         LEFT JOIN student_profiles sp ON sp.account_id=a.account_id WHERE a.account_id=?`, [accountId])
    if (!rows[0]) throw new HttpError(404, 'USER_NOT_FOUND', 'Account not found.')
    const row = rows[0]
    const name = String(row.full_name ?? '').trim().split(/\s+/)
    return { ...row, first_name: row.first_name || name[0] || '', last_name: row.last_name || name.slice(1).join(' '),
      program_strand: row.program_strand ?? row.course_or_strand ?? '', year_grade_level: row.year_grade_level ?? '' }
  }
  async detail(value: unknown) {
    const accountId = id(value)
    const [rows] = await this.pool.execute<RowDataPacket[]>(
      `SELECT a.account_id id,a.school_id,a.role,a.account_status,
              u.email,u.user_id,sp.first_name,sp.last_name,sp.program_strand,sp.year_grade_level,
              COALESCE(u.full_name,a.school_id) full_name
         FROM accounts a LEFT JOIN users u ON u.user_id=a.user_id
         LEFT JOIN student_profiles sp ON sp.account_id=a.account_id WHERE a.account_id=?`, [accountId])
    if (!rows[0]) throw new HttpError(404, 'USER_NOT_FOUND', 'Account not found.')
    const [events] = await this.pool.execute<RowDataPacket[]>(
      `SELECT e.event_id id,e.action_code action,e.previous_status,e.new_status,e.changed_fields,e.reason,e.created_at,
              actor.school_id actor_school_id
         FROM account_management_events e JOIN accounts actor ON actor.account_id=e.actor_account_id
        WHERE e.account_id=? ORDER BY e.event_id DESC`, [accountId])
    const userId = rows[0].user_id
    const records: Record<string, RowDataPacket[]> = {}
    if (userId) {
      const queries: Record<string, string> = {
        borrowing: 'SELECT transaction_id id,material_id,transaction_status status,borrowed_at,due_at,returned_at FROM borrow_transactions WHERE user_id=? ORDER BY transaction_id DESC',
        reservations: 'SELECT reservation_id id,material_id,reservation_status status,reserved_at,pickup_deadline FROM reservations WHERE user_id=? ORDER BY reservation_id DESC',
        attendance: 'SELECT log_id id,attendance_date,checked_in_at,checked_out_at,reason_for_visit FROM attendance_logs WHERE user_id=? ORDER BY log_id DESC',
        printing: 'SELECT request_id id,file_name,job_status status,created_at,page_count,number_of_copies,calculated_cost,payment_status FROM print_requests WHERE user_id=? ORDER BY request_id DESC',
        fines: 'SELECT fine_id id,fine_type,fine_amount,payment_status status,applied_date,paid_at,notes FROM fines WHERE user_id=? ORDER BY fine_id DESC',
        lost_books: 'SELECT lost_book_report_id id,transaction_id,report_status status,replacement_charge,payment_status,reported_at FROM lost_book_reports WHERE user_id=? ORDER BY lost_book_report_id DESC',
        clearance: 'SELECT clearance_id id,standing_status status,reason_block_details,last_checked_at FROM clearance_statuses WHERE user_id=? ORDER BY clearance_id DESC',
        fine_payments: 'SELECT fine_payment_receipt_id id,receipt_number,amount_received,payment_method,received_at,receipt_status status,document_label FROM fine_payment_receipts WHERE user_id=? ORDER BY fine_payment_receipt_id DESC',
        print_payments: 'SELECT print_receipt_id id,receipt_number,amount_received,payment_method,received_at,receipt_status status,document_label FROM print_payment_receipts WHERE user_id=? ORDER BY print_receipt_id DESC',
        notifications: 'SELECT notification_id id,message_title,trigger_type,notification_timestamp,read_at FROM notifications WHERE user_id=? ORDER BY notification_id DESC',
        clearance_overrides: 'SELECT clearance_override_id id,override_status status,reason,applied_at,expires_at,revoked_at FROM clearance_overrides WHERE user_id=? ORDER BY clearance_override_id DESC',
        invoices: 'SELECT invoice_id id,invoice_number,source_type,amount,status,issued_at,voided_at FROM customer_invoices WHERE customer_school_id=? ORDER BY invoice_id DESC',
      }
      await Promise.all(Object.entries(queries).map(async ([key, sql]) => {
        const [history] = await this.pool.execute<RowDataPacket[]>(sql, [key === 'invoices' ? rows[0].school_id : userId])
        records[key] = history
      }))
    }
    const [avatarHistory] = await this.pool.execute<RowDataPacket[]>(
      'SELECT submission_id id,status,submitted_at,reviewed_at,review_reason FROM profile_avatar_submissions WHERE account_id=? ORDER BY submission_id DESC', [accountId])
    records.profile_pictures = avatarHistory
    return { ...rows[0], events, records }
  }
  async editProfile(_value: unknown, _actorValue: unknown, _body: Record<string, unknown>) {
    throw new HttpError(403, 'USER_PROFILE_READ_ONLY', 'Profile details are view-only. Contact library staff for corrections.')
  }
  async changeStatus(value: unknown, actorValue: unknown, body: Record<string, unknown>) {
    const accountId = id(value), actor = id(actorValue), next = String(body.status ?? '') as Status
    if (next !== 'Active' && next !== 'Deactivated') throw new HttpError(422, 'USER_STATUS_INVALID', 'Choose Active or Deactivated.')
    const auditReason = reason(body.reason), connection = await this.pool.getConnection()
    try {
      await connection.beginTransaction()
      await requireLibraryActor(connection, actor, 'accounts.manage')
      const [accounts] = await connection.execute<RowDataPacket[]>('SELECT account_id,user_id,school_id,role,account_status FROM accounts WHERE account_id=? FOR UPDATE', [accountId])
      const account = accounts[0]
      if (!account) throw new HttpError(404, 'USER_NOT_FOUND', 'Account not found.')
      if (account.account_status === 'Archived') throw new HttpError(403, 'USER_STATUS_PROTECTED', 'Archived accounts cannot be changed from User Management.')
      if (account.role === 'Admin' || account.role === 'Librarian' || accountId === actor) {
        if (account.role === 'Librarian') {
          const [owners] = await connection.execute<RowDataPacket[]>('SELECT owner_account_id FROM library_ownership WHERE owner_account_id=?', [accountId])
          if (owners[0]) throw new HttpError(403, 'USER_STATUS_PROTECTED', 'Transfer ownership before deactivating the administrator owner.')
          throw new HttpError(403, 'USER_STATUS_PROTECTED', 'Retired librarian accounts cannot be changed from User Management.')
        }
        throw new HttpError(403, 'USER_STATUS_PROTECTED', 'This account cannot be deactivated from User Management.')
      }
      if (!account.user_id) throw new HttpError(409, 'USER_PROFILE_NOT_LINKED', 'This account needs its operational profile linked before changing its status.')
      if (account.account_status === next) throw new HttpError(409, 'USER_STATUS_UNCHANGED', `This account is already ${next.toLowerCase()}.`)
      if (next === 'Active' && enrollmentEnabled() && (account.role === 'Student' || account.role === 'Faculty')) {
        if (await rosterRegistrationRequired(connection)) {
          const term = await activeEnrollmentSemester(connection)
          if (!term) {
            throw new HttpError(422, 'USER_NOT_IN_ACTIVE_ROSTER', 'No active semester is currently open. Start the semester before reactivating accounts.')
          }
          const member = await rosterStudent(connection, Number(term.semester_id), String(account.school_id), account.role as RosterRole)
          if (!member) {
            throw new HttpError(422, 'USER_NOT_IN_ACTIVE_ROSTER', `This ${account.role} ID is not listed in the active semester roster. Add them through Late Enrollment or upload an updated roster first.`)
          }
          await linkSemesterMember(connection, Number(term.semester_id), accountId, String(account.school_id), String(member.student_name ?? account.school_id))
          await connection.execute('UPDATE enrollment_semester_members SET closed_status=NULL,closed_auth_version=NULL WHERE semester_id=? AND account_id=?', [term.semester_id, accountId])
        }
      }
      await connection.execute('UPDATE accounts SET account_status=?,auth_version=auth_version+1,updated_at=NOW() WHERE account_id=?', [next, accountId])
      await connection.execute('UPDATE users SET account_status=?,auth_version=auth_version+1,updated_at=NOW() WHERE user_id=?', [next, account.user_id])
      await connection.execute(`INSERT INTO account_management_events(account_id,actor_account_id,action_code,previous_status,new_status,reason)
        VALUES (?,?,?,?,?,?)`, [accountId, actor, next === 'Active' ? 'Activated' : 'Deactivated', account.account_status, next, auditReason])
      await connection.commit()
      return { id: accountId, account_status: next }
    } catch (error) { await connection.rollback(); throw error }
    finally { connection.release() }
  }
}
export const usersRepository = new UsersRepository()
