import assert from 'node:assert/strict'
import test from 'node:test'
import { PGlite } from '@electric-sql/pglite'
import { toPgPlaceholders } from '../../config/sql.js'
import {
  assertGcashReferenceUnused,
  checkGcashReferenceAvailability,
  parseGcashReference,
  parseOptionalMobile,
} from './gcash-reference.ts'

test('parseGcashReference accepts 13 digits and rejects malformed values', () => {
  assert.equal(parseGcashReference('0012345678901'), '0012345678901')
  assert.throws(() => parseGcashReference('123456789012'), { code: 'GCASH_REFERENCE_INVALID' })
  assert.throws(() => parseGcashReference('12345678901234'), { code: 'GCASH_REFERENCE_INVALID' })
  assert.throws(() => parseGcashReference('0012 345 678901'), { code: 'GCASH_REFERENCE_INVALID' })
  assert.throws(() => parseGcashReference('001234567890a'), { code: 'GCASH_REFERENCE_INVALID' })
  assert.throws(() => parseGcashReference(null), { code: 'GCASH_REFERENCE_INVALID' })
})

test('parseOptionalMobile allows blank or valid 11-digit 09 mobile numbers', () => {
  assert.equal(parseOptionalMobile(undefined), null)
  assert.equal(parseOptionalMobile(''), null)
  assert.equal(parseOptionalMobile('   '), null)
  assert.equal(parseOptionalMobile('09171234567'), '09171234567')
  assert.throws(() => parseOptionalMobile('08171234567'), { code: 'GCASH_MOBILE_INVALID' })
  assert.throws(() => parseOptionalMobile('0917123456'), { code: 'GCASH_MOBILE_INVALID' })
})

test('checkGcashReferenceAvailability and assertGcashReferenceUnused detect pending submissions and issued receipts across all tables', async () => {
  const pg = new PGlite()
  try {
    await pg.exec(`
      CREATE TABLE gcash_payment_submissions (
        submission_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        gcash_reference CHAR(13) NOT NULL,
        review_status TEXT NOT NULL
      );
      CREATE TABLE print_payment_receipts (
        print_receipt_id BIGINT PRIMARY KEY,
        gcash_reference CHAR(13),
        receipt_status TEXT NOT NULL
      );
      CREATE TABLE fine_payment_receipts (
        fine_payment_receipt_id BIGINT PRIMARY KEY,
        gcash_reference CHAR(13),
        receipt_status TEXT NOT NULL
      );
      CREATE TABLE library_service_cash_payments (
        service_payment_id BIGINT PRIMARY KEY,
        gcash_reference CHAR(13),
        receipt_status TEXT NOT NULL
      );

      INSERT INTO gcash_payment_submissions (submission_id, gcash_reference, review_status) VALUES
        ('00000000-0000-4000-8000-000000000001', '1111111111111', 'Pending'),
        ('00000000-0000-4000-8000-000000000002', '2222222222222', 'Rejected');
      INSERT INTO print_payment_receipts VALUES (1, '3333333333333', 'Issued'), (2, '4444444444444', 'Reversed');
      INSERT INTO fine_payment_receipts VALUES (1, '5555555555555', 'Issued');
      INSERT INTO library_service_cash_payments VALUES (1, '6666666666666', 'Issued');
    `)
    const q = {
      async execute(sql: string, args: unknown[] = []) {
        return [(await pg.query(toPgPlaceholders(sql), args)).rows]
      },
    } as never

    assert.equal((await checkGcashReferenceAvailability(q, '9999999999999')).available, true)
    assert.equal((await checkGcashReferenceAvailability(q, '2222222222222')).available, true)
    assert.equal((await checkGcashReferenceAvailability(q, '4444444444444')).available, true)

    const pending = await checkGcashReferenceAvailability(q, '1111111111111')
    assert.equal(pending.available, false)
    assert.equal(pending.status, 'Pending')

    // Excluding own submission allows verification of that same submission
    const excluded = await checkGcashReferenceAvailability(q, '1111111111111', '00000000-0000-4000-8000-000000000001')
    assert.equal(excluded.available, true)

    for (const ref of ['3333333333333', '5555555555555', '6666666666666']) {
      const check = await checkGcashReferenceAvailability(q, ref)
      assert.equal(check.available, false, ref)
      assert.equal(check.status, 'Recorded', ref)
      await assert.rejects(assertGcashReferenceUnused(q, ref), { code: 'GCASH_REFERENCE_DUPLICATE' })
    }

    await assertGcashReferenceUnused(q, '9999999999999')
  } finally {
    await pg.close()
  }
})
