import { assertShelfCapacity, lockShelfCapacity } from './shelf-capacity.service.ts'
import type { Pool } from '../../config/db.js'
import { db } from '../../config/db.js'
import { HttpError } from '../../core/http-error.ts'
import { renderBookBarcodeLabel, type TrackingPayload } from './book-label.renderer.ts'
import { createBulkBookTitle, ensureBookLocationExists, insertGeneratedBookCopy, lockBookTitleByIsbn, lockCategoryShelf, reserveBarcodeSequence, updateBookCover } from './bulk-book.repository.ts'
import { validateBulkBookInput } from './bulk-book.validation.ts'
import { removeStoredCover, storeCoverImage } from './cover-image.storage.ts'
import { assignDeweyCopies, deweyService } from './dewey.service.ts'

const BRANCH_PREFIX = 'STIORMOC'

function duplicateEntry(error: unknown) {
  const code = (error as { code?: string } | null)?.code
  return code === 'ER_DUP_ENTRY' || code === '23505'
}

function identity(value: string) {
  return value.trim().replace(/\s+/g, ' ').toLocaleLowerCase('en-US')
}

export function createBulkBookService(database: Pool = db, clock: () => Date = () => new Date(), labelRenderer: (payload: TrackingPayload) => Promise<{ barcodeImageData: string }> = renderBookBarcodeLabel) {
  return {
    async addBulk(body: unknown, actorAccountId: number | null = null) {
      const validated = validateBulkBookInput(body)
      const dewey = await deweyService.prepare((body as Record<string, unknown>)?.dewey, validated.isbn ?? '')
      const connection = await database.getConnection()
      let storedCoverPath: string | null = null
      try {
        await connection.beginTransaction()
        await lockShelfCapacity(connection)
        const category = await lockCategoryShelf(connection, validated.categoryId)
        if (!category) throw new HttpError(422, 'CATEGORY_NOT_FOUND', 'The selected category does not exist.', { category_id: validated.categoryId })
        {
          if (!await ensureBookLocationExists(connection,validated.shelfLocation)) throw new HttpError(422,'BOOK_LOCATION_NOT_MANAGED','Choose an active location from Maintenance.')
        }
        const sameShelf = validated.shelfLocation === category.shelfLocation
        const placement = await assertShelfCapacity(connection, {
          ...validated,
          shelfColumn: validated.shelfColumn ?? (sameShelf ? category.shelfColumn : 1),
          shelfRow: validated.shelfRow ?? (sameShelf ? category.shelfRow : 1),
        }, validated.numberOfCopies)
        const input = { ...validated, ...placement }
        const existingTitle = input.isbn ? await lockBookTitleByIsbn(connection, input.isbn) : null
        if (existingTitle?.lifecycleStatus === 'Archived') throw new HttpError(409, 'CATALOG_TITLE_ARCHIVED', 'Restore this archived book title before adding more copies.')
        if (existingTitle && (
          identity(existingTitle.title) !== identity(input.title)
          || identity(existingTitle.author) !== identity(input.author)
          || existingTitle.categoryId !== input.categoryId
        )) {
          throw new HttpError(422, 'ISBN_CATALOG_CONFLICT',
            `ISBN ${input.isbn} is already assigned to “${existingTitle.title}” by ${existingTitle.author}. Use that book's existing title and category, or enter the correct unique ISBN.`,
            { errors: { isbn: 'This ISBN belongs to a different catalog record.' }, existingTitle })
        }
        let titleId = existingTitle?.titleId ?? null
        const createdTitle = titleId === null
        storedCoverPath = await storeCoverImage(input.coverImageData)
        if (titleId === null) titleId = await createBulkBookTitle(connection, input, storedCoverPath)
        else if (storedCoverPath) await updateBookCover(connection, titleId, storedCoverPath)
        if (input.abstract) {
          await connection.execute(
            `INSERT INTO catalog_title_details (title_id, synopsis, updated_at)
             VALUES (?, ?, NOW())
             ON CONFLICT (title_id) DO UPDATE SET synopsis = COALESCE(NULLIF(catalog_title_details.synopsis, ''), EXCLUDED.synopsis), updated_at = NOW()`,
            [titleId, input.abstract],
          )
        }

        const year = clock().getFullYear()
        const firstSequence = await reserveBarcodeSequence(connection, year, input.numberOfCopies)
        const copies = []
        for (let offset = 0; offset < input.numberOfCopies; offset += 1) {
          const serial = String(firstSequence + offset).padStart(6, '0')
          const barcode = `${BRANCH_PREFIX}${year}${serial}`
          const accessionNumber = `STI-ACC-${year}-${serial}`
          const rendered = await labelRenderer({ title_id: titleId, barcode, accession_number: accessionNumber })
          // Book labels are barcode only: no QR code is generated or stored for new copies.
          const inserted = await insertGeneratedBookCopy(connection, input, titleId, { barcode, accessionNumber, qrCodeData: null })
          copies.push({
            ...inserted, titleId, title: input.title, author: input.author, isbn: input.isbn,
            shelfLocation: input.shelfLocation, accessionNumber, barcode,
            barcodeImageData: rendered.barcodeImageData,
          })
        }
        await assignDeweyCopies(connection, dewey, copies.map(copy => ({ id: copy.physicalCopyId, version: 0 })), actorAccountId)
        await connection.commit()
        return { titleId, createdTitle, numberOfCopies: copies.length, copies }
      } catch (error) {
        await connection.rollback()
        await removeStoredCover(storedCoverPath)
        if (duplicateEntry(error)) throw new HttpError(409, 'GENERATED_CODE_CONFLICT', 'A generated barcode or accession number already exists. Retry the batch after reviewing the sequence ledger.')
        throw error
      } finally {
        connection.release()
      }
    },
  }
}

export const bulkBookService = createBulkBookService()
