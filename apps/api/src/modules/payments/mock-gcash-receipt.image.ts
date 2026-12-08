import { normalizePaymentProof } from '../printing/payment-proof.storage.ts'

export type MockBorrowerReceiptInput = {
  kind: 'BorrowerPayment'
  recipientLabel: string
  senderMaskedMobile: string
  payerName: string
  description: string
  amountPhp: number
  gcashReference: string
  timestamp?: Date
}

export type MockRefundReceiptInput = {
  kind: 'AdminRefund'
  senderLabel: string
  senderMaskedMobile: string
  recipientName: string
  recipientMaskedMobile: string
  refundNumber: string
  description: string
  amountPhp: number
  gcashReference: string
  timestamp?: Date
}

export type MockGcashReceiptInput = MockBorrowerReceiptInput | MockRefundReceiptInput

const WIDTH = 720
const HEIGHT = 1120

function formatManilaTimestamp(date: Date): string {
  return new Intl.DateTimeFormat('en-PH', {
    timeZone: 'Asia/Manila',
    year: 'numeric',
    month: 'short',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: true,
  }).format(date) + ' PHT'
}

export function formatGcashReferenceDisplay(reference: string): string {
  const digits = reference.replace(/\D/g, '').slice(0, 13)
  if (digits.length !== 13) return reference
  return `${digits.slice(0, 4)} ${digits.slice(4, 8)} ${digits.slice(8, 13)}`
}

export function maskPhMobile(mobile: string): string {
  const digits = mobile.replace(/\D/g, '')
  if (digits.length === 11 && digits.startsWith('09')) {
    return `${digits.slice(0, 4)} ••• ${digits.slice(-4)}`
  }
  return '09•• ••• ••••'
}

function truncateText(text: string, maxLength: number): string {
  const clean = text.replace(/[\u0000-\u001f\u007f]/g, ' ').trim()
  if (clean.length <= maxLength) return clean
  return `${clean.slice(0, Math.max(1, maxLength - 1))}…`
}

export async function generateMockGcashReceiptPng(input: MockGcashReceiptInput) {
  const { createCanvas } = await import('@napi-rs/canvas')
  const canvas = createCanvas(WIDTH, HEIGHT)
  const ctx = canvas.getContext('2d')

  const now = input.timestamp ?? new Date()
  const isRefund = input.kind === 'AdminRefund'
  const pillText = isRefund ? 'MOCK GCASH REFUND — PRACTICE ONLY' : 'MOCK GCASH RECEIPT — PRACTICE ONLY'
  const headingText = isRefund ? 'Mock GCash Refund Sent' : 'Mock GCash Payment Sent'
  const amountLabel = `PHP ${input.amountPhp.toFixed(2)}`

  // Background
  ctx.fillStyle = '#f1f5f9'
  ctx.fillRect(0, 0, WIDTH, HEIGHT)

  // Top STI Blue header band
  ctx.fillStyle = '#0b5ea2'
  ctx.fillRect(0, 0, WIDTH, 260)

  // Practice-only pill
  ctx.fillStyle = '#FFF200'
  ctx.beginPath()
  ctx.roundRect(110, 42, 500, 42, 21)
  ctx.fill()

  ctx.fillStyle = '#132a3f'
  ctx.font = 'bold 18px sans-serif'
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.fillText(pillText, WIDTH / 2, 63)

  // Brand title
  ctx.fillStyle = '#ffffff'
  ctx.font = 'bold 30px sans-serif'
  ctx.fillText('GCash (Practice Mode)', WIDTH / 2, 130)

  ctx.fillStyle = '#dbeafe'
  ctx.font = '18px sans-serif'
  ctx.fillText('STI College Ormoc Integrated Library', WIDTH / 2, 166)

  // White receipt card
  ctx.fillStyle = '#ffffff'
  ctx.beginPath()
  ctx.roundRect(40, 200, WIDTH - 80, 820, 24)
  ctx.fill()
  ctx.strokeStyle = '#cbd5e1'
  ctx.lineWidth = 2
  ctx.stroke()

  // Green check badge
  ctx.fillStyle = '#16a34a'
  ctx.beginPath()
  ctx.arc(WIDTH / 2, 268, 34, 0, Math.PI * 2)
  ctx.fill()

  ctx.strokeStyle = '#ffffff'
  ctx.lineWidth = 6
  ctx.lineCap = 'round'
  ctx.lineJoin = 'round'
  ctx.beginPath()
  ctx.moveTo(WIDTH / 2 - 14, 269)
  ctx.lineTo(WIDTH / 2 - 4, 280)
  ctx.lineTo(WIDTH / 2 + 16, 256)
  ctx.stroke()

  // Status + Amount
  ctx.fillStyle = '#0f172a'
  ctx.font = 'bold 26px sans-serif'
  ctx.textAlign = 'center'
  ctx.fillText(headingText, WIDTH / 2, 336)

  ctx.fillStyle = '#0b5ea2'
  ctx.font = 'bold 46px sans-serif'
  ctx.fillText(amountLabel, WIDTH / 2, 400)

  ctx.fillStyle = '#475569'
  ctx.font = '18px sans-serif'
  ctx.fillText('Transaction Fee: PHP 0.00', WIDTH / 2, 442)

  // Divider
  ctx.strokeStyle = '#e2e8f0'
  ctx.lineWidth = 2
  ctx.beginPath()
  ctx.moveTo(80, 480)
  ctx.lineTo(WIDTH - 80, 480)
  ctx.stroke()

  // Detail rows
  const rows: Array<[string, string]> = isRefund
    ? [
        ['Sender', truncateText(`${input.senderLabel} (${input.senderMaskedMobile})`, 42)],
        ['Recipient', truncateText(input.recipientName, 40)],
        ['Recipient Mobile', input.recipientMaskedMobile],
        ['Refund No.', truncateText(input.refundNumber, 36)],
        ['For', truncateText(input.description, 42)],
        ['Ref. No.', formatGcashReferenceDisplay(input.gcashReference)],
        ['Date & Time', formatManilaTimestamp(now)],
      ]
    : [
        ['Recipient', truncateText(input.recipientLabel, 42)],
        ['Payer', truncateText(input.payerName, 40)],
        ['Sender Mobile', input.senderMaskedMobile],
        ['Charge', truncateText(input.description, 42)],
        ['Ref. No.', formatGcashReferenceDisplay(input.gcashReference)],
        ['Date & Time', formatManilaTimestamp(now)],
      ]

  let y = 528
  for (const [label, value] of rows) {
    ctx.textAlign = 'left'
    ctx.fillStyle = '#64748b'
    ctx.font = '18px sans-serif'
    ctx.fillText(label, 84, y)

    ctx.textAlign = 'right'
    ctx.fillStyle = label === 'Ref. No.' ? '#0b5ea2' : '#0f172a'
    ctx.font = label === 'Ref. No.' ? 'bold 21px sans-serif' : 'bold 19px sans-serif'
    ctx.fillText(value, WIDTH - 84, y)

    y += 58
    ctx.strokeStyle = '#f1f5f9'
    ctx.lineWidth = 1.5
    ctx.beginPath()
    ctx.moveTo(84, y - 24)
    ctx.lineTo(WIDTH - 84, y - 24)
    ctx.stroke()
  }

  // Footer warning box inside card
  ctx.fillStyle = '#eff6ff'
  ctx.beginPath()
  ctx.roundRect(76, 932, WIDTH - 152, 64, 12)
  ctx.fill()

  ctx.textAlign = 'center'
  ctx.fillStyle = '#1e3a8a'
  ctx.font = 'bold 15px sans-serif'
  ctx.fillText('MOCK GCASH — PRACTICE ONLY', WIDTH / 2, 954)
  ctx.fillStyle = '#334155'
  ctx.font = '14px sans-serif'
  ctx.fillText('Generated for demo & library verification. No real funds transferred.', WIDTH / 2, 978)

  // Bottom stamp
  ctx.fillStyle = '#64748b'
  ctx.font = '14px sans-serif'
  ctx.fillText('STI College Ormoc ILMS • Mock Payment Proof', WIDTH / 2, 1068)

  const rawPng = canvas.toBuffer('image/png')
  return normalizePaymentProof({
    buffer: rawPng,
    mimetype: 'image/png',
    originalname: `mock-gcash-${input.gcashReference}.png`,
    size: rawPng.length,
  } as Express.Multer.File)
}
