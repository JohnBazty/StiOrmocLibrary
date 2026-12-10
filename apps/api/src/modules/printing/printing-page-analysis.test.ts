import assert from 'node:assert/strict'
import { test } from 'node:test'
import { analyzePrintPages, isWorkerUnavailableError } from './printing-page-analysis.ts'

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
  objects.forEach((object, index) => {
    offsets.push(body.length)
    body += `${index + 1} 0 obj\n${object}\nendobj\n`
  })
  const xref = body.length
  body += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.map(offset => `${String(offset).padStart(10, '0')} 00000 n \n`).join('')}`
  body += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`
  return Buffer.from(body, 'latin1')
}

async function captureConsole<T>(run: () => Promise<T>): Promise<{ result: PromiseSettledResult<T>; errors: string[]; warns: string[] }> {
  const errors: string[] = []
  const warns: string[] = []
  const originalError = console.error
  const originalWarn = console.warn
  console.error = (...parts: unknown[]) => { errors.push(parts.map(String).join(' ')) }
  console.warn = (...parts: unknown[]) => { warns.push(parts.map(String).join(' ')) }
  try {
    return { result: (await Promise.allSettled([run()]))[0], errors, warns }
  } finally {
    console.error = originalError
    console.warn = originalWarn
  }
}

test('a valid one-page PDF is analyzed', async () => {
  const result = await analyzePrintPages(onePagePdf())
  assert.equal(result.pages.length, 1)
  assert.equal(result.pages[0].hasColor, false)
})

test('an unreadable PDF still answers 422 but logs why the analysis failed', async () => {
  const { result, errors, warns } = await captureConsole(() => analyzePrintPages(Buffer.from('%PDF-1.4\nnot really a pdf')))
  assert.equal(result.status, 'rejected')
  assert.equal((result as PromiseRejectedResult).reason.code, 'PRINT_ANALYSIS_UNAVAILABLE')
  const line = errors.find(entry => entry.startsWith('[Printing] Page analysis failed:'))
  assert.ok(line, `expected a "[Printing] Page analysis failed:" log line, got ${JSON.stringify(errors)}`)
  assert.match(line, /^\[Printing\] Page analysis failed: \w+(Error|Exception): .+/)
  assert.ok(line.length < 400, 'the log line stays short and never carries document content')
  assert.equal(warns.length, 0, 'invalid PDFs must not trigger worker-unavailable fallback')
})

test('falls back to in-process analysis when the worker script cannot start', async () => {
  const missingWorker = new URL('./does-not-exist-printing-worker.js', import.meta.url)
  const { result, warns, errors } = await captureConsole(() => analyzePrintPages(onePagePdf(), { workerUrl: missingWorker }))
  assert.equal(result.status, 'fulfilled')
  assert.equal((result as PromiseFulfilledResult<{ pages: unknown[] }>).value.pages.length, 1)
  assert.ok(
    warns.some(entry => entry.startsWith('[Printing] Page analysis worker unavailable')),
    `expected a worker-unavailable fallback warning, got ${JSON.stringify(warns)}`,
  )
  assert.equal(errors.length, 0)
})

test('logs the real error and answers 422 when fallback also rejects an unreadable PDF', async () => {
  const missingWorker = new URL('./does-not-exist-printing-worker.js', import.meta.url)
  const { result, errors } = await captureConsole(() => analyzePrintPages(Buffer.from('%PDF-1.4\nnot really a pdf'), { workerUrl: missingWorker }))
  assert.equal(result.status, 'rejected')
  assert.equal((result as PromiseRejectedResult).reason.code, 'PRINT_ANALYSIS_UNAVAILABLE')
  const line = errors.find(entry => entry.startsWith('[Printing] Page analysis failed:'))
  assert.ok(line, `expected a "[Printing] Page analysis failed:" log line, got ${JSON.stringify(errors)}`)
  assert.match(line, /^\[Printing\] Page analysis failed: \w+(Error|Exception): .+/)
})

test('worker OOM crashes are never retried in-process', () => {
  const oom = Object.assign(new Error('Worker terminated due to reaching memory limit'), { code: 'ERR_WORKER_OUT_OF_MEMORY' })
  assert.equal(isWorkerUnavailableError(oom), false)
  const missing = Object.assign(new Error('Cannot find module'), { code: 'ERR_MODULE_NOT_FOUND' })
  assert.equal(isWorkerUnavailableError(missing), true)
})
