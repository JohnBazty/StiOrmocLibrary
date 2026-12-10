import { Worker } from 'node:worker_threads'
import type { PageFinding } from './printing-phase-one.rules.ts'
import { HttpError } from '../../core/http-error.ts'
import { analyzePdfPages, formatAnalysisError } from './printing-page-analyzer.ts'

const MAX_CONCURRENT_ANALYSES = 2
const DEFAULT_ANALYSIS_TIMEOUT_MS = 25_000
const WORKER_MAX_OLD_GENERATION_MB = 256

type AnalysisResult = { pages: PageFinding[]; engine: string }
type WorkerOutcome =
  | { kind: 'ok'; result: AnalysisResult }
  | { kind: 'failed'; reason: string }
  | { kind: 'worker_unavailable'; reason: string }

export type AnalyzePrintPagesOptions = {
  workerUrl?: URL
  timeoutMs?: number
}

let running = 0

const WORKER_UNAVAILABLE_CODES = new Set([
  'ENOENT',
  'ERR_MODULE_NOT_FOUND',
  'MODULE_NOT_FOUND',
  'ERR_WORKER_PATH',
  'ERR_WORKER_UNSUPPORTED_EXTENSION',
  'ERR_DLOPEN_FAILED',
])

export function isWorkerUnavailableError(error: unknown): boolean {
  if (!(error instanceof Error)) return false
  const code = (error as NodeJS.ErrnoException).code
  if (code && WORKER_UNAVAILABLE_CODES.has(code)) return true
  return /Module did not self-register|Cannot find module/i.test(error.message)
}

function analysisUnavailable(reason: string) {
  console.error(`[Printing] Page analysis failed: ${reason}`)
  return new HttpError(
    422,
    'PRINT_ANALYSIS_UNAVAILABLE',
    'The document could not be fully analyzed. Try a smaller PDF or contact the library.',
  )
}

function runInWorker(contents: Buffer, workerUrl: URL, timeoutMs: number): Promise<WorkerOutcome> {
  return new Promise(resolve => {
    let worker: Worker
    try {
      worker = new Worker(workerUrl, {
        workerData: new Uint8Array(contents),
        resourceLimits: { maxOldGenerationSizeMb: WORKER_MAX_OLD_GENERATION_MB },
      })
    } catch (error) {
      resolve({ kind: 'worker_unavailable', reason: formatAnalysisError(error) })
      return
    }
    let settled = false
    const finish = (outcome: WorkerOutcome) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      void worker.terminate()
      resolve(outcome)
    }
    const timer = setTimeout(() => finish({ kind: 'failed', reason: `timed out after ${Math.round(timeoutMs / 1000)} s` }), timeoutMs)
    worker.once('message', result => {
      if (result?.error || !Array.isArray(result?.pages)) {
        finish({ kind: 'failed', reason: String(result?.reason ?? 'worker returned no pages') })
        return
      }
      finish({ kind: 'ok', result })
    })
    worker.once('error', error => {
      const reason = `worker crashed (${formatAnalysisError(error)})`
      finish({ kind: isWorkerUnavailableError(error) ? 'worker_unavailable' : 'failed', reason })
    })
    worker.once('exit', code => {
      if (!settled) finish({ kind: 'failed', reason: `worker exited early (code ${code})` })
    })
  })
}

async function runInProcess(contents: Buffer, timeoutMs: number): Promise<AnalysisResult> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  try {
    return await analyzePdfPages(new Uint8Array(contents), controller.signal)
  } finally {
    clearTimeout(timer)
  }
}

export async function analyzePrintPages(
  contents: Buffer,
  options: AnalyzePrintPagesOptions = {},
): Promise<AnalysisResult> {
  if (running >= MAX_CONCURRENT_ANALYSES) {
    throw new HttpError(429, 'PRINT_ANALYSIS_BUSY', 'Document analysis is busy. Please try again shortly.')
  }
  running++
  const timeoutMs = options.timeoutMs ?? DEFAULT_ANALYSIS_TIMEOUT_MS
  const filename = import.meta.url.endsWith('.ts') ? './printing-page.worker.ts' : './printing-page.worker.js'
  const workerUrl = options.workerUrl ?? new URL(filename, import.meta.url)
  const startedAt = Date.now()
  try {
    const outcome = await runInWorker(contents, workerUrl, timeoutMs)
    if (outcome.kind === 'ok') return outcome.result
    if (outcome.kind === 'failed') throw analysisUnavailable(outcome.reason)

    const remainingMs = Math.max(1000, timeoutMs - (Date.now() - startedAt))
    console.warn(`[Printing] Page analysis worker unavailable (${outcome.reason}); falling back to in-process analysis`)
    try {
      return await runInProcess(contents, remainingMs)
    } catch (error) {
      throw analysisUnavailable(formatAnalysisError(error))
    }
  } finally {
    running--
  }
}
