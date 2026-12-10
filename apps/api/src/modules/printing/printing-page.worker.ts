import { parentPort, workerData } from 'node:worker_threads'
import { analyzePdfPages, formatAnalysisError } from './printing-page-analyzer.ts'

// Uploaded PDFs are parsed in a terminable worker, without evaluating document scripts.
try {
  const result = await analyzePdfPages(new Uint8Array(workerData))
  parentPort?.postMessage(result)
} catch (error) {
  // Name and message only (never document content), so a production failure is diagnosable.
  parentPort?.postMessage({ error: true, reason: formatAnalysisError(error) })
}
