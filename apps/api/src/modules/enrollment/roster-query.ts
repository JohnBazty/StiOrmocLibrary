import type { PoolConnection, RowDataPacket } from '../../config/db.js'
import { HttpError } from '../../core/http-error.ts'
import { rosterSql, type RosterRole } from './enrollment-policy.ts'

export type RosterFilters = { program?: unknown; yearLevel?: unknown; accountStatus?: unknown; registrationStatus?: unknown; sort?: unknown }
const text = (value: unknown, limit: number) => typeof value === 'string' ? value.trim().slice(0, limit) : ''

/** Account existence proves completed activation; account restrictions do not undo that history. */
export const rosterAccountsSql = (role: RosterRole) => `SELECT r.*,a.account_id,a.account_status,u.email AS account_email,
  CASE WHEN a.account_id IS NOT NULL THEN 'activated'
    WHEN EXISTS(SELECT 1 FROM accounts other WHERE other.school_id=r.school_id)
      OR EXISTS(SELECT 1 FROM users other WHERE LOWER(other.email)=LOWER(r.school_email)
        OR other.school_id=r.school_id OR other.institutional_id=r.school_id) THEN NULL
    WHEN EXISTS(SELECT 1 FROM enrollment_signup_challenges c WHERE c.semester_id=r.semester_id
      AND c.roster_role='${role}' AND c.school_id=r.school_id AND c.roster_id=r.roster_id
      AND c.school_email=r.school_email AND c.expires_at>clock_timestamp() AND (c.code_hash IS NOT NULL OR c.grant_hash IS NOT NULL))
      OR EXISTS(SELECT 1 FROM registration_requests pending WHERE pending.school_id=r.school_id
        AND pending.requested_role='${role}' AND LOWER(pending.email)=LOWER(r.school_email)
        AND pending.status IN ('PendingEmail','PendingApproval'))
      THEN 'registered_not_activated' ELSE 'not_registered' END AS registration_status
  FROM (${rosterSql(role)}) r
  LEFT JOIN accounts a ON a.school_id=r.school_id AND a.role='${role}'
  LEFT JOIN users u ON u.user_id=a.user_id`

export async function readEnrollmentRoster(q: Pick<PoolConnection, 'execute'>, role: RosterRole, semesterId: number,
  page: number, search: unknown, filters: RosterFilters = {}) {
  const program = text(filters.program,150), year = text(filters.yearLevel,50)
  const account = text(filters.accountStatus,30), registration = text(filters.registrationStatus,40)
  if (!['','Registered','Not registered','Active','Deactivated','Archived'].includes(account)
    || !['','not_registered','registered_not_activated','activated'].includes(registration)) {
    throw new HttpError(422,'ROSTER_FILTER_INVALID','Choose a valid account or registration status.')
  }
  const orders: Record<string,string> = {
    id_asc:'school_id ASC', id_desc:'school_id DESC', name_asc:'LOWER(student_name) ASC,school_id ASC',
    name_desc:'LOWER(student_name) DESC,school_id ASC', year_asc:"COALESCE(year_level,'') ASC,LOWER(student_name) ASC,school_id ASC",
    year_desc:"COALESCE(year_level,'') DESC,LOWER(student_name) ASC,school_id ASC",
  }
  const order = orders[text(filters.sort,30)] ?? orders.id_asc
  const where = ["STRPOS(LOWER(CONCAT_WS(' ',school_id,student_name,school_email)),LOWER(?))>0"]
  const values: unknown[] = [semesterId,semesterId,text(search,100)]
  if (program) { where.push("LOWER(COALESCE(program,''))=LOWER(?)"); values.push(program) }
  if (year) { where.push("LOWER(COALESCE(year_level,''))=LOWER(?)"); values.push(year) }
  if (registration) { where.push('registration_status=?'); values.push(registration) }
  if (account === 'Registered') where.push('account_id IS NOT NULL')
  else if (account === 'Not registered') where.push("registration_status='not_registered'")
  else if (account) { where.push('account_status=?'); values.push(account) }
  values.push((page-1)*50)
  // One statement retains totals even for an empty page and prevents count/list snapshot drift.
  const [result] = await q.execute<RowDataPacket[]>(`WITH students AS MATERIALIZED (
    SELECT r.*,m.closed_status,m.closed_auth_version IS NOT NULL AS deactivated_at_end,
      (r.account_id IS NOT NULL AND r.school_email IS NOT NULL AND LOWER(r.account_email) IS DISTINCT FROM LOWER(r.school_email)) AS email_mismatch,
      'Enrolled'::text AS enrollment_status
    FROM (${rosterAccountsSql(role)}) r LEFT JOIN enrollment_semester_members m
      ON m.semester_id=? AND m.account_id=r.account_id
  ), matches AS (SELECT * FROM students WHERE ${where.join(' AND ')}),
  visible AS (SELECT * FROM matches ORDER BY ${order} LIMIT 50 OFFSET ?)
  SELECT (SELECT COUNT(*) FROM students)::int AS total,
    (SELECT COUNT(*) FROM matches)::int AS filtered,
    (SELECT COUNT(*) FROM students WHERE registration_status='not_registered')::int AS unregistered,
    (SELECT COUNT(*) FROM students WHERE registration_status='registered_not_activated')::int AS pending,
    (SELECT COUNT(*) FROM students WHERE registration_status='activated')::int AS activated,
    (SELECT COUNT(*) FROM students WHERE registration_status IS NULL)::int AS inconsistent,
    COALESCE((SELECT json_agg(v ORDER BY ${order}) FROM (SELECT school_id,student_name,school_email,program,year_level,account_id,account_status,
      registration_status,enrollment_status,closed_status,deactivated_at_end,email_mismatch FROM visible) v),'[]'::json) AS rows,
    COALESCE((SELECT json_agg(p ORDER BY p) FROM (SELECT DISTINCT program p FROM students WHERE NULLIF(program,'') IS NOT NULL) options),'[]'::json) AS programs,
    COALESCE((SELECT json_agg(y ORDER BY y) FROM (SELECT DISTINCT year_level y FROM students WHERE NULLIF(year_level,'') IS NOT NULL) options),'[]'::json) AS years`, values)
  const data = result[0], totalImported = Number(data.total), filteredTotal = Number(data.filtered)
  return { rows: data.rows as RowDataPacket[], more: page*50<filteredTotal, page, pageSize:50,
    totalPages:Math.ceil(filteredTotal/50), totalImported, filteredTotal,
    counts:{totalImported,filteredTotal,unregistered:Number(data.unregistered),registeredNotActivated:Number(data.pending),activated:Number(data.activated),inconsistent:Number(data.inconsistent)},
    filterOptions:{programs:data.programs as string[],yearLevels:data.years as string[],departments:role==='Faculty'?data.programs as string[]:[]} }
}
