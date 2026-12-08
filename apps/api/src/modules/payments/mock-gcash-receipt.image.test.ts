import assert from 'node:assert/strict'
import test from 'node:test'
import {
  formatGcashReferenceDisplay,
  generateMockGcashReceiptPng,
  maskPhMobile,
} from './mock-gcash-receipt.image.ts'

const PNG_MAGIC = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])

test('maskPhMobile masks valid PH mobile numbers and falls back safely', () => {
  assert.equal(maskPhMobile('09171236315'), '0917 ••• 6315')
  assert.equal(maskPhMobile('invalid'), '09•• ••• ••••')
})

test('formatGcashReferenceDisplay formats 13-digit references into readable groups', () => {
  assert.equal(formatGcashReferenceDisplay('9001234567890'), '9001 2345 67890')
})

test('generateMockGcashReceiptPng renders a valid normalized PNG for borrower payment receipts', async () => {
  const result = await generateMockGcashReceiptPng({
    kind: 'BorrowerPayment',
    recipientLabel: 'STI College Ormoc Library',
    senderMaskedMobile: '0917 ••• 6315',
    payerName: 'Student One',
    description: 'Printing — thesis.pdf',
    amountPhp: 45.5,
    gcashReference: '9001234567890',
    timestamp: new Date('2026-12-08T15:30:00Z'),
  })

  assert.equal(result.mimeType, 'image/png')
  assert.ok(result.contents.subarray(0, 8).equals(PNG_MAGIC))
  assert.ok(result.contents.length > 2000 && result.contents.length < 3 * 1024 * 1024)
  assert.match(result.sha256, /^[a-f0-9]{64}$/)
})

test('generateMockGcashReceiptPng renders a valid normalized PNG for admin refund receipts', async () => {
  const result = await generateMockGcashReceiptPng({
    kind: 'AdminRefund',
    senderLabel: 'STI College Ormoc Library',
    senderMaskedMobile: '0917 ••• 0001',
    recipientName: 'Student One',
    recipientMaskedMobile: '0917 ••• 6315',
    refundNumber: 'RF-20261208-000123',
    description: 'Request #101 — thesis.pdf',
    amountPhp: 25,
    gcashReference: '9009876543210',
    timestamp: new Date('2026-12-08T15:35:00Z'),
  })

  assert.equal(result.mimeType, 'image/png')
  assert.ok(result.contents.subarray(0, 8).equals(PNG_MAGIC))
  assert.ok(result.contents.length > 2000 && result.contents.length < 3 * 1024 * 1024)
  assert.match(result.sha256, /^[a-f0-9]{64}$/)
})
