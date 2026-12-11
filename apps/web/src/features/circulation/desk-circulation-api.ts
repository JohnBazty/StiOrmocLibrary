import { getCsrfToken } from '../auth/auth-storage'
export type DeskMode='TakeHome'|'InLibrary'|'Return'
export type DeskBorrower={user:{userId:number;name:string;schoolId:string;role:string;program:string|null;photoUrl:string|null};blockers:string[];eligible:boolean;enrollment:string;activeLoans:number;limit:number|null;hasAttendance:boolean;requests?:Array<{reservationId:number;title:string;statusLabel:string;barcode:string|null;shelfLocation:string|null;pickupDeadline:string|null}>}
export type DeskCopy={copy:{id:number;title:string;barcode:string;condition:string};eligible:boolean;blockers:string[]}
export type ReturnPreview={kind:'TakeHome'|'InLibrary';id:number;title:string;barcode:string;condition:string;borrower:{name:string;schoolId:string};dueAt:string;status:string;isOverdue?:boolean;proposedReturnAt?:string;previewGeneratedAt?:string;finePreview?:unknown;fineBreakdown?:unknown;fineReviewToken?:string|null}
export type ReturnCopyResult={title:string;assessmentNeeded:boolean;damageCaseId?:number|null;returnedAt?:string|null;fineAmount?:number|null;fineId?:number|null;fineBreakdown?:unknown;fineSummary?:unknown}
export type InLibraryUse={use_id:number;status:string;started_at:string;hand_back_by:string;ended_at:string|null;condition_out:string;condition_in:string|null;title:string;barcode:string;full_name?:string;school_id?:string}
async function request<T>(path:string,body?:unknown){const response=await fetch(path,{method:body===undefined?'GET':'POST',headers:{'X-CSRF-Token': getCsrfToken() ?? '',Accept:'application/json',...(body===undefined?{}:{'Content-Type':'application/json'})},...(body===undefined?{}:{body:JSON.stringify(body)})});const data=await response.json().catch(()=>null);if(!response.ok||!data?.success){const err=new Error(data?.message??'The circulation desk is unavailable.') as Error&{code?:string;status?:number};err.code=data?.code;err.status=response.status;throw err}return data.data as T}
export type PickupSelection={reservationId?:number;transactionId?:number}
export type PickupPreview={borrower:DeskBorrower;preview:DeskCopy;reservationId:number|null;barcode:string}
const base='/api/v1/admin/circulation-desk'
export type BorrowerLoan={id:number;kind:'TakeHome';title:string;barcode:string|null;borrowedAt:string;dueAt:string;status:string;cover:string|null}
export type QuickBorrower={borrower:DeskBorrower;loans:{rows:BorrowerLoan[];page:number;more:boolean}}
export const deskCirculationApi={
 quickManualBorrower:(schoolId:string,mode:'Borrow'|'Return',page=1)=>request<QuickBorrower>(`${base}/quick-borrower`,{schoolId,mode,page}),
 quickBorrower:(payload:string,mode:'Borrow'|'Return',page=1)=>request<QuickBorrower>(`${base}/quick-borrower`,{payload,mode,page}),
 manualBorrower:(schoolId:string,mode:DeskMode)=>request<DeskBorrower>(`${base}/borrower`,{schoolId,mode}),
 manualPreview:(schoolId:string,barcode:string,mode:DeskMode,reservationId?:number|null)=>request<DeskCopy>(`${base}/preview`,{schoolId,barcode,mode,reservationId}),
 manualCheckout:(schoolId:string,barcode:string,mode:DeskMode,requestId:string,reservationId?:number|null)=>request<{mode:string;dueAt?:string;handBackBy?:string;title?:string;copy?:{title:string}}>(`${base}/checkout`,{schoolId,barcode,mode,requestId,reservationId}),
 manualCheckIn:(schoolId:string,mode:DeskMode,requestId:string)=>request<DeskBorrower>(`${base}/manual-check-in`,{schoolId,mode,requestId}),
 requestPreview:(selection:PickupSelection)=>request<PickupPreview>(`${base}/request-preview`,selection),
 checkoutRequest:(selection:PickupSelection,barcode:string,expectedCopyId:number,requestId:string)=>request<{mode:string;dueAt?:string;handBackBy?:string;title?:string;copy?:{title:string}}>(`${base}/checkout`,{...selection,barcode,expectedCopyId,mode:'TakeHome',requestId}),
 borrower:(payload:string,mode:DeskMode)=>request<DeskBorrower>(`${base}/borrower`,{payload,mode}),
 preview:(payload:string,barcode:string,mode:DeskMode,reservationId?:number|null)=>request<DeskCopy>(`${base}/preview`,{payload,barcode,mode,reservationId}),
 checkout:(payload:string,barcode:string,mode:DeskMode,requestId:string,reservationId?:number|null)=>request<{mode:string;dueAt?:string;handBackBy?:string;title?:string;copy?:{title:string}}>(`${base}/checkout`,{payload,barcode,mode,requestId,reservationId}),
 returnPreview:(barcode:string)=>request<ReturnPreview>(`${base}/return-preview`,{barcode}),
 returnCopy:(preview:ReturnPreview,requestId:string,condition:string,assessmentNote:string,conditionDetailId?:number|null)=>request<ReturnCopyResult>(`${base}/return`,{barcode:preview.barcode,kind:preview.kind,expectedId:preview.id,requestId,condition:condition||null,assessmentNote,...(conditionDetailId!=null?{conditionDetailId}:{}),...(preview.fineReviewToken?{fineReviewToken:preview.fineReviewToken}:{})}),
 uses:()=>request<InLibraryUse[]>(`${base}/in-library`),
 mine:()=>request<InLibraryUse[]>('/api/v1/borrowing/in-library'),
}
