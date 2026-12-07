import assert from 'node:assert/strict'
import test from 'node:test'
import { inflateSync } from 'node:zlib'
import { createPrintingRefundPdf } from './printing-refund.pdf.ts'

function extractPdfText(buffer: Buffer) {
  const streams: string[] = []
  let cursor = 0
  while (cursor < buffer.length) {
    const start = buffer.indexOf('stream\n', cursor)
    if (start < 0) break
    const end = buffer.indexOf('\nendstream', start + 7)
    if (end < 0) break
    const slice = buffer.subarray(start + 7, end)
    try { streams.push(inflateSync(slice).toString('latin1')) } catch { /* non-flate stream */ }
    cursor = end + 10
  }
  const decoded: string[] = []
  for (const stream of streams) {
    for (const match of stream.matchAll(/\[([^\]]+)\]\s*TJ/g)) {
      const hexChunks = [...match[1].matchAll(/<([0-9a-fA-F]+)>/g)]
      decoded.push(hexChunks.map((chunk) => Buffer.from(chunk[1], 'hex').toString('latin1')).join(''))
    }
  }
  return decoded.join('\n')
}

test('printing refund PDF renders valid PDF with refund number, GCash reference, masked mobile, and amount', async () => {
  const chunks: Buffer[] = []
  const pdf = createPrintingRefundPdf({
    refundNumber: 'RF-20261208-A1B2C3',
    requestId: 101,
    studentName: 'Student One',
    schoolId: '02000123456',
    fileName: 'thesis-final.pdf',
    refundMethod: 'GCash',
    refundAmountPhp: 25,
    reason: 'Uploaded wrong document version before printing.',
    recipientGcashName: 'Student One',
    recipientGcashMobileMasked: '09•• ••• 4567',
    gcashRefundReference: '1234567890123',
    completedBy: 'Librarian One',
    completedAt: '2026-12-08T02:15:00+08:00',
    completionNote: 'Returned via GCash counter phone.',
  })
  pdf.on('data', (chunk) => chunks.push(Buffer.from(chunk)))
  await new Promise<void>((resolve, reject) => { pdf.on('end', resolve); pdf.on('error', reject) })
  const output = Buffer.concat(chunks)
  assert.equal(output.subarray(0, 4).toString(), '%PDF')
  const text = extractPdfText(output)
  assert.match(text, /PRINTING REFUND RECORD/)
  assert.match(text, /RF-20261208-A1B2C3/)
  assert.match(text, /1234567890123/)
  assert.match(text, /PHP 25\.00/)
  assert.doesNotMatch(text, /09171234567/)
})
