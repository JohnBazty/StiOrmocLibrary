import { assertShelfCapacity, lockShelfCapacity } from '../catalog/shelf-capacity.service.ts'
import { lockCategoryShelf, reserveBarcodeSequence } from '../catalog/bulk-book.repository.ts'
import { HttpError } from '../../core/http-error.ts'
import type { PhysicalCopyMutationTransaction } from './physical-copy-mutation.middleware.ts'
import type { Pool, ResultSetHeader, RowDataPacket } from '../../config/db.js'
import { db } from '../../config/db.js'
import type { InventoryRequestActor } from './inventory-actor.ts'

const BRANCH_PREFIX = 'STIORMOC'
const ACTIVE_COPY_STATUSES = new Set(['Borrowed', 'Overdue', 'Pending', 'Reserved'])
const VALID_CONDITIONS = new Set(['Good', 'Damaged', 'Lost'])

function archiveReason(value: unknown) {
  const reason = typeof value === 'string' ? value.trim().replace(/\s+/g, ' ') : ''
  if (!reason) {
    throw new HttpError(422, 'ARCHIVE_REASON_REQUIRED', 'Provide a reason for archiving this physical copy.')
  }
  if (reason.length > 255) {
    throw new HttpError(422, 'ARCHIVE_REASON_TOO_LONG', 'Archive reason must not exceed 255 characters.')
  }
  return reason
}

export async function archivePhysicalCopy(
  transaction: PhysicalCopyMutationTransaction,
  reasonValue: unknown,
  actor: InventoryRequestActor,
) {
  const reason = archiveReason(reasonValue)
  const { copy, connection } = transaction

  await connection.execute(
    `UPDATE physical_copies
        SET lifecycle_status = 'Archived',
            availability_status = 'Archived',
            archived_at = NOW(),
            archive_reason = ?,
            row_version = row_version + 1,
            updated_at = NOW()
      WHERE physical_copy_id = ?`,
    [reason, copy.physical_copy_id],
  )

  if (copy.material_id !== null) {
    await connection.execute(
      "UPDATE materials SET availability_status = 'Unavailable', updated_at = NOW() WHERE material_id = ?",
      [copy.material_id],
    )
  }
  await connection.execute(
    `INSERT INTO inventory_audit_events
      (physical_copy_id, barcode_snapshot, event_type, previous_availability, new_availability,
       action_reason, verified_by_user_id, verified_by_label)
     VALUES (?, ?, 'Archived', ?, 'Archived', ?, ?, ?)`,
    [copy.physical_copy_id, copy.barcode, copy.availability_status, reason, actor.userId, actor.label],
  )

  return {
    physicalCopyId: copy.physical_copy_id,
    accessionNumber: copy.accession_number,
    lifecycleStatus: 'Archived',
    reason,
  }
}

export async function deletePhysicalCopy(
  transaction: PhysicalCopyMutationTransaction,
  actor: InventoryRequestActor,
) {
  const { copy, connection } = transaction

  if (copy.condition_status !== 'Lost') {
    throw new HttpError(
      422,
      'PHYSICAL_COPY_NOT_LOST',
      `Copy ${copy.accession_number} must be marked Lost before it can be removed from inventory.`,
      {
        physicalCopyId: copy.physical_copy_id,
        accessionNumber: copy.accession_number,
        conditionStatus: copy.condition_status,
      },
    )
  }

  const [historyRows] = await connection.execute(
    `SELECT transaction_id
       FROM borrow_transactions
      WHERE material_id = ?
      LIMIT 1
      FOR UPDATE`,
    [copy.circulation_material_id],
  )

  const [reservationRows] = await connection.execute(
    `SELECT reservation_id FROM reservations
      WHERE accession_id = ? OR material_id = ? LIMIT 1 FOR UPDATE`,
    [copy.circulation_material_id, copy.circulation_material_id],
  )
  const [auditRows] = await connection.execute(
    `SELECT inventory_audit_event_id FROM inventory_audit_events
      WHERE physical_copy_id = ? LIMIT 1 FOR UPDATE`,
    [copy.physical_copy_id],
  )

  if (
    (Array.isArray(historyRows) && historyRows.length > 0)
    || (Array.isArray(reservationRows) && reservationRows.length > 0)
    || (Array.isArray(auditRows) && auditRows.length > 0)
  ) {
    throw new HttpError(
      422,
      'PHYSICAL_COPY_REQUIRES_ARCHIVE',
      `Copy ${copy.accession_number} has inventory or circulation history and must be archived instead of deleted.`,
      {
        physicalCopyId: copy.physical_copy_id,
        materialId: copy.material_id,
        accessionNumber: copy.accession_number,
        canArchive: true,
      },
    )
  }

  await connection.execute(
    `INSERT INTO inventory_audit_events
      (physical_copy_id, barcode_snapshot, event_type, previous_availability, new_availability,
       action_reason, verified_by_user_id, verified_by_label)
     VALUES (?, ?, 'Deleted', ?, NULL, 'Permanent deletion of never-used inventory row', ?, ?)`,
    [copy.physical_copy_id, copy.barcode, copy.availability_status, actor.userId, actor.label],
  )

  await connection.execute(
    'DELETE FROM physical_copies WHERE physical_copy_id = ?',
    [copy.physical_copy_id],
  )
  if (copy.material_id !== null) {
    await connection.execute('DELETE FROM materials WHERE material_id = ?', [copy.material_id])
  }

  return {
    physicalCopyId: copy.physical_copy_id,
    accessionNumber: copy.accession_number,
    deleted: true,
  }
}

/** Updates shelf metadata. Condition and availability use audited endpoints. */
export async function updatePhysicalCopy(database: Pool = db, copyIdValue: unknown, bodyValue: unknown) {
  const copyId = Number(copyIdValue)
  if (!Number.isSafeInteger(copyId) || copyId < 1) throw new HttpError(422, 'INVALID_PHYSICAL_COPY_ID', 'Physical copy ID must be a positive integer.')
  const body = bodyValue && typeof bodyValue === 'object' ? bodyValue as Record<string, unknown> : {}
  const shelfLocation = typeof body.shelfLocation === 'string' ? body.shelfLocation.trim() : undefined
  const conditionStatus = typeof body.conditionStatus === 'string' ? body.conditionStatus.trim() : undefined
  const availabilityStatus = typeof body.availabilityStatus === 'string' ? body.availabilityStatus.trim() : undefined
  if (conditionStatus !== undefined || availabilityStatus !== undefined) {
    throw new HttpError(
      422,
      'AUDITED_INVENTORY_MUTATION_REQUIRED',
      'Use /api/inventory/copies/condition or /api/inventory/copies/availability for audited state changes.',
    )
  }
  if (shelfLocation === undefined && body.locationId === undefined) {
    throw new HttpError(422, 'PHYSICAL_COPY_UPDATE_EMPTY', 'Provide a shelf location to update.')
  }
  if (shelfLocation !== undefined && (!shelfLocation || shelfLocation.length > 100)) throw new HttpError(422, 'SHELF_LOCATION_INVALID', 'Shelf location is required and must not exceed 100 characters.')

  const connection = await database.getConnection()
  try {
    await connection.beginTransaction()
    await lockShelfCapacity(connection)
    const [copyRows] = await connection.execute<RowDataPacket[]>(
      `SELECT pc.physical_copy_id, pc.material_id, pc.title_id, pc.shelf_location, pc.shelf_column, pc.shelf_row, pc.lifecycle_status, pc.availability_status,t.lifecycle_status AS title_lifecycle_status
         FROM physical_copies pc JOIN titles t ON t.title_id=pc.title_id WHERE pc.physical_copy_id = ? LIMIT 1 FOR UPDATE OF pc,t`, [copyId],
    )
    const copy = copyRows[0]
    if (!copy) throw new HttpError(404, 'PHYSICAL_COPY_NOT_FOUND', 'The requested physical copy does not exist.')
    if (copy.lifecycle_status !== 'Active' || copy.title_lifecycle_status !== 'Active') throw new HttpError(422, 'PHYSICAL_COPY_ARCHIVED', 'Restore the physical copy before editing it.')

    const placement = await assertShelfCapacity(connection, {
      locationId: body.locationId, shelfLocation,
      shelfColumn: body.shelfColumn ?? (shelfLocation === copy.shelf_location ? copy.shelf_column : 1),
      shelfRow: body.shelfRow ?? (shelfLocation === copy.shelf_location ? copy.shelf_row : 1),
    }, 1, { bookCopyIds: [copyId] })
    await connection.execute(
      `UPDATE physical_copies SET shelf_location = ?, shelf_column = ?, shelf_row = ?, row_version = row_version + 1, updated_at = NOW()
        WHERE physical_copy_id = ?`, [placement.shelfLocation, placement.shelfColumn, placement.shelfRow, copyId],
    )
    if (copy.material_id !== null) await connection.execute('UPDATE materials SET shelf_location = ?, updated_at = NOW() WHERE material_id = ?', [placement.shelfLocation, copy.material_id])
    await connection.commit()
    return { physicalCopyId: copyId, updated: true }
  } catch (error) {
    await connection.rollback()
    throw error
  } finally { connection.release() }
}

function parseCopyIds(raw: unknown): number[] {
  if (!Array.isArray(raw) || raw.length === 0) {
    throw new HttpError(422, 'COPY_IDS_REQUIRED', 'Select at least one physical copy.')
  }
  if (raw.length > 100) {
    throw new HttpError(422, 'TOO_MANY_COPY_IDS', 'Update or remove at most 100 physical copies at a time.')
  }
  const unique = new Set<number>()
  for (const item of raw) {
    const id = Number(item)
    if (!Number.isSafeInteger(id) || id < 1) {
      throw new HttpError(422, 'INVALID_PHYSICAL_COPY_ID', 'Every physical copy ID must be a positive integer.')
    }
    unique.add(id)
  }
  return [...unique]
}

export async function addCopiesToTitle(
  database: Pool = db,
  titleIdValue: unknown,
  bodyValue: unknown,
  clock: () => Date = () => new Date(),
) {
  const titleId = Number(titleIdValue)
  if (!Number.isSafeInteger(titleId) || titleId < 1) {
    throw new HttpError(422, 'INVALID_TITLE_ID', 'Title ID must be a positive integer.')
  }
  const body = bodyValue && typeof bodyValue === 'object' ? bodyValue as Record<string, unknown> : {}
  const quantity = Number(body.quantity)
  if (!Number.isSafeInteger(quantity) || quantity < 1 || quantity > 100) {
    throw new HttpError(422, 'INVALID_QUANTITY', 'Enter a whole number of copies between 1 and 100.')
  }

  const connection = await database.getConnection()
  try {
    await connection.beginTransaction()
    await lockShelfCapacity(connection)
    const [titleRows] = await connection.execute<RowDataPacket[]>(
      `SELECT t.title_id, t.category_id, t.record_type, t.title, t.isbn, t.publication_year, t.lifecycle_status,
              (SELECT a.author_name FROM authors a WHERE a.title_id = t.title_id ORDER BY a.author_order, a.author_id LIMIT 1) AS author_name
         FROM titles t
        WHERE t.title_id = ?
        LIMIT 1 FOR UPDATE`,
      [titleId],
    )
    const title = titleRows[0]
    if (!title) throw new HttpError(404, 'TITLE_NOT_FOUND', 'The requested catalog title does not exist.')
    if (title.lifecycle_status !== 'Active') {
      throw new HttpError(409, 'CATALOG_TITLE_ARCHIVED', 'Restore this archived title before adding copies.')
    }
    if (title.record_type !== 'Book') {
      throw new HttpError(422, 'UNSUPPORTED_RECORD_TYPE', 'Incremental copy creation is supported for book titles.')
    }

    let shelfLocation = 'Unassigned'
    let shelfColumn = 1
    let shelfRow = 1
    const hasExplicitPlacement = body.locationId !== undefined || (typeof body.shelfLocation === 'string' && body.shelfLocation.trim().length > 0)
    if (hasExplicitPlacement) {
      const placement = await assertShelfCapacity(connection, {
        locationId: body.locationId,
        shelfLocation: typeof body.shelfLocation === 'string' ? body.shelfLocation.trim() : undefined,
        shelfColumn: body.shelfColumn ?? 1,
        shelfRow: body.shelfRow ?? 1,
      }, quantity)
      shelfLocation = placement.shelfLocation
      shelfColumn = placement.shelfColumn
      shelfRow = placement.shelfRow
    } else if (title.category_id) {
      const category = await lockCategoryShelf(connection, Number(title.category_id))
      if (category?.shelfId) {
        const placement = await assertShelfCapacity(connection, {
          locationId: category.shelfId,
          shelfLocation: category.shelfLocation,
          shelfColumn: category.shelfColumn,
          shelfRow: category.shelfRow,
        }, quantity)
        shelfLocation = placement.shelfLocation
        shelfColumn = placement.shelfColumn
        shelfRow = placement.shelfRow
      }
    }

    const year = clock().getFullYear()
    const firstSequence = await reserveBarcodeSequence(connection, year, quantity)
    const copies: Array<{ physicalCopyId: number; materialId: number; accessionNumber: string; barcode: string; shelfLocation: string }> = []
    for (let offset = 0; offset < quantity; offset += 1) {
      const serial = String(firstSequence + offset).padStart(6, '0')
      const barcode = `${BRANCH_PREFIX}${year}${serial}`
      const accessionNumber = `STI-ACC-${year}-${serial}`
      const [material] = await connection.execute<ResultSetHeader>(
        `INSERT INTO materials
           (category_id, barcode, title, author, isbn, publication_year, shelf_location,
            material_type, availability_status, date_added)
         VALUES (?, ?, ?, ?, ?, ?, ?, 'Book', 'Available', NOW())`,
        [title.category_id, barcode, title.title, title.author_name ?? 'Unknown author', title.isbn ?? null, title.publication_year ?? null, shelfLocation],
      )
      const [physicalCopy] = await connection.execute<ResultSetHeader>(
        `INSERT INTO physical_copies
           (title_id, material_id, barcode, qr_code_data, accession_number, shelf_location, shelf_column, shelf_row,
            condition_status, availability_status, lifecycle_status, created_at)
         VALUES (?, ?, ?, NULL, ?, ?, ?, ?, 'Good', 'Available', 'Active', NOW())`,
        [titleId, material.insertId, barcode, accessionNumber, shelfLocation, shelfColumn, shelfRow],
      )
      copies.push({
        physicalCopyId: Number(physicalCopy.insertId),
        materialId: Number(material.insertId),
        accessionNumber,
        barcode,
        shelfLocation,
      })
    }

    await connection.commit()
    return { titleId, addedCount: copies.length, copies }
  } catch (error) {
    await connection.rollback()
    throw error
  } finally {
    connection.release()
  }
}

export async function bulkUpdatePhysicalCopies(database: Pool = db, bodyValue: unknown) {
  const body = bodyValue && typeof bodyValue === 'object' ? bodyValue as Record<string, unknown> : {}
  const copyIds = parseCopyIds(body.copyIds)
  const conditionStatus = typeof body.conditionStatus === 'string' && body.conditionStatus.trim() ? body.conditionStatus.trim() : undefined
  if (conditionStatus !== undefined && !VALID_CONDITIONS.has(conditionStatus)) {
    throw new HttpError(422, 'INVALID_CONDITION_STATUS', 'Condition must be Good, Damaged, or Lost.')
  }
  const hasPlacement = body.locationId !== undefined || (typeof body.shelfLocation === 'string' && body.shelfLocation.trim().length > 0)
  if (!hasPlacement && conditionStatus === undefined) {
    throw new HttpError(422, 'BULK_UPDATE_EMPTY', 'Provide a shelf placement or condition status to update.')
  }

  const connection = await database.getConnection()
  try {
    await connection.beginTransaction()
    await lockShelfCapacity(connection)
    const placeholders = copyIds.map(() => '?').join(', ')
    const [rows] = await connection.execute<RowDataPacket[]>(
      `SELECT physical_copy_id, material_id, accession_number, lifecycle_status, availability_status
         FROM physical_copies
        WHERE physical_copy_id IN (${placeholders})
        FOR UPDATE`,
      copyIds,
    )
    if (rows.length !== copyIds.length) {
      throw new HttpError(404, 'PHYSICAL_COPY_NOT_FOUND', 'One or more selected physical copies no longer exist.')
    }
    const archived = rows.filter((row) => row.lifecycle_status !== 'Active')
    if (archived.length) {
      throw new HttpError(422, 'PHYSICAL_COPY_ARCHIVED', `Restore archived copies (${archived.map((r) => r.accession_number).join(', ')}) before editing them.`)
    }
    if (conditionStatus === 'Lost') {
      const activeLoans = rows.filter((row) => ACTIVE_COPY_STATUSES.has(String(row.availability_status)))
      if (activeLoans.length) {
        throw new HttpError(422, 'ACTIVE_CIRCULATION_LOCK', `Cannot mark copies in active circulation as Lost: ${activeLoans.map((r) => r.accession_number).join(', ')}.`)
      }
    }

    let placement: { shelfLocation: string; shelfColumn: number; shelfRow: number } | null = null
    if (hasPlacement) {
      placement = await assertShelfCapacity(connection, {
        locationId: body.locationId,
        shelfLocation: typeof body.shelfLocation === 'string' ? body.shelfLocation.trim() : undefined,
        shelfColumn: body.shelfColumn ?? 1,
        shelfRow: body.shelfRow ?? 1,
      }, copyIds.length, { bookCopyIds: copyIds })
    }

    for (const row of rows) {
      if (placement && conditionStatus) {
        await connection.execute(
          `UPDATE physical_copies
              SET shelf_location = ?, shelf_column = ?, shelf_row = ?, condition_status = ?, row_version = row_version + 1, updated_at = NOW()
            WHERE physical_copy_id = ?`,
          [placement.shelfLocation, placement.shelfColumn, placement.shelfRow, conditionStatus, row.physical_copy_id],
        )
      } else if (placement) {
        await connection.execute(
          `UPDATE physical_copies
              SET shelf_location = ?, shelf_column = ?, shelf_row = ?, row_version = row_version + 1, updated_at = NOW()
            WHERE physical_copy_id = ?`,
          [placement.shelfLocation, placement.shelfColumn, placement.shelfRow, row.physical_copy_id],
        )
      } else if (conditionStatus) {
        await connection.execute(
          `UPDATE physical_copies
              SET condition_status = ?, row_version = row_version + 1, updated_at = NOW()
            WHERE physical_copy_id = ?`,
          [conditionStatus, row.physical_copy_id],
        )
      }
      if (placement && row.material_id !== null) {
        await connection.execute(
          'UPDATE materials SET shelf_location = ?, updated_at = NOW() WHERE material_id = ?',
          [placement.shelfLocation, row.material_id],
        )
      }
    }

    await connection.commit()
    return { updatedCount: rows.length, copyIds }
  } catch (error) {
    await connection.rollback()
    throw error
  } finally {
    connection.release()
  }
}

export async function bulkRemovePhysicalCopies(
  database: Pool = db,
  bodyValue: unknown,
  actor: InventoryRequestActor,
) {
  const body = bodyValue && typeof bodyValue === 'object' ? bodyValue as Record<string, unknown> : {}
  const copyIds = parseCopyIds(body.copyIds)
  const reason = typeof body.reason === 'string' && body.reason.trim()
    ? body.reason.trim().replace(/\s+/g, ' ').slice(0, 255)
    : 'Removed via post-save copy inventory management'

  const connection = await database.getConnection()
  try {
    await connection.beginTransaction()
    const placeholders = copyIds.map(() => '?').join(', ')
    const [rows] = await connection.execute<RowDataPacket[]>(
      `SELECT physical_copy_id, material_id, barcode, accession_number, availability_status, lifecycle_status
         FROM physical_copies
        WHERE physical_copy_id IN (${placeholders})
        FOR UPDATE`,
      copyIds,
    )
    if (rows.length !== copyIds.length) {
      throw new HttpError(404, 'PHYSICAL_COPY_NOT_FOUND', 'One or more selected physical copies no longer exist.')
    }

    const lockedAccessions: string[] = []
    for (const row of rows) {
      if (ACTIVE_COPY_STATUSES.has(String(row.availability_status))) {
        lockedAccessions.push(String(row.accession_number))
        continue
      }
      const circulationId = row.material_id ?? row.physical_copy_id
      const [activeLoans] = await connection.execute<RowDataPacket[]>(
        `SELECT transaction_id FROM borrow_transactions
          WHERE material_id = ? AND transaction_status IN ('Pending', 'Borrowed', 'Overdue')
          LIMIT 1`,
        [circulationId],
      )
      if (activeLoans.length > 0) {
        lockedAccessions.push(String(row.accession_number))
        continue
      }
      const [activeReservations] = await connection.execute<RowDataPacket[]>(
        `SELECT reservation_id FROM reservations
          WHERE (accession_id = ? OR material_id = ?) AND reservation_status IN ('Pending', 'Ready', 'Active', 'Queued')
          LIMIT 1`,
        [circulationId, circulationId],
      )
      if (activeReservations.length > 0) {
        lockedAccessions.push(String(row.accession_number))
      }
    }

    if (lockedAccessions.length > 0) {
      throw new HttpError(
        422,
        'ACTIVE_CIRCULATION_LOCK',
        `Cannot remove copies currently borrowed, overdue, or reserved: ${lockedAccessions.join(', ')}. Return or cancel those transactions first.`,
        { lockedAccessions },
      )
    }

    const deletedIds: number[] = []
    const archivedIds: number[] = []

    for (const row of rows) {
      const copyId = Number(row.physical_copy_id)
      const circulationId = row.material_id ?? copyId
      const [loanHistory] = await connection.execute<RowDataPacket[]>(
        'SELECT transaction_id FROM borrow_transactions WHERE material_id = ? LIMIT 1',
        [circulationId],
      )
      const [reservationHistory] = await connection.execute<RowDataPacket[]>(
        'SELECT reservation_id FROM reservations WHERE accession_id = ? OR material_id = ? LIMIT 1',
        [circulationId, circulationId],
      )
      const [auditHistory] = await connection.execute<RowDataPacket[]>(
        'SELECT inventory_audit_event_id FROM inventory_audit_events WHERE physical_copy_id = ? LIMIT 1',
        [copyId],
      )
      const hasHistory = loanHistory.length > 0 || reservationHistory.length > 0 || auditHistory.length > 0

      if (hasHistory) {
        await connection.execute(
          `UPDATE physical_copies
              SET lifecycle_status = 'Archived',
                  availability_status = 'Archived',
                  archived_at = NOW(),
                  archive_reason = ?,
                  row_version = row_version + 1,
                  updated_at = NOW()
            WHERE physical_copy_id = ?`,
          [reason, copyId],
        )
        if (row.material_id !== null) {
          await connection.execute(
            "UPDATE materials SET availability_status = 'Unavailable', updated_at = NOW() WHERE material_id = ?",
            [row.material_id],
          )
        }
        await connection.execute(
          `INSERT INTO inventory_audit_events
            (physical_copy_id, barcode_snapshot, event_type, previous_availability, new_availability,
             action_reason, verified_by_user_id, verified_by_label)
           VALUES (?, ?, 'Archived', ?, 'Archived', ?, ?, ?)`,
          [copyId, row.barcode, row.availability_status, reason, actor.userId, actor.label],
        )
        archivedIds.push(copyId)
      } else {
        await connection.execute(
          `INSERT INTO inventory_audit_events
            (physical_copy_id, barcode_snapshot, event_type, previous_availability, new_availability,
             action_reason, verified_by_user_id, verified_by_label)
           VALUES (?, ?, 'Deleted', ?, NULL, ?, ?, ?)`,
          [copyId, row.barcode, row.availability_status, reason, actor.userId, actor.label],
        )
        await connection.execute('DELETE FROM physical_copies WHERE physical_copy_id = ?', [copyId])
        if (row.material_id !== null) {
          await connection.execute('DELETE FROM materials WHERE material_id = ?', [row.material_id])
        }
        deletedIds.push(copyId)
      }
    }

    await connection.commit()
    return {
      deletedIds,
      archivedIds,
      deletedCount: deletedIds.length,
      archivedCount: archivedIds.length,
    }
  } catch (error) {
    await connection.rollback()
    throw error
  } finally {
    connection.release()
  }
}

export async function updateTitleBorrowLimit(database: Pool = db, titleIdValue: unknown, bodyValue: unknown) {
  const titleId = Number(titleIdValue)
  if (!Number.isSafeInteger(titleId) || titleId < 1) {
    throw new HttpError(422, 'INVALID_TITLE_ID', 'Title ID must be a positive integer.')
  }
  const body = bodyValue && typeof bodyValue === 'object' ? bodyValue as Record<string, unknown> : {}
  const raw = body.maxBorrowableCopies
  let limit: number | null = null
  if (raw !== null && raw !== undefined && raw !== '') {
    const parsed = Number(raw)
    if (!Number.isSafeInteger(parsed) || parsed < 1 || parsed > 500) {
      throw new HttpError(422, 'INVALID_BORROW_LIMIT', 'Borrowable copy limit must be a whole number from 1 to 500, or blank for unlimited.')
    }
    limit = parsed
  }
  const [result] = await database.execute<ResultSetHeader>(
    'UPDATE titles SET max_borrowable_copies = ?, updated_at = NOW() WHERE title_id = ?',
    [limit, titleId],
  )
  if (!result.affectedRows) throw new HttpError(404, 'TITLE_NOT_FOUND', 'The requested catalog title does not exist.')
  return { titleId, maxBorrowableCopies: limit }
}
