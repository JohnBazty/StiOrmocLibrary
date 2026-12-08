import { getCsrfToken } from '../auth/auth-storage'
import { notifyPaymentUpdate } from '../payments/payment-updates'
import type {PaperDimensions} from './paper-size-presets'

export type ServiceStatus={accepting_requests:number|boolean;unavailable_reason:string|null;updated_at?:string|null;docx_auto_count_available?:boolean;max_document_mb?:number;next_opening?:string|null;manually_accepting_requests?:number}
export type PricingRule=PaperDimensions&{pricing_rule_id:number;print_type:'Colored'|'Monochrome';paper_size:string;price_per_page:number|string;price_brand_stock_id?:number|null;paper_brand?:string|null}
export type OutputMode='Monochrome'|'Colored'|'Automatic'
export type PageFinding={page:number;hasImage:boolean;hasGraphics?:boolean;hasColor:boolean;imageReview:boolean}
export type PrintBill={monoPages:number;colorPages:number;images:number[];pageCount:number;coloredPages:number[];baseCentavos:number;imageCentavos:number;totalCentavos:number;monoRate:number;colorRate:number;imageFeeMono:number;imageFeeColor:number;settingsVersion:number;mode:OutputMode;copies:number}
export type PrintSetup={version:number;imageFeeMono:number;imageFeeColor:number;scheduleEnabled:boolean;weekly:Array<{day:number;opens:string;closes:string}>;exceptions:Array<{date:string;windows:Array<{opens:string;closes:string}>;reason:string}>;availability:ServiceStatus}
export type PrintQuote={analysis_id?:string|null;settings_version?:number;preview_url?:string|null;pages?:PageFinding[];needs_review?:boolean;pricing?:PrintBill;price_per_page?:number;paper_brand_stock_id?:number|null;paper_brand?:string|null;page_count:number;total_sheets:number;calculated_cost:number;document_sha256:string;printable_file_name:string}
export type PrintRequest={preferred_payment_method?:'Cash'|'Online';pending_gcash_submission_id?:string|null;open_refund_id?:string|null;open_refund_status?:'Requested'|'Approved'|null;latest_refund_id?:string|null;latest_refund_status?:'Requested'|'Approved'|'Completed'|'Rejected'|'Cancelled'|null;latest_refund_number?:string|null;latest_refund_method?:'Cash'|'GCash'|null;latest_refund_has_proof?:boolean;refunded_amount?:number|string;documents_expired_at?:string|null;document_retention_hold?:boolean;request_id:number;row_version?:number;paper_brand_snapshot?:string|null;service_kind?:'Print'|'Photocopy';output_mode?:OutputMode;pricing_review_state?:'Ready'|'Pending'|'Awaiting confirmation';pricing_snapshot?:PrintBill;page_findings?:PageFinding[];localPaymentId?:string;full_name?:string;school_id?:string;user_role?:string;file_name:string;number_of_copies:number;print_type:string;paper_size:string;page_count:number;total_sheets:number;calculated_cost:number|string;refund_pending?:boolean;amount_paid?:number|string;balance?:number|string;deferred_version?:number;deferred_reason?:string;agreed_payment_date?:string|null;deferred_approved_at?:string;deferred_acknowledged_at?:string;deferred_revoked_at?:string;pay_later_accepted?:boolean;proof_payment_id?:string;payment_status:'Unpaid'|'Partially Paid'|'Paid'|'Refund pending'|'Refunded';job_status:'Pending'|'Printing'|'Ready for Pickup'|'Completed'|'Cancelled';created_at:string;cancelled_reason?:string|null;print_receipt_id?:number|null;receipt_number?:string|null;verification_code?:string|null;receipt_status?:'Issued'|'Reversed'|null;receipt_issued_at?:string|null}
export type PrintingRefund={refundId:string;refundNumber:string|null;requestId:number;userId:number;initiatedBy:'Borrower'|'Librarian';refundMethod:'Cash'|'GCash';refundAmountPhp:number;reason:string;recipientGcashName:string|null;recipientGcashMobileMasked:string|null;recipientGcashMobile?:string|null;refundStatus:'Requested'|'Approved'|'Completed'|'Rejected'|'Cancelled';reviewedByName:string|null;reviewedAt:string|null;reviewNote:string|null;completedByName:string|null;completedAt:string|null;completionNote:string|null;gcashRefundReference:string|null;hasProofImage:boolean;version:number;studentName:string|null;schoolId:string|null;fileName:string|null;jobStatus:string|null;paymentStatus:string|null;createdAt:string;updatedAt:string;events?:Array<{eventId:number;eventType:string;details:Record<string,unknown>;actorName:string;createdAt:string}>}
export type PrintingReceipt={balance_before?:number;balance_after?:number;print_receipt_id:number;request_id:number;receipt_number:string;verification_code:string;receipt_status:'Issued'|'Reversed';document_label?:string;student_name:string;school_id:string;file_name:string;page_count:number;number_of_copies:number;total_sheets:number;print_type:string;paper_size:string;amount_received:number|string;payment_method:string;transaction_fee_centavos?:number;total_received?:number;confirmation_source?:string;received_by:string;received_at:string}
export type PrintCashPayment={request_id:number;payment_status:'Paid'|'Partially Paid';balance:number;amount_paid:number;receipt:PrintingReceipt}
export type PrintSummary={localPreview?:boolean;pending_jobs:number;printing_jobs:number;ready_jobs:number;completed_today:number;unpaid_jobs:number;revenue_today:number;service_status:ServiceStatus}
export type InkColorType={ink_color_type_id:number;cartridge_type:string;color_variation:string}
export type InkStock={ink_id:number;brand?:string|null;cartridge_type:string;color_variation:string;available_bottles:number;low_stock_threshold_bottles:number;cost_per_bottle:number|string;is_low:number}
export type PaperBrandStock={paper_brand_stock_id:number;brand:string;unopened_reams:number;average_expense_cost:number|string;monochrome_price?:number|string|null;colored_price?:number|string|null}
export type PaperStock=PaperDimensions&{paper_stock_id:number;paper_size_dimension:string;unopened_reams:number|string;remaining_reams:number|string;low_stock_threshold_reams:number|string;average_expense_cost:number|string;is_low:number;brands?:PaperBrandStock[];loaded_paper_brand_stock_id?:number|null;loaded_paper_brand?:string|null;configuration_version?:number;monochrome_price?:number|string|null;colored_price?:number|string|null;is_active?:boolean;sheets_per_ream?:number}
export type PaperSize=PaperStock&{configuration_version:number;width:number|string|null;height:number|string|null;dimension_unit:'mm'|'cm'|'in'|null;monochrome_price:number|string|null;colored_price:number|string|null}
export type PaperDefinitionInput={name?:string;width:string;height:string;configuration_version?:number}
export type PaperStockSettings={configuration_version:number;sheets_per_ream:number;low_stock_threshold_reams:number;monochrome_price:string;colored_price:string;is_active:boolean}
export type PaperSizeInput={name?:string;configuration_version?:number;sheets_per_ream:number;low_stock_threshold_reams:number;is_active:boolean;width:string;height:string;monochrome_price:string;colored_price:string;initial_reams?:number;unit_cost?:string}
export type SupplyData={ink:InkStock[];paper:PaperStock[];summary:{low_ink_items:number;low_paper_items:number;monthly_expense:number}}
export type FinancePeriod='daily'|'weekly'|'monthly'
export type FinanceFilters={period:FinancePeriod;date:string;month:string;week:number}
export type FinanceSummary={period:FinancePeriod;label:string;from:string;to:string;revenue:number;ink_expenses:number;paper_expenses:number;total_expenses:number;net_result:number;profit_margin:number;indicator:'Net gain'|'Net loss'|'Break-even'}
export type FinanceEntry={entry_date:string;entry_name:string;entry_type:'Revenue'|'Ink restock'|'Paper restock';quantity:string;unit_cost:number|string;revenue:number|string;expense:number|string;net_impact:number|string;recorded_by:string|null}
export type RevenueSummary={period:FinancePeriod;label:string;from:string;to:string;paid_requests:number;total_sheets:number;total_copies:number;total_revenue:number}
export type RevenueEntry={collection_id?:string;payment_method?:string;received_at:string;request_id:number;full_name:string;school_id:string;file_name:string;print_type:string;paper_size:string;page_count:number;number_of_copies:number;total_sheets:number;amount_paid:number|string;received_by:string|null}
export type ExpenseSummary={period:FinancePeriod;label:string;from:string;to:string;restock_entries:number;ink_expenses:number;paper_expenses:number;total_expenses:number}
export type RestockEntry={created_at:string;supply_type:'Ink'|'Paper';supply_name:string;quantity:number|string;unit:string;unit_cost:number|string;total_expense:number|string;balance_before:number|string|null;balance_after:number|string|null;recorded_by:string|null}
export type StockUsageEntry={created_at:string;supply_type:'Ink'|'Paper';supply_name:string;activity_code:'LoadedIntoPrinter'|'OpenedReam';quantity:number|string;unit:string;balance_before:number|string;balance_after:number|string;recorded_by:string|null}

let csrfToken:string|null=null
function headers(accept='application/json'){const h=new Headers({Accept:accept}),token=getCsrfToken();if(token)h.set('X-CSRF-Token', token);return h}
async function ensureCsrf(){if(getCsrfToken()||csrfToken)return;const r=await fetch('/api/auth/csrf',{credentials:'include',headers:{Accept:'application/json'}}),p=await r.json() as {csrfToken?:string;message?:string};if(!r.ok||!p.csrfToken)throw new Error(p.message??'Unable to start a secure request.');csrfToken=p.csrfToken}
async function request<T>(url:string,options:RequestInit={}){
  const mutating=Boolean(options.method&&options.method!=='GET')
  if(mutating)await ensureCsrf()
  const h=headers()
  if(!(options.body instanceof FormData)&&options.body)h.set('Content-Type','application/json')
  if(csrfToken&&!getCsrfToken())h.set('x-csrf-token',csrfToken)
  const r=await fetch(url,{...options,credentials:'include',headers:h})
  const p=await r.json().catch(()=>null) as {data?:T;message?:string;code?:string;meta?:{pagination?:{page:number;limit:number;total:number;total_pages:number}}}|null
  if(!r.ok)throw Object.assign(new Error(p?.message??'The printing service is temporarily unavailable. Please try again.'),{code:p?.code})
  if(!p||p.data==null)throw new Error('The printing service returned an incomplete response. Please try again.')
  if(mutating && /\/(?:payments|cash-payment)(?:\/|$)/.test(url))notifyPaymentUpdate()
  return{data:p.data as T,meta:p.meta}
}
async function download(url:string,name:string,accept:string,expected?:string){const r=await fetch(url,{credentials:'include',headers:headers(accept)});if(!r.ok){const p=await r.json().catch(()=>({})) as {message?:string};throw new Error(p.message??'Unable to download the file.')}const contentType=r.headers.get('content-type')??'';if(expected&&!contentType.includes(expected))throw new Error('The server returned an invalid download.');const blob=await r.blob(),objectUrl=URL.createObjectURL(blob),link=document.createElement('a');link.href=objectUrl;link.download=name;document.body.appendChild(link);link.click();link.remove();setTimeout(()=>URL.revokeObjectURL(objectUrl),1000)}
function filterParams(filters:FinanceFilters){const value=new URLSearchParams({period:filters.period,date:filters.date,month:filters.month});if(filters.period==='weekly')value.set('week',String(filters.week));return value}

export type PrintQueueFilters = {q:string;status:string;payment:string;scope?:'active'|'history';page?:number;limit?:number}
function printQueueQuery(filters: PrintQueueFilters) {
  const query = new URLSearchParams()
  if(filters.q) query.set('q',filters.q)
  if(filters.status) query.set('status',filters.status)
  if(filters.payment) query.set('payment_status',filters.payment)
  if(filters.scope) query.set('scope',filters.scope)
  if(filters.page) query.set('page',String(filters.page))
  if(filters.limit) query.set('limit',String(filters.limit))
  return query.toString()
}

export const printingApi={
  setup:async()=>(await request<PrintSetup>('/api/v1/admin/printing/setup')).data,
  saveSetup:async(data:Omit<PrintSetup,'availability'>)=>(await request<PrintSetup>('/api/v1/admin/printing/setup',{method:'PUT',body:JSON.stringify(data)})).data,
  reviewPrice:async(row:PrintRequest,data:{page_count:number;color_pages:number[];image_pages:number[];reason:string})=>request(`/api/v1/admin/printing/requests/${row.request_id}/review-price`,{method:'POST',body:JSON.stringify({...data,version:row.row_version})}),
  acceptPrice:async(row:PrintRequest)=>request(`/api/v1/printing/requests/${row.request_id}/accept-price`,{method:'POST',body:JSON.stringify({version:row.row_version,amount:row.calculated_cost})}),
  preview:async(url:string)=>{if(!/^\/api\/v1\/(?:admin\/printing|printing)\/(?:analyses|requests)\/[a-z0-9-]+\/preview$/.test(url))throw new Error('Invalid preview.');const r=await fetch(url,{credentials:'include',headers:headers('application/pdf')});if(!r.ok){const p=await r.json().catch(()=>null);throw new Error(p?.message??'Unable to load the document preview.')}if(!r.headers.get('content-type')?.includes('application/pdf'))throw new Error('Invalid document preview.');return new File([await r.blob()],'document.pdf',{type:'application/pdf'})},
  downloadInvoice:(row:PrintRequest,admin=false)=>download(`/api/v1/${admin?'admin/printing':'printing'}/requests/${row.request_id}/invoice/pdf`,`PRINT-INV-${String(row.request_id).padStart(8,'0')}.pdf`,'application/pdf','application/pdf'),
  serviceStatus:async()=>(await request<ServiceStatus>('/api/v1/printing/service-status')).data,
  pricing:async()=>(await request<PricingRule[]>('/api/v1/printing/pricing')).data,
  mine:async()=>(await request<PrintRequest[]>('/api/v1/printing/requests')).data,
  receipts:async()=>(await request<PrintingReceipt[]>('/api/v1/printing/receipts')).data,
  receipt:async(id:number,admin=false)=>(await request<PrintingReceipt>(`/api/v1/${admin?'admin/printing':'printing'}/receipts/${id}`)).data,
  downloadReceipt:(receipt:Pick<PrintingReceipt,'print_receipt_id'|'receipt_number'>,admin=false)=>download(`/api/v1/${admin?'admin/printing':'printing'}/receipts/${receipt.print_receipt_id}/pdf`,`${receipt.receipt_number}.pdf`,'application/pdf','application/pdf'),
  submit:async(form:FormData)=>(await request<PrintRequest>('/api/v1/printing/requests',{method:'POST',body:form})).data,
  quote:async(form:FormData)=>(await request<PrintQuote>('/api/v1/printing/quote',{method:'POST',body:form})).data,
  cancel:async(id:number)=>request(`/api/v1/printing/requests/${id}/cancel`,{method:'PUT',body:'{}'}),
  summary:async()=>(await request<PrintSummary>('/api/v1/admin/printing/summary')).data,
  setServiceStatus:async(accepting:boolean,reason?:string)=>request<ServiceStatus>('/api/v1/admin/printing/service-status',{method:'PATCH',body:JSON.stringify({accepting_requests:accepting,unavailable_reason:reason})}),
  queue:async(filters:PrintQueueFilters)=>{const result=await request<PrintRequest[]>(`/api/v1/admin/printing/queue?${printQueueQuery(filters)}`);return{rows:result.data,pagination:result.meta?.pagination}},
  cash:async(row:PrintRequest,amount:string,requestKey:string,options?:{paymentMethod?:'Cash'|'GCash';gcashReference?:string})=>(await request<PrintCashPayment>(`/api/v1/admin/printing/requests/${row.request_id}/cash-payment`,{method:'POST',body:JSON.stringify({amount_paid:amount,request_key:requestKey,...(options?.paymentMethod?{payment_method:options.paymentMethod}:{}),...(options?.gcashReference?{gcash_reference:options.gcashReference}:{})})})).data,
  reverseReceipt:async(receiptId:number,reason:string)=>(await request(`/api/v1/admin/printing/receipts/${receiptId}/reverse`,{method:'POST',body:JSON.stringify({reason})})).data,
  approveDeferred:(row:PrintRequest,body:{reason:string;agreed_payment_date?:string;request_key:string;version:number})=>request(`/api/v1/admin/printing/requests/${row.request_id}/pay-later`,{method:'POST',body:JSON.stringify(body)}),
  revokeDeferred:(row:PrintRequest,reason:string)=>request(`/api/v1/admin/printing/requests/${row.request_id}/pay-later/revoke`,{method:'POST',body:JSON.stringify({reason,version:row.deferred_version})}),
  acknowledgeDeferred:(row:PrintRequest)=>request(`/api/v1/printing/requests/${row.request_id}/pay-later/acknowledge`,{method:'POST',body:JSON.stringify({version:row.deferred_version,accepted:true})}),
  status:async(id:number,status:string,reason?:string)=>request(`/api/v1/admin/printing/requests/${id}/status`,{method:'PATCH',body:JSON.stringify({status,reason})}),
  downloadDocument:(row:PrintRequest)=>download(`/api/v1/admin/printing/requests/${row.request_id}/document`,row.file_name,'application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document'),
  supplies:async()=>(await request<SupplyData>('/api/v1/admin/printing/supplies')).data,
  financeSummary:async(filters:FinanceFilters)=>(await request<FinanceSummary>(`/api/v1/admin/printing/finance/summary?${filterParams(filters)}`)).data,
  financeEntries:async(filters:FinanceFilters)=>(await request<FinanceEntry[]>(`/api/v1/admin/printing/finance/entries?${filterParams(filters)}`)).data,
  revenueSummary:async(filters:FinanceFilters)=>(await request<RevenueSummary>(`/api/v1/admin/printing/revenue/summary?${filterParams(filters)}`)).data,
  revenueEntries:async(filters:FinanceFilters)=>(await request<RevenueEntry[]>(`/api/v1/admin/printing/revenue/entries?${filterParams(filters)}`)).data,
  expenseSummary:async(filters:FinanceFilters)=>(await request<ExpenseSummary>(`/api/v1/admin/printing/expenses/summary?${filterParams(filters)}`)).data,
  restockHistory:async(filters:FinanceFilters)=>(await request<RestockEntry[]>(`/api/v1/admin/printing/restocks?${filterParams(filters)}`)).data,
  stockUsage:async()=>(await request<StockUsageEntry[]>('/api/v1/admin/printing/stock-usage?limit=100')).data,
  stock:async(kind:'ink'|'paper',id:number,data:{movement_type:string;quantity:number;expense_amount:number;notes?:string})=>request(`/api/v1/admin/printing/supplies/${kind}/${id}/movements`,{method:'POST',body:JSON.stringify(data)}),
  restock:async(kind:'ink'|'paper',id:number,data:{quantity:number;unit_cost:number;client_request_id?:string;brand?:string;settings?:PaperStockSettings})=>request<{already_recorded?:boolean}>(`/api/v1/admin/printing/supplies/${kind}/${id}/restock`,{method:'POST',body:JSON.stringify(data)}),
  paperSizes:async()=>(await request<PaperSize[]>('/api/v1/admin/printing/supplies/paper/sizes')).data,
  savePaperSize:async(id:number|null,data:PaperDefinitionInput)=>(await request<PaperSize>(`/api/v1/admin/printing/supplies/paper/sizes${id===null?'':'/'+id}`,{method:id===null?'POST':'PATCH',body:JSON.stringify(data)})).data,
  deletePaperSize:(id:number,version:number)=>request(`/api/v1/admin/printing/supplies/paper/sizes/${id}`,{method:'DELETE',body:JSON.stringify({configuration_version:version})}),
  updateInk:(id:number,data:{cartridge_type:string;color_variation:string;expected_cartridge_type:string;expected_color_variation:string})=>request(`/api/v1/admin/printing/supplies/ink/${id}`,{method:'PATCH',body:JSON.stringify(data)}),
  deleteInk:(id:number)=>request(`/api/v1/admin/printing/supplies/ink/${id}`,{method:'DELETE',body:'{}'}),
  useInkBottle:async(id:number)=>request(`/api/v1/admin/printing/supplies/ink/${id}/use-bottle`,{method:'POST',body:'{}'}),
  openPaperReam:async(id:number,brandId?:number)=>request(`/api/v1/admin/printing/supplies/paper/${id}/open-ream`,{method:'POST',body:JSON.stringify({paper_brand_stock_id:brandId})}),
  inkColorTypes:async()=>(await request<InkColorType[]>('/api/v1/admin/printing/supplies/ink/color-types')).data,
  updateInkColorType:async(id:number,data:{cartridge_type:string;color_variation:string;expected_cartridge_type:string;expected_color_variation:string})=>(await request<InkColorType>(`/api/v1/admin/printing/supplies/ink/color-types/${id}`,{method:'PATCH',body:JSON.stringify(data)})).data,
  saveInkColorType:async(data:{cartridge_type:string;color_variation:string})=>(await request<InkColorType&{already_saved:boolean}>('/api/v1/admin/printing/supplies/ink/color-types',{method:'POST',body:JSON.stringify(data)})).data,
  createInk:async(data:{brand:string;client_request_id?:string;cartridge_type:string;color_variation:string;available_bottles:number;low_stock_threshold_bottles:number;cost_per_bottle:number})=>request('/api/v1/admin/printing/supplies/ink',{method:'POST',body:JSON.stringify(data)}),
  printReport:(filters?:PrintQueueFilters)=>download(`/api/v1/admin/printing/report.pdf${filters?`?${printQueueQuery(filters)}`:''}`,'smartlib-printing-report.pdf','application/pdf','application/pdf'),
  supplyReport:()=>download('/api/v1/admin/printing/supplies/report.pdf','smartlib-print-supplies-current-stock.pdf','application/pdf','application/pdf'),
  financeReport:(filters:FinanceFilters)=>download(`/api/v1/admin/printing/finance/report.pdf?${filterParams(filters)}`,`smartlib-print-finance-${filters.period}-${filters.date}.pdf`,'application/pdf','application/pdf'),
  revenueReport:(filters:FinanceFilters)=>download(`/api/v1/admin/printing/reports/revenue.pdf?${filterParams(filters)}`,`smartlib-print-revenue-${filters.period}-${filters.date}.pdf`,'application/pdf','application/pdf'),
  stockExpenseReport:(filters:FinanceFilters)=>download(`/api/v1/admin/printing/reports/stock-expenses.pdf?${filterParams(filters)}`,`smartlib-stock-expenses-${filters.period}-${filters.date}.pdf`,'application/pdf','application/pdf'),
}

export const printingRefundsApi = {
  borrowerRequest: async (
    requestId: number,
    input: {
      refundMethod: 'Cash' | 'GCash'
      reason: string
      recipientGcashName?: string
      recipientGcashMobile?: string
      requestKey: string
    },
  ) =>
    (
      await request<PrintingRefund>(`/api/v1/printing/requests/${requestId}/refund-request`, {
        method: 'POST',
        body: JSON.stringify(input),
      })
    ).data,
  borrowerCancel: async (refundId: string) =>
    (
      await request<PrintingRefund>(`/api/v1/printing/refunds/${encodeURIComponent(refundId)}/cancel`, {
        method: 'POST',
        body: '{}',
      })
    ).data,
  adminList: async (filters: { status?: string; method?: string; search?: string; page?: number } = {}) => {
    const params = new URLSearchParams()
    if (filters.status) params.set('status', filters.status)
    if (filters.method) params.set('method', filters.method)
    if (filters.search) params.set('search', filters.search)
    if (filters.page) params.set('page', String(filters.page))
    return (
      await request<{ items: PrintingRefund[]; pagination: { page: number; limit: number; total: number; totalPages: number } }>(
        `/api/v1/admin/printing/refunds?${params.toString()}`,
      )
    ).data
  },
  adminGet: async (refundId: string) =>
    (await request<PrintingRefund>(`/api/v1/admin/printing/refunds/${encodeURIComponent(refundId)}`)).data,
  adminApprove: async (refundId: string, note?: string) =>
    (
      await request<PrintingRefund>(`/api/v1/admin/printing/refunds/${encodeURIComponent(refundId)}/approve`, {
        method: 'POST',
        body: JSON.stringify(note ? { note } : {}),
      })
    ).data,
  adminReject: async (refundId: string, reason: string) =>
    (
      await request<PrintingRefund>(`/api/v1/admin/printing/refunds/${encodeURIComponent(refundId)}/reject`, {
        method: 'POST',
        body: JSON.stringify({ reason }),
      })
    ).data,
  adminComplete: async (
    refundId: string,
    input: {
      note?: string
      gcashRefundReference?: string
      proof?: File | null
      sendReceipt?: boolean
      deliveryChannel?: 'InApp' | 'Email' | 'Both'
    },
  ) => {
    const form = new FormData()
    if (input.note) form.append('note', input.note)
    if (input.gcashRefundReference) form.append('gcashRefundReference', input.gcashRefundReference)
    if (input.proof) form.append('proof', input.proof)
    if (input.sendReceipt) {
      form.append('sendReceipt', 'true')
      form.append('deliveryChannel', input.deliveryChannel ?? 'InApp')
    }
    return (
      await request<PrintingRefund>(`/api/v1/admin/printing/refunds/${encodeURIComponent(refundId)}/complete`, {
        method: 'POST',
        body: form,
      })
    ).data
  },
  adminMockGcashComplete: async (
    refundId: string,
    input: {
      mobileNumber: string
      pin: string
      note?: string
      sendReceiptToUser?: boolean
      deliveryChannel?: 'InApp' | 'Email' | 'Both'
      requestKey: string
    },
  ) =>
    (
      await request<{
        refundId: string
        refundNumber: string
        requestId: number
        refundAmountPhp: number
        gcashRefundReference: string
        proofImageUrl: string
        proofDownloadUrl: string
        pdfDownloadUrl: string
        receiptDelivery: unknown
      }>(`/api/v1/admin/printing/refunds/${encodeURIComponent(refundId)}/mock-gcash-complete`, {
        method: 'POST',
        body: JSON.stringify(input),
      })
    ).data,
  downloadPdf: (refundId: string, refundNumber: string, admin = false) =>
    download(
      `/api/v1/${admin ? 'admin/printing' : 'printing'}/refunds/${encodeURIComponent(refundId)}/pdf?download=1`,
      `${refundNumber || 'printing-refund'}.pdf`,
      'application/pdf',
      'application/pdf',
    ),
  downloadProofPng: (refundId: string, refundNumber?: string | null, admin = false) =>
    download(
      `/api/v1/${admin ? 'admin/printing' : 'printing'}/refunds/${encodeURIComponent(refundId)}/proof-image?download=1`,
      `gcash-refund-receipt-${refundNumber || refundId.slice(0, 8)}.png`,
      'image/png',
      'image/png',
    ),
  proofImageUrl: (refundId: string, admin = false) =>
    `/api/v1/${admin ? 'admin/printing' : 'printing'}/refunds/${encodeURIComponent(refundId)}/proof-image`,
}
