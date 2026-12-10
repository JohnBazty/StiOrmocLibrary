import { Worker } from 'node:worker_threads'
import type { PageFinding } from './printing-phase-one.rules.ts'
import { HttpError } from '../../core/http-error.ts'
import {
  runPrintPageAnalysis,
  serializeAnalysisError,
  type AnalysisStage,
  type SerializedAnalysisError,
} from './printing-page-analyzer.ts'

const MAX_CONCURRENT_ANALYSES = 2
const DEFAULT_TIMEOUT_MS = 25_000
const WORKER_MAX_OLD_GEN_MB = 256

export type AnalysisMode = 'in-process' | 'worker'

export type AnalysisLogEntry = {
  mode: AnalysisMode
  reason:
    | 'analysis-error'
    | 'timeout'
    | 'worker-analysis-error'
    | 'worker-spawn-error'
    | 'worker-error'
    | 'worker-exit'
    | 'worker-invalid-response'
  byteLength: number
  timeoutMs?: number
  exitCode?: number
  stage?: AnalysisStage
  page?: number
  errorName?: string
  errorMessage?: string
  errorCode?: string
  stack?: string
}

export type AnalyzePrintPagesOptions = {
  mode?: AnalysisMode
  timeoutMs?: number
  workerUrl?: URL
  logger?: (entry: AnalysisLogEntry) => void
}

type WorkerPayload =
  | { pages: PageFinding[]; engine: string; error?: undefined }
  | { error: true | SerializedAnalysisError; pages?: undefined; engine?: undefined }

class WorkerUnavailableError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'WorkerUnavailableError'
  }
}

let running = 0

function isServerlessRuntime(): boolean {
  return Boolean(process.env.VERCEL || process.env.AWS_LAMBDA_FUNCTION_NAME)
}

function defaultLogger(entry: AnalysisLogEntry): void {
  console.error('[printing:page-analysis]', entry)
}

function analysisUnavailableError(): HttpError {
  return new HttpError(
    422,
    'PRINT_ANALYSIS_UNAVAILABLE',
    'The document could not be fully analyzed. Try a smaller PDF or contact the library.',
  )
}

function toLogFields(error: SerializedAnalysisError) {
  return {
    ...(error.stage ? { stage: error.stage } : {}),
    ...(error.page !== undefined ? { page: error.page } : {}),
    errorName: error.name,
    errorMessage: error.message,
    ...(error.code ? { errorCode: error.code } : {}),
    ...(error.stack ? { stack: error.stack } : {}),
  }
}

async function analyzeInProcess(
  contents: Buffer,
  timeoutMs: number,
  log: (entry: AnalysisLogEntry) => void,
): Promise<{ pages: PageFinding[]; engine: string }> {
  const controller = new AbortController()
  let timedOut = false
  let timer: ReturnType<typeof setTimeout> | undefined

  const timeoutPromise = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => {
      timedOut = true
      controller.abort()
      log({
        mode: 'in-process',
        reason: 'timeout',
        byteLength: contents.byteLength,
        timeoutMs,
      })
      reject(analysisUnavailableError())
    }, timeoutMs)
    timer.unref?.()
  })

  const analysisPromise = runPrintPageAnalysis(new Uint8Array(contents), { signal: controller.signal })
  analysisPromise.catch(() => undefined)

  try {
    return await Promise.race([
      analysisPromise,
      timeoutPromise,
    ])
  } catch (error) {
    if (error instanceof HttpError) throw error
    if (!timedOut) {
      log({
        mode: 'in-process',
        reason: 'analysis-error',
        byteLength: contents.byteLength,
        ...toLogFields(serializeAnalysisError(error)),
      })
    }
    throw analysisUnavailableError()
  } finally {
    if (timer) clearTimeout(timer)
  }
}

async function analyzeInWorker(
  contents: Buffer,
  timeoutMs: number,
  workerUrl: URL,
  log: (entry: AnalysisLogEntry) => void,
): Promise<{ pages: PageFinding[]; engine: string }> {
  return new Promise((resolve, reject) => {
    let worker: Worker
    try {
      worker = new Worker(workerUrl, {
        workerData: new Uint8Array(contents),
        resourceLimits: { maxOldGenerationSizeMb: WORKER_MAX_OLD_GEN_MB },
      })
    } catch (error) {
      log({
        mode: 'worker',
        reason: 'worker-spawn-error',
        byteLength: contents.byteLength,
        ...toLogFields(serializeAnalysisError(error, 'init')),
      })
      reject(new WorkerUnavailableError('Failed to spawn PDF analysis worker'))
      return
    }

    let settled = false
    const finish = (error: Error | null, result?: { pages: PageFinding[]; engine: string }) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      void worker.terminate().catch(() => undefined)
      if (error) reject(error)
      else resolve(result!)
    }

    const timer = setTimeout(() => {
      log({
        mode: 'worker',
        reason: 'timeout',
        byteLength: contents.byteLength,
        timeoutMs,
      })
      finish(analysisUnavailableError())
    }, timeoutMs)
    timer.unref?.()

    worker.once('message', (result: WorkerPayload) => {
      if (result?.error) {
        const serialized: SerializedAnalysisError =
          typeof result.error === 'object'
            ? result.error
            : { name: 'Error', message: 'Worker reported analysis error' }
        log({
          mode: 'worker',
          reason: 'worker-analysis-error',
          byteLength: contents.byteLength,
          ...toLogFields(serialized),
        })
        finish(analysisUnavailableError())
        return
      }
      if (!Array.isArray(result?.pages)) {
        log({
          mode: 'worker',
          reason: 'worker-invalid-response',
          byteLength: contents.byteLength,
          errorMessage: 'Worker returned an unexpected payload without pages array',
        })
        finish(analysisUnavailableError())
        return
      }
      finish(null, result)
    })

    worker.once('error', (error: Error) => {
      const serialized = serializeAnalysisError(error, 'init')
      log({
        mode: 'worker',
        reason: 'worker-error',
        byteLength: contents.byteLength,
        ...toLogFields(serialized),
      })
      const isWorkerModuleMissing =
        serialized.code === 'ERR_MODULE_NOT_FOUND' ||
        serialized.code === 'MODULE_NOT_FOUND' ||
        serialized.code === 'ENOENT'
      finish(isWorkerModuleMissing ? new WorkerUnavailableError(serialized.message) : analysisUnavailableError())
    })

    worker.once('exit', (exitCode: number) => {
      if (settled) return
      log({
        mode: 'worker',
        reason: 'worker-exit',
        byteLength: contents.byteLength,
        exitCode,
        errorMessage: `PDF analysis worker exited unexpectedly with code ${exitCode}`,
      })
      finish(analysisUnavailableError())
    })
  })
}

export async function analyzePrintPages(
  contents: Buffer,
  options: AnalyzePrintPagesOptions = {},
): Promise<{ pages: PageFinding[]; engine: string }> {
  if (running >= MAX_CONCURRENT_ANALYSES) {
    throw new HttpError(429, 'PRINT_ANALYSIS_BUSY', 'Document analysis is busy. Please try again shortly.')
  }

  const mode: AnalysisMode = options.mode ?? (isServerlessRuntime() ? 'in-process' : 'worker')
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS
  const log = options.logger ?? defaultLogger

  running++
  try {
    if (mode === 'in-process') {
      return await analyzeInProcess(contents, timeoutMs, log)
    }

    const filename = import.meta.url.endsWith('.ts')
      ? './printing-page.worker.ts'
      : './printing-page.worker.js'
    const workerUrl = options.workerUrl ?? new URL(filename, import.meta.url)

    try {
      return await analyzeInWorker(contents, timeoutMs, workerUrl, log)
    } catch (error) {
      if (error instanceof WorkerUnavailableError) {
        return await analyzeInProcess(contents, timeoutMs, log)
      }
      throw error
    }
  } finally {
    running--
  }
}
