import assert from 'node:assert/strict'
import test from 'node:test'
import { PDFDocument, rgb, StandardFonts } from 'pdf-lib'
import { analyzePrintPages, type AnalysisLogEntry } from './printing-page-analysis.ts'

async function createSamplePdf(): Promise<Buffer> {
  const pdf = await PDFDocument.create()
  const font = await pdf.embedFont(StandardFonts.Helvetica)
  pdf.addPage().drawText('Black text only', { font, color: rgb(0, 0, 0) })
  pdf.addPage().drawText('Colored heading', { font, color: rgb(0.85, 0.1, 0.1) })
  const pixelPng = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
    'base64',
  )
  const image = await pdf.embedPng(pixelPng)
  pdf.addPage().drawImage(image, { x: 40, y: 40, width: 100, height: 100 })
  return Buffer.from(await pdf.save())
}

test('runs PDF page analysis in-process when VERCEL env is set', async () => {
  const previousVercel = process.env.VERCEL
  process.env.VERCEL = '1'
  const logs: AnalysisLogEntry[] = []
  try {
    const sample = await createSamplePdf()
    const result = await analyzePrintPages(sample, {
      workerUrl: new URL('./must-not-be-used-on-vercel.js', import.meta.url),
      logger: entry => logs.push(entry),
    })
    assert.equal(result.pages.length, 3)
    assert.equal(result.pages[0].hasColor, false)
    assert.equal(result.pages[1].hasColor, true)
    assert.equal(result.pages[1].hasImage, false)
    assert.equal(result.pages[2].hasImage, true)
    assert.equal(result.pages[2].imageReview, true)
    assert.equal(logs.length, 0)
  } finally {
    if (previousVercel === undefined) delete process.env.VERCEL
    else process.env.VERCEL = previousVercel
  }
})

test('logs the real error details in worker mode while returning safe HttpError', async () => {
  const logs: AnalysisLogEntry[] = []
  await assert.rejects(
    analyzePrintPages(Buffer.from('not a valid pdf document'), {
      mode: 'worker',
      logger: entry => logs.push(entry),
    }),
    (error: unknown) => {
      assert.equal((error as { status?: number }).status, 422)
      assert.equal((error as { code?: string }).code, 'PRINT_ANALYSIS_UNAVAILABLE')
      assert.doesNotMatch((error as Error).message, /InvalidPDFException|stack|node_modules/i)
      return true
    },
  )
  assert.equal(logs.length, 1)
  assert.equal(logs[0].mode, 'worker')
  assert.equal(logs[0].reason, 'worker-analysis-error')
  assert.equal(logs[0].stage, 'load')
  assert.equal(logs[0].byteLength, 24)
  assert.ok(logs[0].errorName && logs[0].errorName.length > 0)
  assert.ok(logs[0].errorMessage && logs[0].errorMessage.length > 0)
})

test('logs the real error details in in-process mode for invalid PDFs', async () => {
  const logs: AnalysisLogEntry[] = []
  await assert.rejects(
    analyzePrintPages(Buffer.from('corrupt pdf payload'), {
      mode: 'in-process',
      logger: entry => logs.push(entry),
    }),
    { status: 422, code: 'PRINT_ANALYSIS_UNAVAILABLE' },
  )
  assert.equal(logs.length, 1)
  assert.equal(logs[0].mode, 'in-process')
  assert.equal(logs[0].reason, 'analysis-error')
  assert.equal(logs[0].stage, 'load')
  assert.equal(logs[0].byteLength, 19)
  assert.ok(logs[0].errorMessage && logs[0].errorMessage.length > 0)
})

test('logs worker startup error and falls back to in-process analysis when worker file is missing', async () => {
  const logs: AnalysisLogEntry[] = []
  const sample = await createSamplePdf()
  const result = await analyzePrintPages(sample, {
    mode: 'worker',
    workerUrl: new URL('./non-existent-printing-worker.js', import.meta.url),
    logger: entry => logs.push(entry),
  })
  assert.equal(result.pages.length, 3)
  assert.equal(result.pages[1].hasColor, true)
  assert.equal(result.pages[2].hasImage, true)
  assert.equal(logs.length, 1)
  assert.equal(logs[0].mode, 'worker')
  assert.match(logs[0].reason, /worker-(error|spawn-error|exit)/)
  assert.ok(logs[0].errorMessage && logs[0].errorMessage.length > 0)
})

test('logs timeout reason and rejects cleanly when analysis exceeds timeoutMs', async () => {
  const logs: AnalysisLogEntry[] = []
  const sample = await createSamplePdf()
  await assert.rejects(
    analyzePrintPages(sample, {
      mode: 'worker',
      timeoutMs: 1,
      logger: entry => logs.push(entry),
    }),
    { status: 422, code: 'PRINT_ANALYSIS_UNAVAILABLE' },
  )
  assert.ok(logs.length >= 1)
  assert.equal(logs[0].reason, 'timeout')
})
