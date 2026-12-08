import type { Pool, PoolConnection, RowDataPacket } from '../../config/db.js'
import { db } from '../../config/db.js'
import { HttpError } from '../../core/http-error.ts'
import { positiveId } from './clearance.validation.ts'

export type LostBookSettingsActor = { accountId?: number; role?: string }

export type LostBookPolicySnapshot = {
  allowReplaceCopy: boolean
  allowPayBookPrice: boolean
  requireSameTitleEdition: boolean
  replacementDeadlineDays: number | null
  allowSupplierQuotationFallback: boolean
  borrowerInstructions: string | null
}

export type LostBookSettings = LostBookPolicySnapshot & {
  version: number
  updatedAt: string | null
  updatedByName: string | null
}

export type LostBookPolicy = LostBookPolicySnapshot & {
  updatedAt: string | null
}

export type LostBookSettingEvent = {
  eventId: number
  version: number
  snapshot: LostBookPolicySnapshot
  reason: string
  actorName: string | null
  createdAt: string
}

export type AdminLostBookSettingsPayload = {
  settings: LostBookSettings
  history: LostBookSettingEvent[]
}

export const DEFAULT_LOST_BOOK_SETTINGS: LostBookSettings = {
  allowReplaceCopy: true,
  allowPayBookPrice: true,
  requireSameTitleEdition: true,
  replacementDeadlineDays: null,
  allowSupplierQuotationFallback: true,
  borrowerInstructions: null,
  version: 1,
  updatedAt: null,
  updatedByName: null,
}

function isMissingTableError(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false
  const err = error as { code?: string; message?: string }
  return err.code === '42P01' || Boolean(err.message && /relation "lost_book_settings" does not exist/i.test(err.message))
}

function toIsoString(value: unknown): string | null {
  if (!value) return null
  if (value instanceof Date) return value.toISOString()
  return String(value)
}

function mapSettingsRow(row: RowDataPacket | undefined): LostBookSettings {
  if (!row) return { ...DEFAULT_LOST_BOOK_SETTINGS }
  return {
    allowReplaceCopy: Boolean(row.allow_replace_copy),
    allowPayBookPrice: Boolean(row.allow_pay_book_price),
    requireSameTitleEdition: Boolean(row.require_same_title_edition),
    replacementDeadlineDays: row.replacement_deadline_days === null || row.replacement_deadline_days === undefined
      ? null
      : Number(row.replacement_deadline_days),
    allowSupplierQuotationFallback: Boolean(row.allow_supplier_quotation_fallback),
    borrowerInstructions: row.borrower_instructions === null || row.borrower_instructions === undefined
      ? null
      : String(row.borrower_instructions),
    version: Number(row.version ?? 1),
    updatedAt: toIsoString(row.updated_at),
    updatedByName: row.updated_by_name ? String(row.updated_by_name) : null,
  }
}

function mapEventRow(row: RowDataPacket): LostBookSettingEvent {
  const raw = typeof row.snapshot === 'string'
    ? (JSON.parse(row.snapshot) as Partial<LostBookPolicySnapshot>)
    : ((row.snapshot ?? {}) as Partial<LostBookPolicySnapshot>)
  return {
    eventId: Number(row.event_id),
    version: Number(row.version),
    snapshot: {
      allowReplaceCopy: Boolean(raw.allowReplaceCopy),
      allowPayBookPrice: Boolean(raw.allowPayBookPrice),
      requireSameTitleEdition: Boolean(raw.requireSameTitleEdition),
      replacementDeadlineDays: raw.replacementDeadlineDays === null || raw.replacementDeadlineDays === undefined
        ? null
        : Number(raw.replacementDeadlineDays),
      allowSupplierQuotationFallback: Boolean(raw.allowSupplierQuotationFallback),
      borrowerInstructions: raw.borrowerInstructions ? String(raw.borrowerInstructions) : null,
    },
    reason: String(row.reason ?? ''),
    actorName: row.actor_name ? String(row.actor_name) : null,
    createdAt: toIsoString(row.created_at) ?? new Date().toISOString(),
  }
}

export async function readLostBookSettings(executor: Pool | PoolConnection): Promise<LostBookSettings> {
  try {
    const [rows] = await executor.execute<RowDataPacket[]>(
      `SELECT s.allow_replace_copy, s.allow_pay_book_price, s.require_same_title_edition,
              s.replacement_deadline_days, s.allow_supplier_quotation_fallback, s.borrower_instructions,
              s.version, s.updated_at, u.full_name AS updated_by_name
         FROM lost_book_settings s
         LEFT JOIN users u ON u.user_id = s.updated_by_user_id
        WHERE s.singleton = TRUE
        LIMIT 1`,
    )
    return mapSettingsRow(rows[0])
  } catch (error) {
    if (isMissingTableError(error)) return { ...DEFAULT_LOST_BOOK_SETTINGS }
    throw error
  }
}

async function readSettingEvents(executor: Pool | PoolConnection): Promise<LostBookSettingEvent[]> {
  try {
    const [rows] = await executor.execute<RowDataPacket[]>(
      `SELECT e.event_id, e.version, e.snapshot, e.reason, e.created_at, u.full_name AS actor_name
         FROM lost_book_setting_events e
         LEFT JOIN users u ON u.user_id = e.actor_user_id
        ORDER BY e.version DESC, e.event_id DESC
        LIMIT 20`,
    )
    return rows.map(mapEventRow)
  } catch (error) {
    if (isMissingTableError(error)) return []
    throw error
  }
}

function requireLibrarian(actor: LostBookSettingsActor) {
  if (actor.role !== 'Librarian') {
    throw new HttpError(403, 'LOST_BOOK_SETTINGS_FORBIDDEN', 'Only Librarian accounts can manage lost-book rules.')
  }
}

function validateUpdateBody(body: unknown) {
  const input = body && typeof body === 'object' ? (body as Record<string, unknown>) : {}
  const allowReplaceCopy = input.allowReplaceCopy
  const allowPayBookPrice = input.allowPayBookPrice
  const requireSameTitleEdition = input.requireSameTitleEdition
  const allowSupplierQuotationFallback = input.allowSupplierQuotationFallback

  if (
    typeof allowReplaceCopy !== 'boolean'
    || typeof allowPayBookPrice !== 'boolean'
    || typeof requireSameTitleEdition !== 'boolean'
    || typeof allowSupplierQuotationFallback !== 'boolean'
  ) {
    throw new HttpError(422, 'LOST_BOOK_SETTINGS_INVALID', 'All lost-book rule toggles must be true or false.')
  }

  if (!allowReplaceCopy && !allowPayBookPrice) {
    throw new HttpError(
      422,
      'LOST_BOOK_OPTION_REQUIRED',
      'Keep at least one lost-book settlement option enabled.',
    )
  }

  const rawDeadline = input.replacementDeadlineDays
  let replacementDeadlineDays: number | null = null
  if (rawDeadline !== null && rawDeadline !== undefined && rawDeadline !== '') {
    const parsed = Number(rawDeadline)
    if (!Number.isInteger(parsed) || parsed < 1 || parsed > 90) {
      throw new HttpError(
        422,
        'LOST_BOOK_DEADLINE_INVALID',
        'Replacement deadline must be a whole number between 1 and 90 days, or left blank.',
      )
    }
    replacementDeadlineDays = parsed
  }

  const rawInstructions = input.borrowerInstructions
  let borrowerInstructions: string | null = null
  if (rawInstructions !== null && rawInstructions !== undefined) {
    if (typeof rawInstructions !== 'string') {
      throw new HttpError(422, 'LOST_BOOK_INSTRUCTIONS_INVALID', 'Borrower instructions must be plain text.')
    }
    const trimmed = rawInstructions.trim()
    if (trimmed.length > 1000) {
      throw new HttpError(
        422,
        'LOST_BOOK_INSTRUCTIONS_TOO_LONG',
        'Borrower instructions must be 1,000 characters or fewer.',
      )
    }
    borrowerInstructions = trimmed.length ? trimmed : null
  }

  const reason = typeof input.reason === 'string' ? input.reason.trim().replace(/\s+/g, ' ') : ''
  if (reason.length < 3 || reason.length > 1000) {
    throw new HttpError(
      422,
      'LOST_BOOK_REASON_REQUIRED',
      'Enter a brief reason for this change (3 to 1,000 characters).',
    )
  }

  const version = Number(input.version)
  if (!Number.isSafeInteger(version) || version < 1) {
    throw new HttpError(422, 'LOST_BOOK_VERSION_REQUIRED', 'A valid settings version is required.')
  }

  return {
    allowReplaceCopy,
    allowPayBookPrice,
    requireSameTitleEdition,
    replacementDeadlineDays,
    allowSupplierQuotationFallback,
    borrowerInstructions,
    reason,
    version,
  }
}

export function createLostBookSettingsService(database: Pool = db) {
  return {
    async getAdminSettings(actor: LostBookSettingsActor): Promise<AdminLostBookSettingsPayload> {
      requireLibrarian(actor)
      const [settings, history] = await Promise.all([
        readLostBookSettings(database),
        readSettingEvents(database),
      ])
      return { settings, history }
    },

    async updateAdminSettings(actor: LostBookSettingsActor, body: unknown): Promise<AdminLostBookSettingsPayload> {
      requireLibrarian(actor)
      const accountId = positiveId(actor.accountId, 'Account ID')
      const input = validateUpdateBody(body)
      const connection = await database.getConnection()
      try {
        await connection.beginTransaction()
        const [accountRows] = await connection.execute<RowDataPacket[]>(
          'SELECT user_id FROM accounts WHERE account_id = ? AND user_id IS NOT NULL LIMIT 1',
          [accountId],
        )
        const staffUserId = accountRows[0]?.user_id ? Number(accountRows[0].user_id) : null
        if (!staffUserId) {
          throw new HttpError(422, 'CLEARANCE_PROFILE_NOT_LINKED', 'This login account is not linked to a library profile.')
        }

        let [rows] = await connection.execute<RowDataPacket[]>(
          'SELECT version FROM lost_book_settings WHERE singleton = TRUE FOR UPDATE',
        )
        if (!rows[0]) {
          await connection.execute('INSERT INTO lost_book_settings(singleton) VALUES (TRUE) ON CONFLICT DO NOTHING')
          ;[rows] = await connection.execute<RowDataPacket[]>(
            'SELECT version FROM lost_book_settings WHERE singleton = TRUE FOR UPDATE',
          )
        }

        const currentVersion = Number(rows[0]?.version ?? 1)
        if (currentVersion !== input.version) {
          throw new HttpError(
            409,
            'LOST_BOOK_SETTINGS_CONFLICT',
            'Lost-book rules were updated by someone else. Refresh the page and try again.',
          )
        }

        const nextVersion = currentVersion + 1
        await connection.execute(
          `UPDATE lost_book_settings
              SET allow_replace_copy = ?,
                  allow_pay_book_price = ?,
                  require_same_title_edition = ?,
                  replacement_deadline_days = ?,
                  allow_supplier_quotation_fallback = ?,
                  borrower_instructions = ?,
                  version = ?,
                  updated_by_user_id = ?,
                  updated_at = NOW()
            WHERE singleton = TRUE`,
          [
            input.allowReplaceCopy,
            input.allowPayBookPrice,
            input.requireSameTitleEdition,
            input.replacementDeadlineDays,
            input.allowSupplierQuotationFallback,
            input.borrowerInstructions,
            nextVersion,
            staffUserId,
          ],
        )

        const snapshot: LostBookPolicySnapshot = {
          allowReplaceCopy: input.allowReplaceCopy,
          allowPayBookPrice: input.allowPayBookPrice,
          requireSameTitleEdition: input.requireSameTitleEdition,
          replacementDeadlineDays: input.replacementDeadlineDays,
          allowSupplierQuotationFallback: input.allowSupplierQuotationFallback,
          borrowerInstructions: input.borrowerInstructions,
        }

        await connection.execute(
          `INSERT INTO lost_book_setting_events(version, snapshot, reason, actor_user_id)
           VALUES (?, ?::jsonb, ?, ?)`,
          [nextVersion, JSON.stringify(snapshot), input.reason, staffUserId],
        )

        const settings = await readLostBookSettings(connection)
        const history = await readSettingEvents(connection)
        await connection.commit()
        return { settings, history }
      } catch (error) {
        await connection.rollback()
        throw error
      } finally {
        connection.release()
      }
    },

    async getBorrowerPolicy(actor: LostBookSettingsActor): Promise<LostBookPolicy> {
      if (!['Student', 'Faculty', 'Librarian', 'Staff', 'Admin'].includes(String(actor.role))) {
        throw new HttpError(403, 'LOST_BOOK_POLICY_FORBIDDEN', 'Sign in to view lost-book rules.')
      }
      const settings = await readLostBookSettings(database)
      return {
        allowReplaceCopy: settings.allowReplaceCopy,
        allowPayBookPrice: settings.allowPayBookPrice,
        requireSameTitleEdition: settings.requireSameTitleEdition,
        replacementDeadlineDays: settings.replacementDeadlineDays,
        allowSupplierQuotationFallback: settings.allowSupplierQuotationFallback,
        borrowerInstructions: settings.borrowerInstructions,
        updatedAt: settings.updatedAt,
      }
    },
  }
}

export const lostBookSettingsService = createLostBookSettingsService()
