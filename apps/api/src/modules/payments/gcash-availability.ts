import { randomUUID } from 'node:crypto'
import { db, type Pool, type RowDataPacket } from '../../config/db.js'
import { requireLibraryActor } from '../../core/library-permissions.ts'
import { HttpError } from '../../core/http-error.ts'
import { MAX_PAYMENT_PROOF_BYTES, normalizePaymentProof, paymentProofStorage, type ProofStorage } from '../printing/payment-proof.storage.ts'
import { positiveId } from './payments.validation.ts'
import { parseOptionalMobile } from './gcash-reference.ts'

type Actor = { accountId?: number; role?: string }

const DEFAULT_ACCOUNT_NAME = 'STI College Ormoc Library'

function parseAccountName(value: unknown): string {
  const name = typeof value === 'string' ? value.trim() : ''
  if (name.length < 1 || name.length > 120 || /[\u0000-\u001f\u007f]/.test(name)) {
    throw new HttpError(422, 'GCASH_SETTINGS_INVALID', 'Enter an account name between 1 and 120 characters.')
  }
  return name
}

function parseInstructions(value: unknown): string | null {
  if (value === undefined || value === null) return null
  if (typeof value !== 'string') {
    throw new HttpError(422, 'GCASH_SETTINGS_INVALID', 'Enter plain-text instructions of up to 1000 characters.')
  }
  const trimmed = value.trim()
  if (!trimmed) return null
  if (trimmed.length > 1000 || /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(trimmed)) {
    throw new HttpError(422, 'GCASH_SETTINGS_INVALID', 'Enter plain-text instructions of up to 1000 characters.')
  }
  return trimmed
}

export function createGcashAvailability(pool: Pool = db, storage: ProofStorage = paymentProofStorage) {
  const get = async () => {
    const [rows] = await pool.execute<RowDataPacket[]>(
      `SELECT enabled, version, updated_at,
        COALESCE(to_jsonb(s)->>'account_name', '${DEFAULT_ACCOUNT_NAME}') AS account_name,
        to_jsonb(s)->>'mobile_number' AS mobile_number,
        to_jsonb(s)->>'qr_storage_key' AS qr_storage_key,
        to_jsonb(s)->>'qr_updated_at' AS qr_updated_at,
        to_jsonb(s)->>'instructions' AS instructions
       FROM gcash_payment_settings s WHERE s.singleton = TRUE`,
    )
    if (!rows[0]) throw new HttpError(503, 'GCASH_SETUP_UNAVAILABLE', 'Payment settings are unavailable. Contact the library.')
    const row = rows[0]
    return {
      enabled: row.enabled === true,
      version: Number(row.version),
      updated_at: row.updated_at,
      account_name: String(row.account_name || DEFAULT_ACCOUNT_NAME),
      mobile_number: row.mobile_number ? String(row.mobile_number) : null,
      has_qr_image: Boolean(row.qr_storage_key),
      qr_updated_at: row.qr_updated_at ?? null,
      instructions: row.instructions ? String(row.instructions) : null,
    }
  }

  return {
    get,
    async getReceiverConfig() {
      const config = await get()
      return {
        enabled: config.enabled,
        accountName: config.account_name,
        mobileNumber: config.mobile_number,
        hasQrImage: config.has_qr_image,
        qrUpdatedAt: config.qr_updated_at,
        instructions: config.instructions,
      }
    },
    async requireAvailable() {
      if (!(await get()).enabled) {
        throw new HttpError(409, 'GCASH_UNAVAILABLE', 'GCash payments are temporarily unavailable. You can still check an existing payment or pay at the library.')
      }
    },
    async save(actor: Actor, body: Record<string, unknown>) {
      const reason = String(body.reason ?? '').trim()
      const version = positiveId(body.version)
      if (typeof body.enabled !== 'boolean' || reason.length < 3 || reason.length > 1000) {
        throw new HttpError(422, 'GCASH_SETTINGS_INVALID', 'Choose availability and enter a short reason.')
      }
      const q = await pool.getConnection()
      try {
        await q.beginTransaction()
        await requireLibraryActor(q, positiveId(actor.accountId), 'library.manage')
        const [staff] = await q.execute<RowDataPacket[]>('SELECT user_id FROM accounts WHERE account_id=?', [actor.accountId])
        const [rows] = await q.execute<RowDataPacket[]>('SELECT version FROM gcash_payment_settings WHERE singleton=TRUE FOR UPDATE')
        if (Number(rows[0]?.version) !== version) {
          throw new HttpError(409, 'GCASH_SETTINGS_CHANGED', 'These settings changed. Refresh before saving.')
        }
        await q.execute('UPDATE gcash_payment_settings SET enabled=?,version=version+1,updated_by_user_id=?,updated_at=NOW() WHERE singleton=TRUE', [body.enabled, staff[0].user_id])
        await q.execute('INSERT INTO gcash_payment_setting_events(enabled,version,reason,actor_user_id) VALUES(?,?,?,?)', [body.enabled, version + 1, reason, staff[0].user_id])
        await q.commit()
        return get()
      } catch (error) {
        await q.rollback()
        throw error
      } finally {
        q.release()
      }
    },
    async updateConfig(actor: Actor, body: Record<string, unknown>) {
      const reason = String(body.reason ?? '').trim()
      const version = positiveId(body.version)
      if (typeof body.enabled !== 'boolean' || reason.length < 3 || reason.length > 1000) {
        throw new HttpError(422, 'GCASH_SETTINGS_INVALID', 'Choose availability and enter a short reason.')
      }
      const accountName = parseAccountName(body.account_name ?? body.accountName)
      const mobileNumber = parseOptionalMobile(body.mobile_number ?? body.mobileNumber)
      const instructions = parseInstructions(body.instructions)
      const q = await pool.getConnection()
      try {
        await q.beginTransaction()
        await requireLibraryActor(q, positiveId(actor.accountId), 'library.manage')
        const [staff] = await q.execute<RowDataPacket[]>('SELECT user_id FROM accounts WHERE account_id=?', [actor.accountId])
        const [rows] = await q.execute<RowDataPacket[]>('SELECT version FROM gcash_payment_settings WHERE singleton=TRUE FOR UPDATE')
        if (Number(rows[0]?.version) !== version) {
          throw new HttpError(409, 'GCASH_SETTINGS_CHANGED', 'These settings changed. Refresh before saving.')
        }
        await q.execute(
          `UPDATE gcash_payment_settings
           SET enabled=?, account_name=?, mobile_number=?, instructions=?, version=version+1, updated_by_user_id=?, updated_at=NOW()
           WHERE singleton=TRUE`,
          [body.enabled, accountName, mobileNumber, instructions, staff[0].user_id],
        )
        await q.execute(
          'INSERT INTO gcash_payment_setting_events(enabled,version,reason,actor_user_id) VALUES(?,?,?,?)',
          [body.enabled, version + 1, reason, staff[0].user_id],
        )
        await q.commit()
        return get()
      } catch (error) {
        await q.rollback()
        throw error
      } finally {
        q.release()
      }
    },
    async uploadQr(actor: Actor, file?: Express.Multer.File) {
      const image = await normalizePaymentProof(file)
      if (image.contents.length > MAX_PAYMENT_PROOF_BYTES) {
        throw new HttpError(422, 'PAYMENT_PROOF_TOO_LARGE', 'Use a smaller QR image (maximum 3 MB).')
      }
      const newKey = `payment-proofs/${randomUUID()}.png`
      let stored = false
      let previousKey: string | null = null
      const q = await pool.getConnection()
      try {
        await q.beginTransaction()
        await requireLibraryActor(q, positiveId(actor.accountId), 'library.manage')
        const [staff] = await q.execute<RowDataPacket[]>('SELECT user_id FROM accounts WHERE account_id=?', [actor.accountId])
        const [rows] = await q.execute<RowDataPacket[]>(
          'SELECT enabled, version, qr_storage_key FROM gcash_payment_settings WHERE singleton=TRUE FOR UPDATE',
        )
        if (!rows[0]) throw new HttpError(503, 'GCASH_SETUP_UNAVAILABLE', 'Payment settings are unavailable.')
        previousKey = rows[0].qr_storage_key ? String(rows[0].qr_storage_key) : null
        await storage.put(newKey, image.contents)
        stored = true
        const nextVersion = Number(rows[0].version) + 1
        await q.execute(
          `UPDATE gcash_payment_settings
           SET qr_storage_key=?, qr_updated_at=NOW(), version=?, updated_by_user_id=?, updated_at=NOW()
           WHERE singleton=TRUE`,
          [newKey, nextVersion, staff[0].user_id],
        )
        await q.execute(
          'INSERT INTO gcash_payment_setting_events(enabled,version,reason,actor_user_id) VALUES(?,?,?,?)',
          [rows[0].enabled === true, nextVersion, 'Updated library GCash QR image', staff[0].user_id],
        )
        await q.commit()
      } catch (error) {
        await q.rollback()
        if (stored) {
          await storage.remove(newKey).catch(() => {})
        }
        throw error
      } finally {
        q.release()
      }
      if (previousKey && previousKey !== newKey) {
        await storage.remove(previousKey).catch(() => {})
      }
      return get()
    },
    async readQr() {
      const [rows] = await pool.execute<RowDataPacket[]>(
        'SELECT qr_storage_key FROM gcash_payment_settings WHERE singleton=TRUE',
      )
      const key = rows[0]?.qr_storage_key ? String(rows[0].qr_storage_key) : null
      if (!key) throw new HttpError(404, 'GCASH_QR_NOT_CONFIGURED', 'The library GCash QR code is not configured yet.')
      return storage.read(key)
    },
  }
}

export const gcashAvailability = createGcashAvailability()
