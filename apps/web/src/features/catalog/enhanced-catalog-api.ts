import type { DeweySelection } from './dewey-api'
import type { ManagedShelf } from '../shelves/types'
import { getCsrfToken } from '../auth/auth-storage'
export type Option={id:number;name:string;code?:string;programId?:number;recordKind?:string;shelfLocation?:string;shelfColumn?:number;shelfRow?:number;status:string;version:number;columnCount?:number;rowCount?:number;defaultCapacity?:number|null;capacityConfigured?:boolean;used?:number;capacity?:number|null;remaining?:number|null;compartments?:ManagedShelf['compartments']}
export type Options=Record<'locations'|'programs'|'courses'|'types'|'categories',Option[]>
export type CatalogRecord={department?:string|null;adviser?:string|null;researchCode?:string|null;keywords?:string|null;shelfLocation?:string|null;accessStatus?:'Available'|'Reserved'|'Unavailable'|null;id:number;title:string;kind:string;coverImagePath?:string|null;author:string;isbn:string|null;publicationYear:number|null;copyrightYear:number|null;publisher:string|null;category:string|null;edition:string|null;pages:number|null;synopsis:string;glossary:string;abstract:string;typeId:number|null;resourceType:string|null;version:number;available:number;copyCount:number;maxBorrowableCopies?:number|null;borrowed?:number;reserved?:number;programs:Option[];courses:Option[];copies:Array<{id:number;accession:string;barcode:string;shelf:string;shelfColumn?:number;shelfRow?:number;version?:number;condition:string;availability:string;deweyCode?:string|null;deweyDescription?:string|null}>;files:Array<{id:number;name:string;size:number}>}
export type Mapping={sheet:string;headerRow:number;columns:Record<string,number>;categoryId?:number;location?:string;programId?:number;locationId?:number;shelfColumn?:number;shelfRow?:number}
export type Sheet={name:string;rowCount:number;headers:string[];mapping:Mapping;preview:string[][]}
export type ImportCorrection={field:string;before:string;after:string;reason:'spaces'|'isbn'|'number'|'category'|'shelf'|'placeholder'|'invalid_optional'}
export type LookupFilled=Record<string,{value:string;source:'local_catalog'|'google_books'|'open_library'}>
export type ImportData={dewey?:DeweySelection|null;reviewedDewey?:{code:string;source:'manual'|'open_library'};summary?:string;deweyNumber?:string;volumes?:string;fundSource?:string;fundDetail?:string;costPhp?:string;receivedOn?:string;remarks?:string;lookupFilled?:LookupFilled;lookupTried?:boolean;lookupCheckedAt?:string;title:string;author:string;isbn:string;edition:string;publisher:string;publicationYear:string;copyrightYear:string;pages:string;copies:string;missingCopies:string;accessions:string;barcodes:string;callNumber:string;categoryId:number|null;location:string;locationId?:number;shelfColumn?:number;shelfRow?:number;programId:number|null;generateAccessions:boolean;categoryName?:string;shelfLocation?:string;autoCorrections?:ImportCorrection[]}
export type FoundData={title:string;author:string;isbn:string;edition:string;publisher:string;publicationYear:string;copyrightYear:string;pages:string;copies:string;summary:string}
export type FoundRow={id:number;sheet:string;sourceRow:number;data:FoundData}
export type ImportRow={lookupChecked?:boolean;id:number;sheet:string;sourceRow:number;source:string[];data:ImportData;status:string;decision:string|null;targetTitleId:number|null;reuseRowId:number|null;version:number;overlaps:number[];errors:string[];error:string|null;matches:Array<{id:number;title:string;author:string;isbn:string|null;status:string}>;result?:{titleId:number;copyIds:number[]}}
export type Batch={id:number;filename:string;rows:ImportRow[]}
const base='/api/v1/admin/maintenance'
export async function enhancedRequest<T>(url:string,options:RequestInit={}):Promise<T>{const headers=new Headers(options.headers),token=getCsrfToken();if(token)headers.set('X-CSRF-Token', token);if(options.body&&!(options.body instanceof FormData))headers.set('Content-Type','application/json');const response=await fetch(url,{...options,headers,credentials:'include'});let payload:{success?:boolean;message?:string;data?:T};try{payload=await response.json()}catch{throw new Error('The catalog service is unavailable. Try again.')}if(!response.ok||!payload.success)throw new Error(payload.message??'The catalog request failed.');return payload.data as T}
const send=<T>(path:string,body:unknown,method='POST')=>enhancedRequest<T>(base+path,{method,body:body instanceof FormData?body:JSON.stringify(body)})
const upload=(file:File,mapping?:Mapping[])=>{const form=new FormData();form.set('holdings',file);if(mapping)form.set('mapping',JSON.stringify(mapping));return form}
export const enhancedCatalog={
 options:(maintenance=false)=>enhancedRequest<Options>(maintenance?`${base}/options`:'/api/public/catalog/options'),
 search:(query:URLSearchParams)=>enhancedRequest<{items:CatalogRecord[];pagination:{page:number;limit:number;total:number}}>(`/api/public/catalog/titles?${query}`),
 detail:(id:number)=>enhancedRequest<CatalogRecord>(`/api/public/catalog/titles/${id}`),
 moveCopies:(body:{kind:'Book'|'Research/Thesis';copyIds:number[];locationId:number;shelfColumn:number;shelfRow:number})=>send<{moved:number}>('/copies/move',body),
 addTitleCopies:(titleId:number,body:{quantity:number;locationId?:number;shelfLocation?:string;shelfColumn?:number;shelfRow?:number})=>enhancedRequest<{titleId:number;addedCount:number;copies:Array<{physicalCopyId:number;accessionNumber:string;barcode:string;shelfLocation:string}>}>(`/api/inventory/titles/${titleId}/copies`,{method:'POST',body:JSON.stringify(body)}),
 setTitleBorrowLimit:(titleId:number,maxBorrowableCopies:number|null)=>enhancedRequest<{titleId:number;maxBorrowableCopies:number|null}>(`/api/inventory/titles/${titleId}/borrow-limit`,{method:'PATCH',body:JSON.stringify({maxBorrowableCopies})}),
 bulkRemoveCopies:(body:{copyIds:number[];reason?:string})=>enhancedRequest<{deletedIds:number[];archivedIds:number[];deletedCount:number;archivedCount:number}>('/api/inventory/copies/bulk-remove',{method:'POST',body:JSON.stringify(body)}),
 restoreCopies:(body:{kind:'Book'|'Research/Thesis';titleId?:number;copyIds?:number[];locationId?:number;shelfColumn?:number;shelfRow?:number})=>send<{restored:number}>('/copies/restore',body),
 saveDetails:(id:number,body:unknown)=>send<CatalogRecord>(`/titles/${id}/details`,body,'PUT'),
 uploadCover:(id:number,file:File)=>{const form=new FormData();form.set('cover',file);return send<{titleId:number;coverImagePath:string}>(`/titles/${id}/cover`,form)},
 saveFoundation:(kind:string,id:number|null,body:unknown)=>send<Options>(`/foundation/${kind}${id?`/${id}`:''}`,body,id?'PATCH':'POST'),
 digital:(id:number,file:File,note:string)=>{const form=new FormData();form.set('digital',file);form.set('permissionConfirmed','true');form.set('permissionNote',note);return send<CatalogRecord>(`/titles/${id}/files`,form)},
 archiveDigital:(id:number)=>send(`/files/${id}/archive`,{}),
 inspect:(file:File)=>send<Sheet[]>('/imports/inspect',upload(file)),
 stage:(file:File,mapping:Mapping[])=>send<{batchId:number;ignored:number}>('/imports',upload(file,mapping)),
 batches:()=>enhancedRequest<Array<{id:number;filename:string;total:number;imported:number;skipped:number;ready:number}>>(`${base}/imports`),
 batch:(id:number)=>enhancedRequest<Batch>(`${base}/imports/${id}`),
 review:(row:ImportRow)=>send(`/imports/rows/${row.id}`,row,'PUT'),
 fillFromLookup:(id:number)=>send<{filled:number;notFound:number;remaining:number;unavailable:boolean}>(`/imports/${id}/fill-from-lookup`,{}),
 findRead:(file:File,mapping:Mapping[])=>send<{rows:FoundRow[]}>('/find/read',upload(file,mapping)),
 findFill:(rows:Array<{id:number;data:FoundData}>)=>send<{rows:Array<{id:number;filled:LookupFilled}>;notReached:number[];unavailable:boolean}>('/find/fill',{rows}),
 async findExport(rows:unknown[],format:'csv'|'xlsx'){const headers=new Headers({'Content-Type':'application/json'}),token=getCsrfToken();if(token)headers.set('X-CSRF-Token',token);const response=await fetch(`${base}/find/export?format=${format}`,{method:'POST',headers,credentials:'include',body:JSON.stringify({rows})});if(!response.ok){let message='The list could not be downloaded.';try{message=(await response.json()).message??message}catch{/* keep the general message */}throw new Error(message)}const url=URL.createObjectURL(await response.blob()),link=document.createElement('a');link.href=url;link.download=`book-details.${format}`;document.body.appendChild(link);link.click();link.remove();window.setTimeout(()=>URL.revokeObjectURL(url),1000)},
 commit:(id:number)=>send<{imported:number;remaining:number;errors:Array<{rowId:number;message:string}>}>(`/imports/${id}/commit`,{}),
}
