import {createHash} from 'node:crypto'
import {db,type Pool,type PoolConnection,type RowDataPacket,type ResultSetHeader} from '../../config/db.js'
import {HttpError} from '../../core/http-error.ts'
import {stocktakeItems} from './stocktake-items.ts'
import {buildStocktakeReport,type StockItem,type CountExpected,type CountScan,type StocktakeReport} from './stocktake-report.ts'
import type {InventoryRequestActor} from './inventory-actor.ts'
import {overrideInventoryCondition} from './inventory.service.ts'
import {auditThesisCondition} from './thesis-inventory.service.ts'

/** Only these observed conditions change the inventory record. Good and worn copies are recorded as observations. */
export type RepairCondition='for_repair'|'damaged'
export type ConditionApplier=(item:Pick<StockItem,'kind'|'id'|'barcode'>,target:RepairCondition,actor:InventoryRequestActor)=>Promise<void>
export type InventoryOutcome={status:'none'|'applied'|'unchanged'|'skipped'|'failed';from?:string;to?:string;message?:string;afterCondition?:string;afterVersion?:number}
const REPAIR_CONDITIONS:string[]=['for_repair','damaged']
const conditionKey=(value:string)=>value.toLowerCase().replaceAll(' ','_')
const defaultApplier=(database:Pool):ConditionApplier=>async(item,target,actor)=>{
  if(item.kind==='book')await overrideInventoryCondition(item.barcode,target==='for_repair'?'For Repair':'Damaged',actor,database)
  else await auditThesisCondition(item.barcode,target,actor,database)
}

const fail=(message:string)=>new HttpError(422,'STOCKTAKE_INVALID',message)
function text(value:unknown,label:string,max:number,optional=false){if(typeof value!=='string'||(!optional&&!value.trim())||value.trim().length>max||/[\u0000-\u001f\u007f]/.test(value))throw fail(`Enter ${label}, up to ${max} characters.`);return value.trim()}
export function stocktakeId(value:unknown){const id=Number(value);if(!Number.isSafeInteger(id)||id<1)throw fail('Choose a saved stocktake.');return id}
export const reportToken=(report:StocktakeReport)=>createHash('sha256').update(JSON.stringify({summary:report.summary,rows:report.rows,findings:report.findings})).digest('hex')
type Session=RowDataPacket&{stocktake_session_id:number;status:string;scope_snapshot:string}
async function session(q:PoolConnection,id:number,lock=false){const [rows]=await q.execute<Session[]>(`SELECT * FROM stocktake_sessions WHERE stocktake_session_id=?${lock?' FOR UPDATE':''}`,[id]);if(!rows[0])throw new HttpError(404,'STOCKTAKE_NOT_FOUND','This stocktake was not found.');return rows[0]}
function active(s:Session){if(s.status!=='in_progress')throw new HttpError(409,'STOCKTAKE_FINISHED','This count is finished. Open a new count to scan more items.')}
function snapshot(s:Session){try{return JSON.parse(s.scope_snapshot)}catch{throw new HttpError(409,'STOCKTAKE_SNAPSHOT_INVALID','This saved count needs support before it can be opened.')}}
async function report(q:PoolConnection,s:Session):Promise<StocktakeReport>{
 const stored=snapshot(s);if(stored.finalReport)return stored.finalReport
 const [expected]=await q.execute<RowDataPacket[]>('SELECT * FROM stocktake_expected_items WHERE stocktake_session_id=? ORDER BY stocktake_expected_item_id',[s.stocktake_session_id])
 const items:CountExpected[]=expected.map(e=>({id:Number(e.stocktake_expected_item_id),item:{kind:e.asset_kind,id:Number(e.source_item_id),barcode:e.barcode,accession:e.accession_number,title:e.title,shelf:e.home_shelf_label,column:e.home_shelf_column,row:e.home_shelf_row,condition:e.condition_snapshot,availability:e.availability_snapshot,lifecycle:e.lifecycle_snapshot,version:e.row_version_snapshot,loan:e.loan_state_snapshot,reservation:e.reservation_state_snapshot,categoryId:e.category_id,category:e.category_name}}))
 const [scans]=await q.execute<RowDataPacket[]>('SELECT * FROM stocktake_scans WHERE stocktake_session_id=? ORDER BY stocktake_scan_id',[s.stocktake_session_id])
 const mapped:CountScan[]=scans.map(scan=>{let saved;try{saved=JSON.parse(scan.lookup_snapshot)}catch{saved={}};return {id:Number(scan.stocktake_scan_id),code:scan.entered_barcode,codeType:saved.codeType??'barcode',kind:scan.resolved_asset_kind,itemId:scan.resolved_source_item_id==null?null:Number(scan.resolved_source_item_id),shelf:scan.observed_shelf_label,item:saved.item??null,condition:saved.condition??null,applied:saved.inventory?.status==='applied'?{condition:String(saved.inventory.afterCondition),version:Number(saved.inventory.afterVersion)}:null}})
 const live=await stocktakeItems(q,{keys:items.map(e=>e.item)})
 return buildStocktakeReport(items,mapped,live)
}
async function insertExpected(q:PoolConnection,id:number,items:StockItem[]){
  await q.execute(`INSERT INTO stocktake_expected_items(stocktake_session_id,asset_kind,source_item_id,barcode,accession_number,title,category_id,category_name,home_shelf_label,home_shelf_column,home_shelf_row,condition_snapshot,availability_snapshot,lifecycle_snapshot,row_version_snapshot,loan_state_snapshot,reservation_state_snapshot)
      SELECT ?,x.kind,x.id,x.barcode,x.accession,x.title,x."categoryId",x.category,x.shelf,x."column",x.row,x.condition,x.availability,x.lifecycle,x.version,x.loan,x.reservation FROM jsonb_to_recordset(?::jsonb) AS x(kind text,id bigint,barcode text,accession text,title text,"categoryId" bigint,category text,shelf text,"column" smallint,row smallint,condition text,availability text,lifecycle text,version integer,loan text,reservation text)`,[id,JSON.stringify(items)])
}
const shelfKey=(value:unknown)=>String(value??'').trim().replace(/\s+/g,' ').toLowerCase()
/** A copy added or reshelved after the count started still belongs to it when it matches the count's collection and location. */
function belongsToScope(s:Session,item:StockItem){
 const stored=snapshot(s)
 if(item.lifecycle!=='Active')return false
 if(stored.kind&&stored.kind!=='both'&&item.kind!==stored.kind)return false
 return !stored.location||shelfKey(item.shelf)===shelfKey(stored.location)
}
async function expectedHit(q:PoolConnection,id:number,item:StockItem){
 const [rows]=await q.execute<RowDataPacket[]>('SELECT 1 AS hit FROM stocktake_expected_items WHERE stocktake_session_id=? AND asset_kind=? AND source_item_id=? LIMIT 1',[id,item.kind,item.id])
 return rows.length>0
}
export function createStocktakeService(database:Pool=db,deps:{applyCondition?:ConditionApplier}={}){
  const applyCondition=deps.applyCondition??defaultApplier(database)
  const publicOutcome=({status,from,to,message}:InventoryOutcome):InventoryOutcome=>({status,...(from?{from}:{}),...(to?{to}:{}),...(message?{message}:{})})
  /** Marks a damaged or repairable copy in inventory so it appears under the matching KPI filter. Never restores or loses a copy. */
  async function applyInventory(item:StockItem|null,condition:string,actor:InventoryRequestActor):Promise<InventoryOutcome>{
   if(!item||!REPAIR_CONDITIONS.includes(condition))return {status:'none'}
   const [live]=await stocktakeItems(database,{keys:[{kind:item.kind,id:item.id}]})
   if(!live||live.lifecycle!=='Active')return {status:'skipped',message:'This item is archived, so its status was not changed.'}
   if(conditionKey(live.condition)==='lost')return {status:'skipped',message:'This item is recorded as lost. It was counted, but its status was not changed. Review it in Inventory.'}
   if(conditionKey(live.condition)===condition)return {status:'unchanged',from:live.condition,to:live.condition}
   try{await applyCondition(live,condition as RepairCondition,actor)}catch(error){if(error instanceof HttpError)return {status:'failed',message:error.message};throw error}
   const [after]=await stocktakeItems(database,{keys:[{kind:item.kind,id:item.id}]})
   return {status:'applied',from:live.condition,to:after?.condition??live.condition,afterCondition:after?.condition,afterVersion:after?.version} as InventoryOutcome
  }
 async function transaction<T>(work:(q:PoolConnection)=>Promise<T>){const q=await database.getConnection();try{await q.beginTransaction();await q.execute('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ');const result=await work(q);await q.commit();return result}catch(error){await q.rollback();if((error as {code?:string}).code==='40001')throw new HttpError(409,'STOCKTAKE_CHANGED','Another update completed. Refresh the count and try again.');throw error}finally{q.release()}}
 const detail=async(q:PoolConnection,s:Session)=>{const r=await report(q,s);return {session:s,report:r,reviewToken:reportToken(r),reviewNote:snapshot(s).reviewNote??null,legacy:snapshot(s).format!=='stocktake-v1'&&!snapshot(s).finalReport}}
 return {
  async list(){const [rows]=await database.execute<RowDataPacket[]>('SELECT stocktake_session_id AS id,session_name AS name,asset_kind AS kind,scope_label AS location,status,started_at AS started FROM stocktake_sessions ORDER BY stocktake_session_id DESC LIMIT 100');return rows},
  async locations(){
   const items=await stocktakeItems(database,{active:true})
   const shelves=new Set<string>(items.map(i=>i.shelf).filter(Boolean))
   for(const sql of ["SELECT name AS label FROM catalog_locations WHERE lifecycle_status='Active'",'SELECT label FROM floor_plan_shelves']){
    try{
     const [rows]=await database.execute<RowDataPacket[]>(sql)
     for(const row of rows){const label=String(row.label??'').trim();if(label)shelves.add(label)}
    }catch(error){if((error as {code?:string}).code!=='42P01')throw error}
   }
   return [...shelves].sort((a,b)=>a.localeCompare(b,undefined,{numeric:true,sensitivity:'base'}))
  },
  async get(id:number){return transaction(async q=>detail(q,await session(q,id)))},
  async start(body:Record<string,unknown>,actor:InventoryRequestActor){
   const name=text(body.name,'a count name',200),location=text(body.location??'','a location',100,true),kind=body.kind
   if(!['book','research','both'].includes(String(kind)))throw fail('Choose Books, Research or both.')
   return transaction(async q=>{
    const items=await stocktakeItems(q,{assetKind:String(kind),location,active:true});if(!items.length)throw fail('No active physical items match this scope. Choose another location or collection.')
    const [insert]=await q.execute<ResultSetHeader>(`INSERT INTO stocktake_sessions(session_name,scope_kind,scope_label,asset_kind,scope_snapshot,started_by_user_id,started_by_label) VALUES (?,'collection',?,?,?,?,?)`,[name,location||'All locations',kind,JSON.stringify({format:'stocktake-v1',location,kind}),actor.userId,actor.label]);const id=insert.insertId
    await insertExpected(q,id,items)
    return detail(q,await session(q,id))
   })
  },
  async lookup(id:number,query:{code?:unknown;codeType?:unknown}){
   const code=text(query.code,'a barcode or accession',100),codeType=query.codeType==='accession'?'accession':'barcode'
   return transaction(async q=>{const s=await session(q,id);active(s)
    const matches=await stocktakeItems(q,{code,codeType});if(matches.length>1)throw fail('This code matches more than one item. Check its unique accession label.')
    const item=matches[0];if(!item)return {found:false as const,code}
    const expected=await expectedHit(q,id,item)
    const [seen]=await q.execute<RowDataPacket[]>('SELECT COUNT(*) AS total FROM stocktake_scans WHERE stocktake_session_id=? AND resolved_asset_kind=? AND resolved_source_item_id=?',[id,item.kind,item.id])
    const {kind,title,accession,barcode,shelf,condition,availability,lifecycle,loan}=item
    return {found:true as const,code,item:{kind,title,accession,barcode,shelf,condition,availability,lifecycle,loan},inScope:expected||belongsToScope(s,item),alreadyCounted:Number(seen[0]?.total??0)>0}
   })
  },
  async scan(id:number,body:Record<string,unknown>,actor:InventoryRequestActor){
   const code=text(body.code,'a barcode or accession',100),shelf=text(body.location,'the location being checked',100),requestKey=text(body.requestKey,'a scan reference',100),codeType=body.codeType==='accession'?'accession':'barcode'
   if(!['good','fair','for_repair','damaged'].includes(String(body.condition)))throw fail('Choose the physical condition of this item.');const condition=String(body.condition)
   const saved=await transaction(async q=>{const s=await session(q,id,true);active(s)
    const [prior]=await q.execute<RowDataPacket[]>('SELECT entered_barcode,observed_shelf_label,lookup_snapshot FROM stocktake_scans WHERE stocktake_session_id=? AND request_key=?',[id,requestKey])
    if(prior.length){const old=JSON.parse(prior[0].lookup_snapshot);if(prior[0].entered_barcode!==code||prior[0].observed_shelf_label!==shelf||old.codeType!==codeType||old.condition!==condition)throw fail('This scan reference belongs to another scan. Refresh and try again.');return {detail:await detail(q,s),item:(old.item??null) as StockItem|null,stored:(old.inventory??null) as InventoryOutcome|null,snapshot:old as Record<string,unknown>}}
    const matches=await stocktakeItems(q,{code,codeType});if(matches.length>1)throw fail('This code matches more than one item. Check its unique accession label.')
    const item=matches[0]??null,snapshot={codeType,item,condition}
    if(item&&!(await expectedHit(q,id,item))&&belongsToScope(s,item))await insertExpected(q,id,[item])
    await q.execute(`INSERT INTO stocktake_scans(stocktake_session_id,request_key,entered_barcode,resolved_asset_kind,resolved_source_item_id,observed_shelf_label,scan_source,lookup_snapshot,scanned_by_user_id,scanned_by_label) VALUES (?,?,?,?,?,?,'scanner',?,?,?)`,[id,requestKey,code,item?.kind??null,item?.id??null,shelf,JSON.stringify(snapshot),actor.userId,actor.label])
    return {detail:await detail(q,s),item,stored:null,snapshot:snapshot as Record<string,unknown>}
   })
   // A retried scan whose inventory change already succeeded must not change inventory again.
   if(saved.stored)return {...saved.detail,scanResult:{inventory:publicOutcome(saved.stored)}}
   const inventory=await applyInventory(saved.item,condition,actor)
   if(inventory.status!=='applied')return {...saved.detail,scanResult:{inventory:publicOutcome(inventory)}}
   await database.execute('UPDATE stocktake_scans SET lookup_snapshot=? WHERE stocktake_session_id=? AND request_key=?',[JSON.stringify({...saved.snapshot,inventory}),id,requestKey])
   const refreshed=await transaction(async q=>detail(q,await session(q,id)))
   return {...refreshed,scanResult:{inventory:publicOutcome(inventory)}}
  },
  async finish(id:number,body:Record<string,unknown>,actor:InventoryRequestActor){return transaction(async q=>{
   const s=await session(q,id,true);if(s.status==='reviewed'&&snapshot(s).finalReport)return detail(q,s);active(s)
   const r=await report(q,s);if(body.reviewToken!==reportToken(r))throw new HttpError(409,'STOCKTAKE_REVIEW_CHANGED','The count changed. Refresh and review the latest results before finishing.')
   const note=text(body.note,'a review note',500);if(body.reviewed!==true)throw fail('Review the results before finishing.')
   for(const f of r.findings){await q.execute(`INSERT INTO stocktake_discrepancies(stocktake_session_id,finding_key,finding_code,stocktake_expected_item_id,stocktake_scan_id,evidence_snapshot) VALUES (?,?,?,?,?,?) ON CONFLICT(stocktake_session_id,finding_key) DO UPDATE SET evidence_snapshot=EXCLUDED.evidence_snapshot`,[id,f.key,f.code,f.expectedId,f.scanId,JSON.stringify(f)])}
   await q.execute(`UPDATE stocktake_sessions SET status='reviewed',closed_at=NOW(),closed_by_user_id=?,closed_by_label=?,reviewed_at=NOW(),reviewed_by_user_id=?,reviewed_by_label=?,scope_snapshot=?,row_version=row_version+1,updated_at=NOW() WHERE stocktake_session_id=?`,[actor.userId,actor.label,actor.userId,actor.label,JSON.stringify({...snapshot(s),finalReport:r,reviewNote:note}),id])
   return detail(q,await session(q,id))
  })},
  async cancel(id:number,body:Record<string,unknown>,actor:InventoryRequestActor){const reason=text(body.reason,'a cancellation reason',500);return transaction(async q=>{const s=await session(q,id,true);if(s.status==='cancelled')return detail(q,s);active(s);const r=await report(q,s);await q.execute(`UPDATE stocktake_sessions SET status='cancelled',cancelled_at=NOW(),cancelled_by_user_id=?,cancelled_by_label=?,cancel_reason=?,scope_snapshot=?,row_version=row_version+1,updated_at=NOW() WHERE stocktake_session_id=?`,[actor.userId,actor.label,reason,JSON.stringify({...snapshot(s),finalReport:r}),id]);return detail(q,await session(q,id))})},
 }
}
