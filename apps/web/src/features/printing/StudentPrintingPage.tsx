
import { usePaymentUpdates } from '../payments/payment-updates'
import {Link} from 'react-router-dom'
import {getCurrentIdentity} from '../auth/auth-storage'
import { PrintingInvoice } from './PrintingInvoice'
import { PaymentAction } from '../payments/PaymentAction'
import {paymentsApi} from '../payments/payments-api'
import {paymentResultPath} from '../payments/payment-navigation'
import { CheckCircle2, Clock3, Download, Eye, FileText, RotateCcw } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { PrintRequestForm } from './PrintRequestForm'
import { PrintAnalysisSummary } from './PrintAnalysisSummary'
import { PrintRefundRequestDialog } from './PrintRefundRequestDialog'
import { PrintingDialog } from './PrintingDialog'
import { DocumentPreview } from './DocumentPreview'
import { Button, LumoDialog, PageHeader, SectionCard, StatusBadge } from '../../components/ui'
import { printingApi, printingRefundsApi, type PricingRule, type PrintRequest, type ServiceStatus } from './printing-api'
import { RefreshButton } from '../../components/RefreshButton'
import { useLibraryOpenStatus } from '../notifications/useLibraryOpenStatus'

const REQUESTS_PER_PAGE = 3
export function StudentPrintingPage(){
  const [requestPage,setRequestPage]=useState(1)
  const [service,setService]=useState<ServiceStatus|null>(null)
  const [requests,setRequests]=useState<PrintRequest[]>([])
  const [paymentVersion,setPaymentVersion]=useState(0),[quoteRefresh,setQuoteRefresh]=useState(0)
  const refreshFlight=useRef<Promise<void>|null>(null)
  const prefix=getCurrentIdentity()?.role==='Faculty'?'/faculty':'/student'
  const [pricing,setPricing]=useState<PricingRule[]>([])
  const libraryStatus=useLibraryOpenStatus()
  const [loading,setLoading]=useState(true),[error,setError]=useState(''),[success,setSuccess]=useState('')
  const [preview,setPreview]=useState<string|null>(null),[acceptingRow,setAcceptingRow]=useState<PrintRequest|null>(null),[acceptBusy,setAcceptBusy]=useState(false)
  const [refundingRow,setRefundingRow]=useState<PrintRequest|null>(null)
  const [refundProofId,setRefundProofId]=useState<string|null>(null)
  const [refundActionBusy,setRefundActionBusy]=useState(false)
  const load=()=>{
    if(refreshFlight.current)return refreshFlight.current
    refreshFlight.current=(async()=>{
      setError('')
      const results=await Promise.allSettled([
        printingApi.serviceStatus().then(setService),
        printingApi.pricing().then(setPricing),
        paymentsApi.sync().catch(()=>undefined).then(()=>printingApi.mine()).then(rows=>{setRequests(rows);setPaymentVersion(value=>value+1)}),
      ])
      const messages=results.flatMap(result=>result.status==='rejected'?[result.reason instanceof Error?result.reason.message:'Unable to load printing service.']:[])
      setError([...new Set(messages)].join(' '));setLoading(false)
    })().finally(()=>{refreshFlight.current=null})
    return refreshFlight.current
  }
  useEffect(()=>{void load()},[])
  usePaymentUpdates(load)
  const acceptPrice=async()=>{if(!acceptingRow)return;setAcceptBusy(true);setError('');try{await printingApi.acceptPrice(acceptingRow);setAcceptingRow(null);setSuccess('Price accepted. Payment options are now available.');await load()}catch(e){setError(e instanceof Error?e.message:'Unable to accept price.');await load()}finally{setAcceptBusy(false)}}
  const cancel=async(id:number)=>{setError('');try{await printingApi.cancel(id);await load()}catch(e){setError(e instanceof Error?e.message:'Unable to cancel request.')}}
  const cancelRefund=async(refundId:string)=>{setRefundActionBusy(true);setError('');try{await printingRefundsApi.borrowerCancel(refundId);setSuccess('Refund request cancelled. Your print job can now proceed.');await load()}catch(e){setError(e instanceof Error?e.message:'Unable to cancel refund request.')}finally{setRefundActionBusy(false)}}
  const downloadRefundPdf=async(refundId:string,refundNumber:string)=>{setError('');try{await printingRefundsApi.downloadPdf(refundId,refundNumber,false)}catch(e){setError(e instanceof Error?e.message:'Unable to download refund record PDF.')}}

  const totalRequestPages = Math.max(1, Math.ceil(requests.length / REQUESTS_PER_PAGE))
  const safeRequestPage = Math.min(requestPage, totalRequestPages)
  const pageStartIndex = (safeRequestPage - 1) * REQUESTS_PER_PAGE
  const pagedRequests = requests.slice(pageStartIndex, pageStartIndex + REQUESTS_PER_PAGE)
  return <>
    <PageHeader eyebrow="Online service" title="Printing service" action={<RefreshButton onRefresh={()=>{void load();setQuoteRefresh(v=>v+1)}} variant="secondary" />}/>
    {error&&<div role="alert" className="mb-4 rounded-xl bg-red-700 p-3 text-sm font-bold text-white">{error}</div>}
    {success&&<div role="status" data-tone="success" className="mb-4 flex gap-2 rounded-xl bg-emerald-50 p-3 text-sm font-bold text-emerald-900"><CheckCircle2 size={17}/>{success}</div>}
    <div className="grid gap-5 xl:grid-cols-[minmax(320px,420px)_minmax(0,1fr)]">
      <PrintRequestForm service={service} pricing={pricing} onSubmitted={()=>{setRequestPage(1);return load()}} refreshKey={quoteRefresh} libraryClosed={libraryStatus.closed} libraryClosedReason={libraryStatus.reason}/>
      <SectionCard className="overflow-hidden"><div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#0b5ea2]/15 p-5"><h2 className="font-bold text-[#0b5ea2]">My print requests</h2>{!loading&&requests.length>0?<span className="text-xs font-medium tabular-nums text-[var(--sl-text-secondary)]">Showing {pageStartIndex+1}–{Math.min(pageStartIndex+REQUESTS_PER_PAGE,requests.length)} of {requests.length}</span>:null}</div><div className="divide-y divide-[#0b5ea2]/10">{loading?<p className="p-10 text-center text-[#0b5ea2]">Loading requests…</p>:requests.length===0?<p className="p-10 text-center font-semibold text-[#0b5ea2]">No print requests yet.</p>:pagedRequests.map(r=>{const hasPaidBalance=Number(r.amount_paid??0)>0||['Paid','Partially Paid'].includes(r.payment_status);const canRequestRefund=r.job_status==='Pending'&&hasPaidBalance&&!r.open_refund_id&&r.payment_status!=='Refunded';return <div key={r.request_id} className="p-5"><PrintingInvoice request={r} /><div className="flex flex-col gap-3 sm:flex-row sm:items-center"><span className="rounded-xl bg-[#0b5ea2]/5 p-3 text-[#0b5ea2]"><FileText size={20}/></span><div className="min-w-0 flex-1"><p className="truncate font-bold text-[#0b5ea2]">{r.file_name}{r.documents_expired_at?<span className="ml-2 text-xs font-normal">Document expired · history retained</span>:null}</p><p className="mt-1 text-xs text-[#0b5ea2]/65">{r.service_kind??'Print'} · {r.page_count} pages · {r.number_of_copies} copies · {r.output_mode??r.print_type} · {r.paper_size}</p></div><div className="flex items-center gap-2"><StatusBadge status={r.payment_status}/><StatusBadge status={r.job_status}/></div></div><div className="mt-3 flex flex-wrap items-center justify-between gap-2"><p className="font-bold text-[#0b5ea2]">Total ₱{Number(r.calculated_cost).toFixed(2)}{r.payment_status==='Partially Paid'&&<span className="ml-3 text-sm">Due ₱{Number(r.balance??r.calculated_cost).toFixed(2)}</span>}</p><div className="flex flex-wrap gap-2">{r.localPaymentId&&<Link className="inline-flex min-h-11 items-center rounded-xl border px-4 text-sm font-semibold" to={paymentResultPath({paymentId:r.localPaymentId})}>View payment</Link>}{r.print_receipt_id&&<Link className="inline-flex min-h-11 items-center rounded-xl border px-4 text-sm font-semibold" to={prefix+'/transactions?search='+encodeURIComponent(r.receipt_number??'')}>View payment record</Link>}{r.job_status==='Pending'&&r.payment_status==='Unpaid'&&<Button variant="secondary" onClick={()=>void cancel(r.request_id)}>Cancel</Button>}{canRequestRefund&&<Button variant="secondary" onClick={()=>setRefundingRow(r)}><RotateCcw size={15} aria-hidden="true"/>Request refund</Button>}</div></div>{r.open_refund_id&&<div role="status" className="mt-3 flex flex-wrap items-center justify-between gap-3 rounded-[8px] border border-[#fde68a] bg-[#fffbeb] p-3 text-sm text-[#92400e] dark:border-[rgba(251,191,36,0.35)] dark:bg-[rgba(180,83,9,0.24)] dark:text-[#fcd34d]"><div className="flex items-center gap-2"><Clock3 size={16} aria-hidden="true"/><span>{r.open_refund_status==='Approved'?'Refund approved — awaiting payout. Your print job remains paused.':'Refund requested — your print job is paused while the Librarian reviews your request.'}</span></div>{r.open_refund_status==='Requested'&&<Button size="sm" variant="secondary" disabled={refundActionBusy} onClick={()=>void cancelRefund(r.open_refund_id!)}>Cancel request</Button>}</div>}{r.latest_refund_status==='Completed'&&r.latest_refund_id&&<div role="status" data-tone="success" className="mt-3 flex flex-wrap items-center justify-between gap-3 rounded-[8px] border border-[#bbf7d0] bg-[#f0fdf4] p-3 text-sm text-[#166534] dark:border-[rgba(74,222,128,0.35)] dark:bg-[rgba(22,101,52,0.24)] dark:text-[#86efac]"><div className="flex items-center gap-2"><CheckCircle2 size={16} aria-hidden="true"/><span><strong>Refund completed</strong>{r.latest_refund_number?` (${r.latest_refund_number})`:''} · ₱{Number(r.refunded_amount??r.calculated_cost).toFixed(2)} returned via {r.latest_refund_method??'library counter'}.</span></div><div className="flex flex-wrap gap-2"><Button size="sm" variant="secondary" onClick={()=>void downloadRefundPdf(r.latest_refund_id!,r.latest_refund_number??'printing-refund')}><Download size={14} aria-hidden="true"/>Download refund record (PDF)</Button>{r.latest_refund_has_proof&&<Button size="sm" variant="secondary" onClick={()=>setRefundProofId(r.latest_refund_id!)}><Eye size={14} aria-hidden="true"/>View GCash refund proof</Button>}</div></div>}{r.pricing_review_state&&r.pricing_review_state!=='Ready'&&r.job_status!=='Cancelled'&&<div className="mt-3 rounded-xl border p-3 text-sm"><p className="font-semibold">{r.pricing_review_state==='Pending'?'Waiting for staff page review':'Final price ready for your confirmation'}</p>{r.pricing_review_state==='Awaiting confirmation'&&<><PrintAnalysisSummary bill={r.pricing_snapshot} pages={r.page_findings}/><Button className="mt-3" onClick={()=>setAcceptingRow(r)}>Review final price</Button></>}</div>}{!r.documents_expired_at&&r.service_kind!=='Photocopy'&&<Button variant="secondary" className="mt-3" onClick={()=>setPreview(`/api/v1/printing/requests/${r.request_id}/preview`)}>Preview document</Button>}{(!r.pricing_review_state||r.pricing_review_state==='Ready')&&['Unpaid','Partially Paid'].includes(r.payment_status)&&r.job_status!=='Cancelled'?(r.preferred_payment_method==='Cash'?<p className="mt-3 rounded-xl border border-slate-200 bg-slate-50 p-3 text-sm text-slate-800">Selected payment: <strong>Pay cash at library counter</strong>. Present this request to library staff to settle in cash.</p>:<PaymentAction kind="Printing" targetId={r.request_id} title={r.file_name} refreshKey={paymentVersion} onUpdated={()=>void load()}/>):null}</div>})}</div>{!loading&&totalRequestPages>1?<nav aria-label="Print request pages" className="flex flex-wrap items-center justify-between gap-3 border-t border-[var(--sl-border)] px-5 py-3 text-xs"><span className="tabular-nums text-[var(--sl-text-secondary)]">Page {safeRequestPage} of {totalRequestPages}</span><div className="flex items-center gap-2"><Button variant="secondary" size="sm" disabled={safeRequestPage<=1} onClick={()=>setRequestPage(p=>Math.max(1,p-1))}>Previous</Button><Button variant="secondary" size="sm" disabled={safeRequestPage>=totalRequestPages} onClick={()=>setRequestPage(p=>Math.min(totalRequestPages,p+1))}>Next</Button></div></nav>:null}</SectionCard>
    </div>
    <DocumentPreview url={preview} onClose={()=>setPreview(null)}/>
    {refundingRow&&<PrintRefundRequestDialog request={refundingRow} onClose={()=>setRefundingRow(null)} onSubmitted={()=>{setSuccess('Refund request submitted. Your print job is paused until reviewed.');return load()}}/>}
    {refundProofId&&<LumoDialog title="GCash refund proof" description="Proof screenshot uploaded by the Librarian when completing your refund." onClose={()=>setRefundProofId(null)} footer={<div className="flex flex-wrap justify-end gap-2"><Button variant="secondary" onClick={()=>void printingRefundsApi.downloadProofPng(refundProofId,null,false).catch(e=>setError(e instanceof Error?e.message:'The GCash refund receipt PNG could not be downloaded.'))}><Download size={14} aria-hidden="true"/>Download GCash receipt (PNG)</Button><Button variant="secondary" onClick={()=>setRefundProofId(null)}>Close</Button></div>}><div className="flex justify-center rounded-[8px] border border-[var(--sl-border)] bg-[var(--sl-bg-subtle)] p-3"><img src={printingRefundsApi.proofImageUrl(refundProofId,false)} alt="Librarian GCash refund confirmation screenshot" className="max-h-96 w-auto rounded object-contain"/></div></LumoDialog>}
    {acceptingRow&&<PrintingDialog title="Confirm final price" onClose={()=>{if(!acceptBusy)setAcceptingRow(null)}}><p className="mb-3 text-sm">Request #{acceptingRow.request_id} · {acceptingRow.file_name}</p><PrintAnalysisSummary bill={acceptingRow.pricing_snapshot} pages={acceptingRow.page_findings}/><p className="my-4 text-sm">Accept this price to enable payment. You can cancel an unpaid request instead.</p><Button disabled={acceptBusy} className="w-full" onClick={()=>void acceptPrice()}>{acceptBusy?'Saving…':`Accept ₱${Number(acceptingRow.calculated_cost).toFixed(2)}`}</Button></PrintingDialog>}
    <p className="mt-5 text-sm opacity-75">All your paid and pending payment records are in <Link className="font-semibold underline" to={prefix+'/transactions'}>Payment records</Link>.</p>
  </>
}
