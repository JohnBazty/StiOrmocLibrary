import assert from 'node:assert/strict'
import { test } from 'node:test'
import { analyzePrintPages } from './printing-page-analysis.ts'

// Smallest valid one-page PDF, built in place so the test carries no fixture file.
function onePagePdf(): Buffer {
  const text = 'BT /F1 18 Tf 72 720 Td (print test) Tj ET'
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
    `<< /Length ${text.length} >>\nstream\n${text}\nendstream`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ]
  let body = '%PDF-1.4\n'
  const offsets: number[] = []
  objects.forEach((object, index) => { offsets.push(body.length); body += `${index + 1} 0 obj\n${object}\nendobj\n` })
  const xref = body.length
  body += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.map(offset => `${String(offset).padStart(10, '0')} 00000 n \n`).join('')}`
  body += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`
  return Buffer.from(body, 'latin1')
}

async function captureErrors<T>(run: () => Promise<T>): Promise<{ result: PromiseSettledResult<T>; lines: string[] }> {
  const lines: string[] = []
  const original = console.error
  console.error = (...parts: unknown[]) => { lines.push(parts.map(String).join(' ')) }
  try { return { result: (await Promise.allSettled([run()]))[0], lines } } finally { console.error = original }
}

test('a valid one-page PDF is analyzed', async () => {
  const result = await analyzePrintPages(onePagePdf())
  assert.equal(result.pages.length, 1)
})

test('an unreadable PDF still answers 422 but logs why the analysis failed', async () => {
  const { result, lines } = await captureErrors(() => analyzePrintPages(Buffer.from('%PDF-1.4\nnot really a pdf')))
  assert.equal(result.status, 'rejected')
  assert.equal((result as PromiseRejectedResult).reason.code, 'PRINT_ANALYSIS_UNAVAILABLE')
  const line = lines.find(entry => entry.startsWith('[Printing] Page analysis failed'))
  assert.ok(line, `expected a "[Printing] Page analysis failed" log line, got ${JSON.stringify(lines)}`)
  assert.match(line, /^\[Printing\] Page analysis failed: \w+(Error|Exception): .+/)
  assert.ok(line.length < 400, 'the log line stays short and never carries document content')
})
