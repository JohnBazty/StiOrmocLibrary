import { parentPort, workerData } from 'node:worker_threads'
import { runPrintPageAnalysis, serializeAnalysisError } from './printing-page-analyzer.ts'

// Uploaded PDFs are parsed in a terminable worker, without evaluating document scripts.
try {
  const result = await runPrintPageAnalysis(new Uint8Array(workerData))
  parentPort?.postMessage(result)
} catch (error) {
  parentPort?.postMessage({ error: serializeAnalysisError(error) })
}
