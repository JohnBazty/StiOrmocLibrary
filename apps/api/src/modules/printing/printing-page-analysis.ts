import { Worker } from 'node:worker_threads'
import type { PageFinding } from './printing-phase-one.rules.ts'
import { HttpError } from '../../core/http-error.ts'

let running=0
export async function analyzePrintPages(contents:Buffer):Promise<{pages:PageFinding[];engine:string}> {
  if(running>=2)throw new HttpError(429,'PRINT_ANALYSIS_BUSY','Document analysis is busy. Please try again shortly.')
  running++
  try {
    return await new Promise((resolve,reject)=>{
      const filename=import.meta.url.endsWith('.ts')?'./printing-page.worker.ts':'./printing-page.worker.js'
      const worker=new Worker(new URL(filename,import.meta.url),{workerData:new Uint8Array(contents),resourceLimits:{maxOldGenerationSizeMb:256}})
      let settled=false
      const finish=(error:Error|null,result?:{pages:PageFinding[];engine:string})=>{
        if(settled)return;settled=true;clearTimeout(timer);void worker.terminate()
        if(error)reject(error);else resolve(result!)
      }
      // Every failure path logs one short reason (never document content) before the generic 422.
      const failure=(reason:string)=>{console.error(`[Printing] Page analysis failed: ${reason}`);return new HttpError(422,'PRINT_ANALYSIS_UNAVAILABLE','The document could not be fully analyzed. Try a smaller PDF or contact the library.')}
      const timer=setTimeout(()=>finish(failure('timed out after 25 s')),25000)
      worker.once('message',result=>result?.error||!Array.isArray(result?.pages)?finish(failure(String(result?.reason??'worker returned no pages'))):finish(null,result))
      worker.once('error',error=>finish(failure(`worker crashed (${error instanceof Error?`${error.name}: ${error.message.slice(0,300)}`:'unknown error'})`)))
      worker.once('exit',code=>{if(!settled)finish(failure(`worker exited early (code ${code})`))})
    })
  } finally {running--}
}
