import type { Pool, RowDataPacket } from '../../config/db.js'
import { db } from '../../config/db.js'
import { HttpError } from '../../core/http-error.ts'
import { sendSchoolActivationConfirmation, sendSchoolEmail } from './school-email.sender.ts'

export async function resendActivationConfirmation(accountId: number, database: Pick<Pool,'execute'> = db, send = sendSchoolEmail) {
  const [rows] = await database.execute<RowDataPacket[]>(`SELECT u.email FROM accounts a JOIN users u ON u.user_id=a.user_id
    WHERE a.account_id=? AND a.role IN ('Student','Faculty') AND a.account_status='Active' AND u.account_status='Active'`,[accountId])
  if (!rows[0]?.email) throw new HttpError(404,'ACTIVATION_ACCOUNT_UNAVAILABLE','An active Student or Faculty account is required.')
  return {confirmationEmail:await sendSchoolActivationConfirmation(String(rows[0].email),send)}
}
