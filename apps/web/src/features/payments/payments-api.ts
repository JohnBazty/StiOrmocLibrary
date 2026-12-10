import { getCsrfToken } from '../auth/auth-storage'

export type PaymentKind='Printing'|'Fine'|'LostBook'|'Other'
export type Payment={paymentId:string;kind:PaymentKind;targetId:number;principalCentavos:number;feeCentavos:number;totalCentavos:number;
  remainingCentavos:number;channelCode:string;state:string;isSample:boolean;checkoutUrl:string|null;cancellationPending?:boolean;refundReview?:boolean;
  receiptId:number|null;description?:string|null;payerName?:string|null;schoolId?:string|null;createdAt:string;expiresAt:string;reviewCode?:string|null;localPreview?:boolean;practiceCheckout?:boolean;
  refundRequests?:import('./refund-requests-api').RefundRequest[];refundRequestAllowed?:boolean;refundRequestReason?:string|null;
  demoWallet?:boolean;refundStatus?:string|null;refundedCentavos?:number;refundableCentavos?:number;refundEligible?:boolean;refunds?:import('./money-out-api').MoneyOutRecord[]}
export type PaymentMethod={channelCode:string;displayName:string;minTotalCentavos:number;maxTotalCentavos:number}
export type PaymentOptions={enabled:boolean;isSample:boolean;paymentAllowed:boolean;balanceCentavos:number;methods:PaymentMethod[];active:Payment|null;localPreview?:boolean;demoWalletEnabled?:boolean;demoAccounts?:Array<{number:string;pin:string}>}
export type TransactionKind = PaymentKind | 'PrintingRefund'
export type TransactionStatusFilter = 'all' | 'paid' | 'pending' | 'other'
export type TransactionSummary = {
  totalRecords: number
  paidCount: number
  paidCentavos: number
  pendingCount: number
  pendingCentavos: number
  returnedCount: number
}
export type Transaction={id:string;channel:'Online'|'Onsite';kind:TransactionKind;description:string;reference:string;method:string;status:string;date:string;amountCentavos:number;principalCentavos:number;feeCentavos:number;receiptId:number|null;receiptDeliveryId?:string|null;receiptSentAt?:string|null;hasStaffProofImage?:boolean;payment:Payment|null}
export type PaymentOperations={checkoutEnabled:boolean;needs_review:number;due_checks:number;review_events:number;pending_events:number;
  runnerStatus:{last_success_at:string;last_error:string|null}|null;events:Array<{event_id:string;payment_id:string|null;event_type:string;state:string;attempts:number;last_error_code:string|null;received_at:string;next_attempt_at:string}>}
export type PaymentSettlement={provider_reference:string;processing_cost_centavos:string;net_centavos:string;settled_at:string;recorded_at:string}
export const paymentMoney=(centavos:number)=>new Intl.NumberFormat('en-PH',{style:'currency',currency:'PHP'}).format(centavos/100)
export function paymentStatus(payment:Payment) {
  if(payment.refunds?.some(row=>row.state==='Review'))return 'Refund needs review'
  if(payment.refunds?.some(row=>row.state==='Processing'))return 'Refund processing'
  if(payment.refunds?.some(row=>row.state==='Draft'))return 'Refund review'
  if(payment.refundStatus)return payment.refundStatus
  if(payment.localPreview&&payment.state==='Succeeded')return 'Payment successful'
  if(payment.cancellationPending)return 'Waiting for cancellation'
  return ({Quoted:'Ready to review',Prepared:'Ready to continue',Creating:'Waiting for confirmation',Active:'Payment in progress',
    Succeeded:payment.remainingCentavos>0?'Partially paid':'Paid',Expired:'Expired',Cancelled:'Cancelled',Review:'Needs review'} as Record<string,string>)[payment.state]??'Waiting for confirmation'
}
export function canRefundPayment(payment:Payment) {
  return payment.localPreview&&payment.state==='Succeeded'&&!payment.refundReview
    &&payment.refundEligible!==false
    &&!payment.refunds?.some(row=>['Draft','Processing','Review'].includes(row.state))
    &&(payment.refundableCentavos??Math.max(0,payment.principalCentavos-(payment.refundedCentavos??0)))>0
    &&payment.refundStatus!=='Refunded'
}
export function providerCheckout(value:string) {
  const url=new URL(value)
  if(url.protocol!=='https:'||!['dev.xen.to','checkout-staging.xendit.co'].includes(url.hostname)||url.username||url.password||url.port||url.hash)throw new Error('This checkout address could not be verified. Contact the library.')
  return url.href
}
export class PaymentRequestError extends Error {code?:string;details?:Record<string,unknown>}
export async function paymentRequest<T>(path:string,body?:unknown,method?:string) {
  const headers=new Headers({Accept:'application/json'}),token=getCsrfToken()
  if(token)headers.set('X-CSRF-Token',token)
  const isFormData=typeof FormData!=='undefined'&&body instanceof FormData
  if(body!==undefined&&!isFormData)headers.set('Content-Type','application/json')
  const response=await fetch('/api/v1/'+path,{method:method??(body===undefined?'GET':'POST'),headers,credentials:'include',
    ...(body!==undefined?{body:isFormData?body:JSON.stringify(body)}:{})})
  const payload=await response.json().catch(()=>null) as {success?:boolean;data?:T;message?:string;code?:string;details?:Record<string,unknown>}|null
  if(!response.ok||!payload?.success||payload.data===undefined){const error=new PaymentRequestError(payload?.message??'Payment information could not load. Please try again.');error.code=payload?.code;error.details=payload?.details;throw error}
  return payload.data
}
const request=paymentRequest
const base='user/payments'
export const paymentsApi={
  sync:()=>request<{checked:number;failed:number}>(base+'/sync',{}),
  transactions:(filters:{channel?:string;status?:TransactionStatusFilter;search:string;page:number})=>request<{items:Transaction[];summary?:TransactionSummary;pagination:{page:number;limit:number;total:number}}>(base+'/transactions?'+new URLSearchParams({...(filters.channel?{channel:filters.channel}:{}),...(filters.status?{status:filters.status}:{}),search:filters.search,page:String(filters.page)})),
  mine:(view:'pending'|'history',page=1)=>request<{enabled:boolean;items:Payment[];pagination:{page:number;limit:number;total:number}}>(base+'?'+new URLSearchParams({view,page:String(page)})),
  options:(kind:PaymentKind,targetId:number)=>request<PaymentOptions>(base+'/options?'+new URLSearchParams({kind,targetId:String(targetId)})),
  quote:(input:{kind:PaymentKind;targetId:number;channelCode:string;amount?:string})=>request<Payment>(base+'/quote',input),
  checkout:(quoteId:string,requestKey:string)=>request<Payment>(base+'/checkout',{quoteId,requestKey}),
  demoCheckout:(quoteId:string,requestKey:string,number:string,pin:string)=>request<Payment>(base+'/demo-checkout',{quoteId,requestKey,number,pin}),
  read:(id:string)=>request<Payment>(base+'/'+encodeURIComponent(id)),
  check:(id:string)=>request<Payment>(base+'/'+encodeURIComponent(id)+'/check',{}),
  resume:(id:string)=>request<Payment>(base+'/'+encodeURIComponent(id)+'/resume',{}),
  cancel:(id:string)=>request<Payment>(base+'/'+encodeURIComponent(id)+'/cancel',{}),
  list:(filters:{state:string;channel:string;kind:string;page:number})=>request<{items:Payment[];pagination:{page:number;limit:number;total:number};methods?:Array<Pick<PaymentMethod,'channelCode'|'displayName'>>;localPreview?:boolean}>('admin/payments?'+new URLSearchParams({...filters,page:String(filters.page)})),
  adminCheck:(id:string)=>request<Payment>('admin/payments/'+encodeURIComponent(id)+'/check',{}),
  adminCancel:(id:string)=>request<Payment>('admin/payments/'+encodeURIComponent(id)+'/cancel',{}),
  operations:()=>request<PaymentOperations>('admin/payments/operations'),
  recover:()=>request<unknown>('admin/payments/recover',{}),
  readSettlement:(id:string)=>request<PaymentSettlement|null>('admin/payments/'+encodeURIComponent(id)+'/settlement'),
  recordSettlement:(id:string,body:{reference:string;processingCost:string;settledAt:string})=>request<{recorded:boolean}>('admin/payments/'+encodeURIComponent(id)+'/settlement',body),
}

export async function downloadPaymentRecord(payment:Payment,admin=false) {
  const providerRecord=payment.localPreview&&payment.kind==='Printing'&&payment.state==='Succeeded'
  if(!payment.receiptId&&!providerRecord)throw new Error('The payment record is not ready yet. Check its status again.')
  const path=providerRecord?`${admin?'admin':'user'}/payments/${encodeURIComponent(payment.paymentId)}/record/pdf`:payment.kind==='Printing'?`${admin?'admin/printing':'printing'}/receipts/${payment.receiptId}/pdf`:payment.kind==='Other'?`${admin?'admin/':''}service-charges/receipts/${payment.receiptId}/pdf`:
    `${admin?'admin/':''}fines/receipts/${payment.receiptId}.pdf?download=1`
  const headers=new Headers({Accept:'application/pdf'}),token=getCsrfToken()
  if(token)headers.set('X-CSRF-Token',token)
  const response=await fetch('/api/v1/'+path,{headers,credentials:'include'})
  if(!response.ok||!response.headers.get('content-type')?.includes('application/pdf'))throw new Error('The payment record could not be downloaded. Please try again.')
  const blob=await response.blob(),url=URL.createObjectURL(blob),link=document.createElement('a')
  link.href=url;link.download='library-payment-'+payment.paymentId.slice(0,8)+'.pdf';link.click();setTimeout(()=>URL.revokeObjectURL(url),1000)
}

export type GcashReceiverConfig = {
  enabled: boolean
  accountName: string
  mobileNumber: string | null
  hasQrImage: boolean
  qrUpdatedAt: string | null
  instructions: string | null
}

export type GcashSubmission = {
  submissionId: string
  kind: PaymentKind
  targetId: number
  userId: number
  accountId: number
  payerName: string | null
  schoolId: string | null
  description: string
  amountPhp: number
  amountCentavos: number
  gcashReference: string
  senderMobile: string | null
  reviewStatus: 'Pending' | 'Verified' | 'Rejected' | 'Cancelled' | string
  reviewedByUserId: number | null
  reviewedByName: string | null
  reviewedAt: string | null
  reviewNote: string | null
  version: number
  receiptId: number | null
  receiptNumber: string | null
  createdAt: string
  updatedAt: string
}

export type GcashCheckoutMode = 'MockWallet' | 'ManualReceipt' | 'Both'

export type MockGcashDemoAccount = {
  label: string
  mobileNumber: string
  pinHint: string
}

export type MockGcashCheckout = {
  checkoutId: string
  direction: 'BorrowerPayment' | 'AdminRefund'
  kind: PaymentKind | 'PrintingRefund'
  targetId: number | null
  printRefundId: string | null
  gcashReference: string
  amountPhp: number
  amountCentavos: number
  senderMaskedMobile: string
  recipientLabel: string
  status: 'ReceiptGenerated' | 'SentToAdmin' | 'Settled'
  submissionId: string | null
  receiptId: number | null
  receiptImageUrl: string
  receiptDownloadUrl: string
  createdAt: string
  sentAt: string | null
}

export type GcashOptions = {
  kind: PaymentKind
  targetId: number
  description: string
  assessedCentavos: number
  paidCentavos: number
  remainingCentavos: number
  feeCentavos: number
  paymentAllowed: boolean
  blockedReason: string | null
  activeSubmission: GcashSubmission | null
  receiver: GcashReceiverConfig
  checkoutMode?: GcashCheckoutMode
  mockAutoVerify?: boolean
  mockAcceptAnyCredentials?: boolean
  mockDemoAccounts?: MockGcashDemoAccount[]
  pendingMockCheckout?: MockGcashCheckout | null
}

export type GcashReferenceCheck = {
  valid: boolean
  reference: string
  available: boolean
  status: 'Available' | 'Pending' | 'Recorded'
  message: string
}

export type GcashAdminConfig = {
  enabled: boolean
  version: number
  updated_at: string
  account_name: string
  mobile_number: string | null
  has_qr_image: boolean
  qr_updated_at: string | null
  instructions: string | null
  checkout_mode?: GcashCheckoutMode
  mock_auto_verify?: boolean
  mock_accept_any_credentials?: boolean
}

export function formatGcashReference(digits: string): string {
  const clean = digits.replace(/\D/g, '').slice(0, 13)
  if (clean.length <= 4) return clean
  if (clean.length <= 7) return `${clean.slice(0, 4)} ${clean.slice(4)}`
  return `${clean.slice(0, 4)} ${clean.slice(4, 7)} ${clean.slice(7)}`
}

/** Extract a 13-digit GCash reference from raw input or pasted GCash SMS text. */
export function extractGcashReference(raw: string): string {
  const trimmed = raw.trim()
  const refMatch = trimmed.match(/(?:ref(?:erence)?\.?\s*(?:no\.?|#|:)?\s*)([0-9][0-9\s-]{11,16}[0-9])/i)
  if (refMatch) {
    const candidate = refMatch[1].replace(/\D/g, '')
    if (candidate.length === 13) return candidate
  }
  const thirteen = trimmed.match(/\b(\d{13})\b/)
  if (thirteen) return thirteen[1]
  return trimmed.replace(/\D/g, '').slice(0, 13)
}

export const gcashApi = {
  options: (kind: PaymentKind, targetId: number) =>
    paymentRequest<GcashOptions>(`${base}/gcash-options?${new URLSearchParams({ kind, targetId: String(targetId) })}`),
  qrUrl: () => '/api/v1/user/payments/gcash-qr',
  checkReference: (gcashReference: string, scope: 'user' | 'admin' = 'user') =>
    paymentRequest<GcashReferenceCheck>(`${scope}/payments/gcash-reference-check`, { gcashReference }),
  submit: (input: {
    kind: PaymentKind
    targetId: number
    gcashReference: string
    senderMobile?: string
    requestKey: string
    receipt: File
  }) => {
    const form = new FormData()
    form.append('kind', input.kind)
    form.append('targetId', String(input.targetId))
    form.append('gcashReference', input.gcashReference)
    if (input.senderMobile) form.append('senderMobile', input.senderMobile)
    form.append('requestKey', input.requestKey)
    form.append('receipt', input.receipt)
    return paymentRequest<GcashSubmission>(`${base}/gcash-submissions`, form, 'POST')
  },
  readSubmission: (id: string) =>
    paymentRequest<GcashSubmission>(`${base}/gcash-submissions/${encodeURIComponent(id)}`),
  receiptImageUrl: (id: string, scope: 'user' | 'admin' = 'user') =>
    scope === 'user'
      ? `/api/v1/user/payments/gcash-submissions/${encodeURIComponent(id)}/receipt-image`
      : `/api/v1/admin/payments/${encodeURIComponent(id)}/receipt-image`,
  cancelSubmission: (id: string) =>
    paymentRequest<GcashSubmission>(`${base}/gcash-submissions/${encodeURIComponent(id)}/cancel`, {}),
  listAdminQueue: (filters: { status?: string; kind?: string; search?: string; page?: number }) => {
    const params = new URLSearchParams()
    if (filters.status) params.set('status', filters.status)
    if (filters.kind) params.set('kind', filters.kind)
    if (filters.search) params.set('search', filters.search)
    if (filters.page) params.set('page', String(filters.page))
    return paymentRequest<{ items: GcashSubmission[]; pagination: { page: number; limit: number; total: number } }>(
      `admin/payments/gcash-submissions?${params.toString()}`,
    )
  },
  verifySubmission: (id: string, note?: string) =>
    paymentRequest<GcashSubmission>(`admin/payments/${encodeURIComponent(id)}/verify`, note ? { note } : {}),
  rejectSubmission: (id: string, reason: string) =>
    paymentRequest<GcashSubmission>(`admin/payments/${encodeURIComponent(id)}/reject`, { reason }),
  getConfig: () => paymentRequest<GcashAdminConfig>('admin/payments/configuration/gcash'),
  updateConfig: (body: {
    enabled: boolean
    account_name: string
    mobile_number: string
    instructions: string
    checkout_mode?: GcashCheckoutMode
    mock_auto_verify?: boolean
    mock_accept_any_credentials?: boolean
    version: number
    reason: string
  }) => paymentRequest<GcashAdminConfig>('admin/payments/configuration/gcash', body, 'PUT'),
  uploadQr: (file: File) => {
    const form = new FormData()
    form.append('qr', file)
    return paymentRequest<GcashAdminConfig>('admin/payments/configuration/gcash/qr', form, 'POST')
  },
  async downloadReceipt(
    submission: Pick<GcashSubmission, 'kind' | 'receiptId' | 'receiptNumber' | 'submissionId'>,
    admin = false,
  ) {
    if (!submission.receiptId) throw new Error('The payment record is not ready yet.')
    const path =
      submission.kind === 'Printing'
        ? `${admin ? 'admin/printing' : 'printing'}/receipts/${submission.receiptId}/pdf`
        : submission.kind === 'Other'
          ? `${admin ? 'admin/' : ''}service-charges/receipts/${submission.receiptId}/pdf`
          : `${admin ? 'admin/' : ''}fines/receipts/${submission.receiptId}.pdf?download=1`
    const headers = new Headers({ Accept: 'application/pdf' })
    const token = getCsrfToken()
    if (token) headers.set('X-CSRF-Token', token)
    const response = await fetch(`/api/v1/${path}`, { headers, credentials: 'include' })
    if (!response.ok || !response.headers.get('content-type')?.includes('application/pdf')) {
      throw new Error('The payment record could not be downloaded. Please try again.')
    }
    const blob = await response.blob()
    const url = URL.createObjectURL(blob)
    const link = document.createElement('a')
    link.href = url
    link.download = `${submission.receiptNumber || `gcash-${submission.submissionId.slice(0, 8)}`}.pdf`
    link.click()
    setTimeout(() => URL.revokeObjectURL(url), 1000)
  },
}

export const mockGcashApi = {
  pay: (input: {
    kind: PaymentKind
    targetId: number
    mobileNumber: string
    pin: string
    requestKey: string
  }) => paymentRequest<MockGcashCheckout>(`${base}/mock-gcash/pay`, input, 'POST'),
  sendToAdmin: (checkoutId: string) =>
    paymentRequest<{ checkout: MockGcashCheckout; submissionId: string }>(
      `${base}/mock-gcash/${encodeURIComponent(checkoutId)}/send-to-admin`,
      {},
      'POST',
    ),
  receiptImageUrl: (checkoutId: string, download = false) =>
    `/api/v1/user/payments/mock-gcash/${encodeURIComponent(checkoutId)}/receipt-image${download ? '?download=1' : ''}`,
  async downloadReceiptPng(checkoutId: string, gcashReference?: string) {
    const response = await fetch(mockGcashApi.receiptImageUrl(checkoutId, true), { credentials: 'include' })
    if (!response.ok) throw new Error('The Mock GCash receipt PNG could not be downloaded. Please try again.')
    const blob = await response.blob()
    const url = URL.createObjectURL(blob)
    const link = document.createElement('a')
    link.href = url
    link.download = `gcash-receipt-${gcashReference || checkoutId.slice(0, 8)}.png`
    link.click()
    setTimeout(() => URL.revokeObjectURL(url), 1000)
  },
}

export type ReceiptDeliveryKind = 'Printing' | 'Fine' | 'ServiceCharge' | 'PrintingRefund'
export type ReceiptDeliveryChannel = 'InApp' | 'Email' | 'Both'

export type ReceiptDelivery = {
  deliveryId: string
  receiptKind: ReceiptDeliveryKind
  receiptId: number | string
  recipientUserId: number
  sentByUserId: number
  sentByName: string | null
  deliveryChannel: ReceiptDeliveryChannel
  emailStatus: 'NotRequested' | 'Sent' | 'Failed'
  emailErrorCode: string | null
  messageNote: string | null
  hasStaffProofImage: boolean
  recordNumber: string | null
  amountPhp: number | null
  paymentMethod: string | null
  gcashReference: string | null
  sentAt: string
}

export const receiptDeliveryApi = {
  capabilities: () => paymentRequest<{ emailConfigured: boolean }>('admin/payments/receipt-deliveries/capabilities'),
  send: (input: {
    receiptKind: ReceiptDeliveryKind
    receiptId: number | string
    deliveryChannel: ReceiptDeliveryChannel
    note?: string
    requestKey: string
    proof?: File | null
  }) => {
    const form = new FormData()
    form.append('receiptKind', input.receiptKind)
    form.append('receiptId', String(input.receiptId))
    form.append('deliveryChannel', input.deliveryChannel)
    if (input.note) form.append('note', input.note)
    form.append('requestKey', input.requestKey)
    if (input.proof) form.append('proof', input.proof)
    return paymentRequest<ReceiptDelivery>('admin/payments/receipt-deliveries', form, 'POST')
  },
  listForReceipt: (receiptKind: ReceiptDeliveryKind, receiptId: number | string) =>
    paymentRequest<ReceiptDelivery[]>(
      `admin/payments/receipt-deliveries?${new URLSearchParams({ receiptKind, receiptId: String(receiptId) })}`,
    ),
  listForBorrower: () => paymentRequest<ReceiptDelivery[]>('user/payments/receipt-deliveries'),
  proofImageUrl: (deliveryId: string, scope: 'user' | 'admin' = 'user') =>
    scope === 'user'
      ? `/api/v1/user/payments/receipt-deliveries/${encodeURIComponent(deliveryId)}/proof-image`
      : `/api/v1/admin/payments/receipt-deliveries/${encodeURIComponent(deliveryId)}/proof-image`,
}
