import { useEffect, useState } from 'react'
import { RequiredMark, Button, SectionCard } from '../../components/ui'
import { printingApi, type PrintSetup } from './printing-api'
import { printField } from './PrintRequestForm'

const MAX_IMAGE_FEE_PESOS = 100000

function validateWholePeso(raw: string, label: string): string | null {
  const trimmed = raw.trim()
  if (!trimmed) return `Enter a whole number of at least 1 for ${label}.`
  if (!/^[1-9]\d*$/.test(trimmed)) return `${label} must be a whole number of at least 1 (zero and decimals are not allowed).`
  const value = Number(trimmed)
  if (!Number.isSafeInteger(value) || value > MAX_IMAGE_FEE_PESOS) {
    return `${label} must be a whole number between 1 and ${MAX_IMAGE_FEE_PESOS.toLocaleString('en-PH')}.`
  }
  return null
}

export function PrintingServiceSetup() {
  const [data,setData]=useState<PrintSetup|null>(null)
  const [drafts,setDrafts]=useState<{imageFeeMono:string;imageFeeColor:string}>({imageFeeMono:'',imageFeeColor:''})
  const [busy,setBusy]=useState(false),[error,setError]=useState(''),[success,setSuccess]=useState(''),[confirm,setConfirm]=useState(false)
  useEffect(()=>{
    void printingApi.setup().then(loaded=>{
      setData(loaded)
      setDrafts({imageFeeMono:String(loaded.imageFeeMono),imageFeeColor:String(loaded.imageFeeColor)})
    }).catch(e=>setError(e.message))
  },[])

  const monoError = validateWholePeso(drafts.imageFeeMono, 'Monochrome image page')
  const colorError = validateWholePeso(drafts.imageFeeColor, 'Colored image page')
  const fieldErrors = { imageFeeMono: monoError, imageFeeColor: colorError }
  const hasValidationError = Boolean(monoError || colorError)

  function changeDraft(key:'imageFeeMono'|'imageFeeColor', raw:string){
    setDrafts(prev=>({...prev,[key]:raw}))
    setConfirm(false)
    setSuccess('')
    setError('')
  }

  async function save(){
    if(!data || hasValidationError)return
    setBusy(true);setError('')
    try{
      // Always disable the separate printing schedule; printing follows library hours and manual open/close.
      const saved = await printingApi.saveSetup({
        ...data,
        imageFeeMono: Number(drafts.imageFeeMono.trim()),
        imageFeeColor: Number(drafts.imageFeeColor.trim()),
        scheduleEnabled:false,
        weekly:[],
        exceptions:[],
      })
      setData(saved)
      setDrafts({imageFeeMono:String(saved.imageFeeMono),imageFeeColor:String(saved.imageFeeColor)})
      setConfirm(false)
      setSuccess('Photocopy and online printing image-page additions saved. Existing bills keep their accepted prices.')
    }catch(e){setError(e instanceof Error?e.message:'Unable to save.')}finally{setBusy(false)}
  }
  if(!data)return <SectionCard className="p-5">{error?<p role="alert">{error}</p>:<p role="status">Loading photocopy and online printing setup…</p>}</SectionCard>
  const monoValue = Number(drafts.imageFeeMono.trim())
  const colorValue = Number(drafts.imageFeeColor.trim())
  return <SectionCard className="max-w-4xl space-y-5 p-4 sm:p-6">
    <div><h2 className="text-lg font-bold">Photocopy and online printing</h2><p className="mt-1 text-sm opacity-75">Both services follow the library’s operating hours and manual open/close toggle. Set image-page additions here.</p><p className="mt-2 text-sm font-semibold">{Number(data.availability.accepting_requests)?'Accepting requests now':data.availability.unavailable_reason||'Closed for new requests'}</p></div>
    <fieldset disabled={busy} className="space-y-5"><legend className="sr-only">Photocopy and online printing setup</legend>
      <section><h3 className="font-semibold">Image-page additions</h3><p className="mt-1 text-sm opacity-75">For both photocopying and online printing, added per eligible image page, per copy, after staff review. Enter a whole peso amount of at least 1 (zero and decimals are not allowed).</p><div className="mt-3 grid gap-3 sm:grid-cols-2">{(['imageFeeMono','imageFeeColor'] as const).map(key=>{
        const label = key==='imageFeeMono'?'Monochrome image page (₱)':'Colored image page (₱)'
        const fieldError = fieldErrors[key]
        const errorId = `${key}-error`
        return <div key={key}><label htmlFor={key} className="block text-sm font-semibold">{label}<RequiredMark /></label><input id={key} aria-required="true" aria-invalid={Boolean(fieldError)} aria-describedby={fieldError?errorId:undefined} className={printField} type="text" inputMode="numeric" value={drafts[key]} onChange={e=>changeDraft(key, e.target.value)}/>{fieldError?<span id={errorId} role="alert" className="mt-1 block text-xs font-medium text-red-700">{fieldError}</span>:null}</div>
      })}</div></section>
    </fieldset>
    {error&&<p role="alert" className="rounded-xl bg-red-700 p-3 text-sm text-white">{error}</p>}{success&&<p role="status" data-tone="success" className="rounded-xl bg-emerald-50 p-3 text-sm text-emerald-950">{success}</p>}
    {confirm&&!hasValidationError?<div className="space-y-3 rounded-xl border border-[#0b5ea2] p-4"><p className="text-sm">Image additions: ₱{monoValue.toFixed(2)} monochrome, ₱{colorValue.toFixed(2)} colored per eligible page. Existing bills stay unchanged.</p><div className="flex flex-wrap gap-2"><Button disabled={busy} onClick={()=>void save()}>{busy?'Saving…':'Confirm and save'}</Button><Button variant="secondary" disabled={busy} onClick={()=>setConfirm(false)}>Go back</Button></div></div>:<Button disabled={busy || hasValidationError} onClick={()=>setConfirm(true)}>Review changes</Button>}
  </SectionCard>
}
