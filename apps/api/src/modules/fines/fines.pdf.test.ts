import assert from 'node:assert/strict'
import test from 'node:test'
import { inflateSync } from 'node:zlib'
import { receiptVerificationCode } from './fine-receipt-verification.ts'
import { createFineAuditPdf, createFineReceiptPdf } from './fines.pdf.ts'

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

const receipt={receiptId:7,receiptNumber:'OR-20260902-000007',status:'Issued',amountReceived:24,paymentMethod:'Cash',receivedAt:'2026-09-02T10:00:00+08:00',receivedBy:'Library Admin',reversedBy:null,reversedAt:null,reversalReason:null,notes:null,student:{name:'Test Student',schoolId:'02000000001'},allocations:[{type:'Overdue',title:'Clean Code',assessed:24,paid:24,balanceBefore:24,balanceAfter:0}]}
test('digital receipt has a stable verification code and valid PDF header',async()=>{
  assert.equal(receiptVerificationCode(receipt),receiptVerificationCode(receipt))
  const chunks:Buffer[]=[];const pdf=createFineReceiptPdf(receipt);pdf.on('data',(chunk)=>chunks.push(Buffer.from(chunk)));await new Promise<void>((resolve,reject)=>{pdf.on('end',resolve);pdf.on('error',reject)})
  const output=Buffer.concat(chunks);assert.equal(output.subarray(0,4).toString(),'%PDF');assert.ok(output.length>1000)
})

test('fines audit PDF labels adjusted column as VOIDED and summary as Voided', async () => {
  const chunks: Buffer[] = []
  const pdf = createFineAuditPdf(
    [{
      id: 'F-2', userName: 'Test Student', schoolId: '02000000001', type: 'Overdue', title: '1984',
      reason: '14 hourly unit(s) at PHP 2.00', assessed: 28, paid: 0, adjusted: 28, balance: 0,
      status: 'Voided', occurredAt: '2026-09-02T10:00:00+08:00', receipts: [],
    }],
    { label: 'All fine records', generatedBy: 'ADMIN-001', assessed: 28, collected: 0, outstanding: 0, waived: 28 },
  )
  pdf.on('data', (chunk) => chunks.push(Buffer.from(chunk)))
  await new Promise<void>((resolve, reject) => { pdf.on('end', resolve); pdf.on('error', reject) })
  const output = Buffer.concat(chunks)
  assert.equal(output.subarray(0, 4).toString(), '%PDF')
  const text = extractPdfText(output)
  assert.match(text, /VOIDED/)
  assert.match(text, /Voided PHP 28\.00/)
  assert.doesNotMatch(text, /\bWAIVED\b/)
  assert.doesNotMatch(text, /Waived PHP 28\.00/)
})
