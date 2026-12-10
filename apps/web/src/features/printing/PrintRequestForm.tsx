import { useEffect, useRef, useState, type FormEvent } from 'react'
import { Check, ChevronDown, Eye, Upload } from 'lucide-react'
import { RequiredMark, Button, SectionCard } from '../../components/ui'
import { SelectedFilePreview } from '../../components/SelectedFilePreview'
import { printingApi, type OutputMode, type PricingRule, type PrintQuote, type ServiceStatus } from './printing-api'
import { paperSizeLabel } from './paper-size-presets'
import { PaperSizeIcon, toMillimetres } from './PaperSizeIcon'
import { DocumentPreview } from './DocumentPreview'
import { PrintAnalysisSummary } from './PrintAnalysisSummary'

export const printField='mt-1.5 min-h-11 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-800 outline-none focus-visible:ring-2 focus-visible:ring-[#0b5ea2] dark:border-white/20 dark:bg-[#001633] dark:text-white'
const quantity=(value:string,max:number)=>Number.isInteger(Number(value))&&Number(value)>0&&Number(value)<=max
type QuoteState={file:File|null;kind:string;paper:string;copies:string;mode:string;originals:string;quote:PrintQuote;requestKey:string}

export function PrintRequestForm({service,pricing,onSubmitted,refreshKey=0,libraryClosed=false,libraryClosedReason=''}:{refreshKey?:number;service:ServiceStatus|null;pricing:PricingRule[];onSubmitted:()=>Promise<void>;libraryClosed?:boolean;libraryClosedReason?:string}) {
  const [kind,setKind]=useState<'Print'|'Photocopy'>('Print'),[file,setFile]=useState<File|null>(null)
  const [copies,setCopies]=useState('1'),[originals,setOriginals]=useState('1'),[mode,setMode]=useState<OutputMode>('Monochrome')
  const [paper,setPaper]=useState('A4'),[notes,setNotes]=useState(''),[paymentMethod,setPaymentMethod]=useState<'Cash'|'Online'>('Online'),[result,setResult]=useState<QuoteState|null>(null)
  const [busy,setBusy]=useState(false),[quoting,setQuoting]=useState(false),[error,setError]=useState(''),[success,setSuccess]=useState(''),[attempt,setAttempt]=useState(0),[preview,setPreview]=useState<string|null>(null)
  const [paperMenuOpen, setPaperMenuOpen] = useState(false)
  const paperMenuRef = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!paperMenuOpen) return
    const onPointerDown = (event: PointerEvent) => {
      if (event.target instanceof Node && !paperMenuRef.current?.contains(event.target)) setPaperMenuOpen(false)
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setPaperMenuOpen(false)
    }
    document.addEventListener('pointerdown', onPointerDown)
    document.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('pointerdown', onPointerDown)
      document.removeEventListener('keydown', onKeyDown)
    }
  }, [paperMenuOpen])
  const input=useRef<HTMLInputElement>(null),analysis=useRef<{file:File;paper:string;id:string}|null>(null)
  const choices=pricing.filter(row=>row.print_type==='Monochrome'&&pricing.some(other=>other.paper_size===row.paper_size&&other.print_type==='Colored'))
  const selected=choices.find(row=>row.paper_size===paper),accepting=Boolean(Number(service?.accepting_requests))&&!libraryClosed,maxMb=service?.max_document_mb??4
  const maxPaperReferenceMm = choices.reduce((max, row) => {
    const w = toMillimetres(row.width, row.dimension_unit) ?? 0
    const h = toMillimetres(row.height, row.dimension_unit) ?? 0
    return Math.max(max, w, h)
  }, 594)
  const quote=selected&&quantity(copies,100)&&quantity(originals,500)&&result&&result.file===file&&result.kind===kind&&result.paper===paper&&result.copies===copies&&result.mode===mode&&result.originals===originals?result.quote:null
  const brand=Number(selected?.price_brand_stock_id??0)
  const mono=Number(selected?.price_per_page),color=Number(pricing.find(row=>row.paper_size===paper&&row.print_type==='Colored')?.price_per_page)
  useEffect(()=>{
    let active=true
    setError('');setQuoting(false)
    if(libraryClosed||!selected||kind==='Photocopy'&&!quantity(originals,500)||kind==='Print'&&!file)return
    if(file&&kind==='Print'&&file.size>maxMb*1024*1024){setError(`This file is ${(file.size/(1024*1024)).toFixed(1)} MB. Upload a PDF or DOCX up to ${maxMb} MB.`);return}
    const timer=setTimeout(()=>{
      setQuoting(true)
      const form=new FormData();form.set('service_kind',kind);form.set('number_of_copies',quantity(copies,100)?copies:'1');form.set('print_type',mode);form.set('paper_size',paper);form.set('page_count',originals)
      if(kind==='Print'&&file){const saved=analysis.current;if(saved?.file===file&&saved.paper===paper)form.set('analysis_id',saved.id);else form.set('document',file)}
      void printingApi.quote(form).then(value=>{
        if(!active)return
        if(file&&value.analysis_id)analysis.current={file,paper,id:value.analysis_id}
        setResult({file,kind,paper,copies,mode,originals,quote:value,requestKey:crypto.randomUUID()})
      }).catch(e=>{if(active){setResult(null);setError(e.message);if(e.code==='PRINT_REVIEW_REQUIRED')analysis.current=null}}).finally(()=>{if(active)setQuoting(false)})
    },500)
    return()=>{active=false;clearTimeout(timer)}
  },[file,kind,paper,copies,mode,originals,mono,color,brand,accepting,maxMb,attempt,refreshKey])

  async function submit(event:FormEvent) {
    event.preventDefault();if(!quote||!result||quoting||busy)return
    setBusy(true);setError('');setSuccess('')
    const body=new FormData()
    Object.entries({service_kind:kind,payment_method:paymentMethod,number_of_copies:copies,print_type:mode,paper_size:paper,page_count:String(quote.page_count),analysis_id:quote.analysis_id??'',document_sha256:quote.document_sha256??'',settings_version:String(quote.settings_version),request_key:result.requestKey,quoted_cost:String(quote.calculated_cost),paper_brand_stock_id:String(quote.paper_brand_stock_id??0),quoted_mono_rate:String(quote.pricing?.monoRate),quoted_color_rate:String(quote.pricing?.colorRate),optional_notes:notes}).forEach(([key,value])=>body.set(key,value))
    try {
      await printingApi.submit(body)
      setFile(null);analysis.current=null;setResult(null);setNotes('');if(input.current)input.current.value=''
      setSuccess(quote.needs_review?'Request submitted for page review. The final price will appear in your requests.':paymentMethod==='Cash'?'Request submitted. Pay cash at the library counter to proceed.':'Request submitted. Payment options are available in your requests.')
      await onSubmitted()
    }catch(e){setError(e instanceof Error?e.message:'Unable to submit request.');await onSubmitted();if((e as {code?:string}).code==='PRINT_REVIEW_REQUIRED'){analysis.current=null;setAttempt(value=>value+1)}}finally{setBusy(false)}
  }
  return <SectionCard className="h-fit p-4 sm:p-5">
    <div className="mb-4 flex flex-wrap items-center justify-between gap-2"><h2 className="font-bold">New request</h2><span className="rounded-full border px-2 py-1 text-xs">{service?(accepting?'Accepting requests':'Closed for new requests'):'Checking availability…'}</span></div>
    {libraryClosed&&<div role="status" className="mb-4 rounded-xl border border-[#fde68a] bg-[#fffbeb] p-3 text-sm text-[#92400e] dark:border-[rgba(251,191,36,0.35)] dark:bg-[rgba(180,83,9,0.24)] dark:text-[#fcd34d]"><p>The library is currently closed{libraryClosedReason?` (${libraryClosedReason})`:''}. Sending new print or photocopy requests is disabled until the library reopens.</p></div>}
    {!libraryClosed&&!accepting&&service&&<div role="status" className="mb-4 rounded-xl border border-[#fde68a] bg-[#fffbeb] p-3 text-sm text-[#92400e] dark:border-[rgba(251,191,36,0.35)] dark:bg-[rgba(180,83,9,0.24)] dark:text-[#fcd34d]"><p>{service.unavailable_reason||'New requests are temporarily paused.'}</p>{service.next_opening&&<p className="mt-1">Next opening: {new Date(service.next_opening).toLocaleString('en-PH',{timeZone:'Asia/Manila'})}</p>}<p className="mt-1">Existing requests and payments remain available.</p></div>}
    {success&&<p role="status" data-tone="success" className="mb-3 rounded-xl border border-[#bbf7d0] bg-[#f0fdf4] p-3 text-sm text-[#166534] dark:border-[rgba(74,222,128,0.35)] dark:bg-[rgba(22,101,52,0.28)] dark:text-[#86efac]">{success}</p>}
    <form onSubmit={submit} className="space-y-4">
      <fieldset disabled={busy||libraryClosed} className="space-y-4 disabled:opacity-70">
        <legend className="sr-only">Request details</legend>
        <div className="grid grid-cols-2 gap-2" aria-label="Service"><Button type="button" variant={kind==='Print'?'primary':'secondary'} aria-pressed={kind==='Print'} onClick={()=>setKind('Print')}>Print</Button><Button type="button" variant={kind==='Photocopy'?'primary':'secondary'} aria-pressed={kind==='Photocopy'} onClick={()=>setKind('Photocopy')}>Photocopy</Button></div>
        {kind==='Print'?<><label className="block text-sm font-semibold">Document<RequiredMark /><input aria-required="true" ref={input} type="file" aria-label="Print document" accept=".pdf,.docx" onChange={event=>{setFile(event.target.files?.[0]??null);analysis.current=null;setResult(null)}} className="mt-2 block w-full rounded-[8px] border border-dashed border-[var(--sl-border-strong)] p-3 text-sm text-[var(--sl-text)] file:mr-3 file:rounded-[6px] file:border-0 file:bg-[#0b5ea2]/12 file:px-3 file:py-1.5 file:text-xs file:font-semibold file:text-[#0b5ea2] dark:file:bg-[#0b5ea2]/35 dark:file:text-[#bfdbfe]"/><span className="mt-1 block text-xs font-normal text-[var(--sl-text-muted)]">PDF or DOCX, maximum {maxMb} MB</span></label><SelectedFilePreview file={file} display="icon" onRemove={()=>{setFile(null);analysis.current=null;setResult(null);if(input.current)input.current.value=''}} disabled={busy}/></>:<><p className="rounded-[8px] bg-[var(--sl-bg-subtle)] p-3 text-sm text-[var(--sl-text-secondary)]">Bring the physical originals to the library. Staff verifies the pages before you confirm the final price.</p><label className="block text-sm font-semibold">Original pages<RequiredMark /><input aria-required="true" className={printField} type="number" min={1} max={500} aria-invalid={Boolean(originals&&!quantity(originals,500))} aria-describedby={originals&&!quantity(originals,500)?'print-originals-error':undefined} value={originals} onChange={e=>setOriginals(e.target.value)}/>{originals&&!quantity(originals,500)?<span id="print-originals-error" className="field-error mt-1 block text-[13px] font-medium">Enter between 1 and 500 pages.</span>:null}</label></>}
        <fieldset className="space-y-2 rounded-[8px] border border-[var(--sl-border)] p-3"><legend className="px-1 text-sm font-semibold">How will you pay?<RequiredMark /></legend><label className="flex items-center gap-2 text-sm"><input type="radio" name="print-payment-method" required value="Cash" checked={paymentMethod==='Cash'} onChange={()=>setPaymentMethod('Cash')}/>Pay at the library counter (cash)</label><label className="flex items-center gap-2 text-sm"><input type="radio" name="print-payment-method" required value="Online" checked={paymentMethod==='Online'} onChange={()=>setPaymentMethod('Online')}/>Pay with GCash</label></fieldset>
        <div className="grid grid-cols-2 gap-3"><label className="text-sm font-semibold">Copies<RequiredMark /><input aria-required="true" className={printField} type="number" min={1} max={100} aria-invalid={Boolean(copies&&!quantity(copies,100))} aria-describedby={copies&&!quantity(copies,100)?'print-copies-error':undefined} value={copies} onChange={e=>setCopies(e.target.value)}/>{copies&&!quantity(copies,100)?<span id="print-copies-error" className="field-error mt-1 block text-[13px] font-medium">Enter between 1 and 100 copies.</span>:null}</label><div className="text-sm font-semibold">{kind==='Print'?'Pages in document':'Original pages'}<p aria-label="Pages in document" aria-live="polite" className={`${printField} flex items-center`}>{(result?.file===file&&result?.paper===paper?result?.quote.page_count:null)??(quoting?'Reading…':'—')}</p></div></div>
        <label className="block text-sm font-semibold">Output<RequiredMark /><select aria-required="true" className={printField} value={mode} onChange={e=>setMode(e.target.value as OutputMode)}><option value="Monochrome">Monochrome</option><option value="Colored">Colored</option><option value="Automatic">Automatic · color only where needed</option></select></label>
        <div ref={paperMenuRef} className="relative">
          <span className="block text-sm font-semibold">Paper size<RequiredMark /></span>
          <select aria-required="true" aria-label="Paper size" tabIndex={-1} className="sr-only" value={paper} onChange={e=>setPaper(e.target.value)}>
            {!selected&&<option value={paper}>{paper} · Unavailable</option>}
            {choices.map(row=><option key={row.paper_size} value={row.paper_size}>{paperSizeLabel(row.paper_size,row)} · ₱{Number(row.price_per_page).toFixed(2)}/page</option>)}
          </select>
          <button
            type="button"
            disabled={!accepting || busy}
            aria-haspopup="listbox"
            aria-expanded={paperMenuOpen}
            onClick={() => setPaperMenuOpen(open => !open)}
            className={`${printField} flex items-center justify-between gap-2.5 text-left`}
          >
            <span className="flex min-w-0 flex-1 items-center gap-2.5">
              <PaperSizeIcon
                name={paper}
                width={selected?.width}
                height={selected?.height}
                unit={selected?.dimension_unit}
                maxReferenceMm={maxPaperReferenceMm}
              />
              <span className="min-w-0 flex-1 truncate font-medium">
                {selected
                  ? `${paperSizeLabel(selected.paper_size, selected)} · ₱${Number(selected.price_per_page).toFixed(2)}/page`
                  : `${paper} · Unavailable`}
              </span>
            </span>
            <ChevronDown size={16} aria-hidden="true" className={`shrink-0 opacity-70 transition-transform ${paperMenuOpen ? 'rotate-180' : ''}`} />
          </button>
          {paperMenuOpen ? (
            <div
              role="listbox"
              aria-label="Paper size options"
              className="absolute left-0 right-0 z-40 mt-1.5 max-h-72 overflow-y-auto rounded-xl border border-[var(--sl-border-strong)] bg-[var(--sl-bg-elevated)] p-1.5 shadow-[var(--sl-shadow-l)]"
            >
              {choices.map(row => {
                const isCurrent = row.paper_size === paper
                return (
                  <button
                    key={row.paper_size}
                    type="button"
                    onClick={() => {
                      setPaper(row.paper_size)
                      setPaperMenuOpen(false)
                    }}
                    className={`flex w-full items-center justify-between gap-3 rounded-lg px-2.5 py-2 text-left text-sm transition ${
                      isCurrent
                        ? 'bg-[#0b5ea2]/12 font-semibold text-[#0b5ea2] dark:bg-sky-400/15 dark:text-sky-200'
                        : 'text-[var(--sl-text)] hover:bg-[var(--sl-bg-hover)]'
                    }`}
                  >
                    <span className="flex min-w-0 flex-1 items-center gap-3">
                      <PaperSizeIcon
                        name={row.paper_size}
                        width={row.width}
                        height={row.height}
                        unit={row.dimension_unit}
                        maxReferenceMm={maxPaperReferenceMm}
                      />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate font-semibold text-[var(--sl-text-header)]">
                          {paperSizeLabel(row.paper_size, row)}
                        </span>
                        <span className="block text-xs tabular-nums text-[var(--sl-text-secondary)]">
                          ₱{Number(row.price_per_page).toFixed(2)}/page
                        </span>
                      </span>
                    </span>
                    {isCurrent ? <Check size={16} aria-hidden="true" className="shrink-0" /> : null}
                  </button>
                )
              })}
            </div>
          ) : null}
        </div>
        {selected&&<div aria-label="Paper printing prices" className="rounded-xl border border-[var(--sl-border)] bg-[var(--sl-bg-subtle)] p-3 text-sm text-[var(--sl-text)]"><p className="font-semibold text-[var(--sl-text-header)]">{selected.paper_brand?`Loaded paper: ${selected.paper_brand}`:'Current paper rate'}</p><p className="mt-1 flex flex-wrap gap-x-3 tabular-nums text-[var(--sl-text-secondary)]"><span>Monochrome: <strong className="text-[var(--sl-text-header)]">₱{mono.toFixed(2)}/page</strong></span><span>Colored: <strong className="text-[var(--sl-text-header)]">₱{color.toFixed(2)}/page</strong></span></p></div>}
        {quoting&&<p role="status" className="text-sm">Reading pages and calculating price…</p>}
        {error&&<div role="alert" className="rounded-xl bg-red-700 p-3 text-sm text-white"><p>{error}</p><button type="button" className="mt-2 min-h-11 underline" onClick={()=>setAttempt(value=>value+1)}>Retry quote</button></div>}
        {quote&&<>{!quote.pricing&&<p className="text-lg font-bold tabular-nums">₱{Number(quote.calculated_cost).toFixed(2)}</p>}<PrintAnalysisSummary bill={quote.pricing} pages={quote.pages} review={quote.needs_review}/>{quote.preview_url&&<Button type="button" variant="secondary" className="w-full" onClick={()=>setPreview(quote.preview_url!)}><Eye size={16}/>Preview document</Button>}<p className="text-xs opacity-75">{quote.total_sheets} sheets · {quote.printable_file_name}{kind==='Print'&&file?.name!==quote.printable_file_name?' · Converted for printing':''}</p></>}
        <label className="block text-sm font-semibold">Notes <span className="font-normal">(optional)</span><textarea className={printField} maxLength={1000} value={notes} onChange={e=>setNotes(e.target.value)}/></label>
      </fieldset>
      <Button type="submit" className="w-full" disabled={busy||quoting||!quote||!accepting}><Upload size={16}/>{busy?'Submitting…':quote?.needs_review?'Submit for page review':'Submit print request'}</Button>
    </form>
    <DocumentPreview url={preview} onClose={()=>setPreview(null)}/>
  </SectionCard>
}
