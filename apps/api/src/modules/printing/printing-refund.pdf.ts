import PDFDocument from 'pdfkit'
import { SYSTEM_NAME, SYSTEM_SHORT_NAME } from '../../config/branding.ts'

export type PrintingRefundPdfRecord = {
  refundNumber: string
  requestId: number
  studentName: string
  schoolId: string
  fileName: string
  refundMethod: 'Cash' | 'GCash'
  refundAmountPhp: number
  reason: string
  recipientGcashName: string | null
  recipientGcashMobileMasked: string | null
  gcashRefundReference: string | null
  completedBy: string
  completedAt: unknown
  completionNote: string | null
}

function money(value: number) {
  return `PHP ${Number(value).toFixed(2)}`
}

function timestamp(value: unknown) {
  const date = new Date(String(value))
  return Number.isNaN(date.getTime())
    ? String(value ?? '')
    : date.toLocaleString('en-PH', { timeZone: 'Asia/Manila', dateStyle: 'medium', timeStyle: 'short' })
}

export function createPrintingRefundPdf(refund: PrintingRefundPdfRecord) {
  const document = new PDFDocument({ size: 'A4', margin: 42 })
  const blue = '#0b5ea2'
  const navy = '#132a3f'
  const yellow = '#FFF200'
  const white = '#FFFFFF'
  const width = document.page.width - 84

  document.rect(0, 0, document.page.width, 94).fill(navy)
  document.fillColor(white).font('Helvetica-Bold').fontSize(12).text(SYSTEM_NAME, 42, 24, { width, lineBreak: false })
  document.fillColor(yellow).fontSize(10).text('PRINTING REFUND RECORD — NOT A TAX INVOICE', 42, 52)
  document
    .fillColor(white)
    .font('Helvetica')
    .fontSize(8)
    .text(
      refund.refundMethod === 'GCash'
        ? 'GCash printing refund completed by authorized Librarian'
        : 'Counter cash printing refund completed by authorized Librarian',
      42,
      70,
    )

  let y = 120
  document.fillColor(navy).font('Helvetica-Bold').fontSize(15).text(refund.refundNumber, 42, y)
  document.roundedRect(document.page.width - 150, y - 4, 108, 26, 8).fill('#f0fdf4').strokeColor('#166534').stroke()
  document.fillColor('#166534').fontSize(9).text('COMPLETED', document.page.width - 146, y + 4, { width: 100, align: 'center' })
  y += 42

  const methodText =
    refund.refundMethod === 'GCash' && refund.gcashRefundReference
      ? `GCash (Ref. ${refund.gcashRefundReference})`
      : refund.refundMethod

  const details: Array<[string, string]> = [
    ['Borrower', refund.studentName],
    ['School ID', refund.schoolId],
    ['Print request', `#${refund.requestId}`],
    ['Document', refund.fileName],
    ['Refund method', methodText],
    ['Completed', timestamp(refund.completedAt)],
    ['Completed by', refund.completedBy],
    ...(refund.refundMethod === 'GCash'
      ? [[
          'GCash recipient',
          `${refund.recipientGcashName ?? '—'}${refund.recipientGcashMobileMasked ? ` (${refund.recipientGcashMobileMasked})` : ''}`,
        ] as [string, string]]
      : []),
  ]

  document.fontSize(9)
  details.forEach(([label, value], index) => {
    const column = index % 2
    const row = Math.floor(index / 2)
    const x = 42 + column * (width / 2)
    document.fillColor(blue).font('Helvetica-Bold').text(label.toUpperCase(), x, y + row * 40, { width: width / 2 - 12 })
    document.fillColor(navy).font('Helvetica').text(value, x, y + 13 + row * 40, { width: width / 2 - 12, height: 24, ellipsis: true })
  })
  y += Math.ceil(details.length / 2) * 40 + 18

  document.fillColor(blue).font('Helvetica-Bold').fontSize(8).text('REFUND REASON', 42, y)
  document.fillColor(navy).font('Helvetica').fontSize(9).text(refund.reason, 42, y + 13, { width, height: 48, ellipsis: true })
  y += 66

  if (refund.completionNote) {
    document.fillColor(blue).font('Helvetica-Bold').fontSize(8).text('LIBRARIAN NOTE', 42, y)
    document.fillColor(navy).font('Helvetica').fontSize(9).text(refund.completionNote, 42, y + 13, { width, height: 40, ellipsis: true })
    y += 58
  }

  document.roundedRect(document.page.width - 252, y, 210, 58, 10).fill(navy)
  document.fillColor(white).font('Helvetica').fontSize(9).text('TOTAL REFUNDED', document.page.width - 235, y + 12, { width: 175 })
  document.fillColor(yellow).font('Helvetica-Bold').fontSize(18).text(money(refund.refundAmountPhp), document.page.width - 235, y + 30, { width: 175 })

  document
    .moveTo(42, document.page.height - 92)
    .lineTo(document.page.width - 42, document.page.height - 92)
    .strokeColor(blue)
    .strokeOpacity(0.3)
    .stroke()
    .strokeOpacity(1)
  document
    .fillColor(navy)
    .font('Helvetica')
    .fontSize(8)
    .text(
      `This refund record confirms money returned by the ${SYSTEM_SHORT_NAME} Printing Service. Original payment receipts remain archived in the ledger.`,
      42,
      document.page.height - 76,
      { width, align: 'center' },
    )
  document.end()
  return document
}
