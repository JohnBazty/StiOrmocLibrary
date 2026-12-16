import { createPaymentsRepository } from '../payments/payments.repository.ts'
import { createPrintingService } from './printing.service.ts'
import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { PGlite } from '@electric-sql/pglite'
import { PDFDocument, rgb, StandardFonts } from 'pdf-lib'
import { toPgPlaceholders } from '../../config/sql.js'
import { createPrintingPhaseOneService } from './printing-phase-one.service.ts'
import { analyzePrintPages } from './printing-page-analysis.ts'
import { parseSetup, pricePages, printingWindow, type PrintSetup } from './printing-phase-one.rules.ts'

const setup:PrintSetup={version:1,imageFeeMono:100,imageFeeColor:300,scheduleEnabled:true,weekly:[{day:1,opens:'07:00',closes:'17:00'}],exceptions:[]}
test('Manila opening windows enforce exact boundaries, closed exceptions and next opening',()=>{
 assert.equal(printingWindow(setup,new Date('2026-11-15T23:00:00Z')).open,true)
 assert.equal(printingWindow(setup,new Date('2026-11-16T08:59:59Z')).open,true)
 const closed=printingWindow(setup,new Date('2026-11-16T09:00:00Z'))
 assert.equal(closed.open,false);assert.equal(closed.nextOpening,'2026-11-23T07:00:00+08:00')
 const holiday={...setup,exceptions:[{date:'2026-11-16',windows:[],reason:'School holiday'}]}
 assert.equal(printingWindow(holiday,new Date('2026-11-16T01:00:00Z')).reason,'School holiday')
 assert.equal(printingWindow({...holiday,scheduleEnabled:false}).open,true)
 assert.throws(()=>parseSetup({...setup,imageFeeMono:0}))
 assert.throws(()=>parseSetup({...setup,imageFeeColor:0}))
 assert.throws(()=>parseSetup({...setup,imageFeeMono:'1.50'}))
 assert.throws(()=>parseSetup({...setup,imageFeeMono:'1.001'}))
 assert.throws(()=>parseSetup({...setup,imageFeeColor:'-2'}))
 assert.throws(()=>parseSetup({...setup,weekly:[{day:1,opens:'09:00',closes:'10:00'},{day:1,opens:'09:30',closes:'11:00'}]}))
 assert.throws(()=>parseSetup({...setup,exceptions:[{date:'2026-02-30',windows:[]}]}))
})
test('mixed-page totals count image additions once per eligible page per copy',()=>{
 const pages=[{page:1,hasImage:true,hasColor:false,imageReview:true},{page:2,hasImage:true,hasColor:true,imageReview:false},{page:3,hasImage:false,hasColor:true,imageReview:false}]
 const bill=pricePages(pages,3,'Automatic',200,500,setup)
 assert.equal(bill.baseCentavos,3600);assert.equal(bill.imageCentavos,900);assert.equal(bill.totalCentavos,4500)
 assert.deepEqual(bill.images,[2]);assert.equal(bill.monoPages,1);assert.equal(bill.colorPages,2)
 const reviewed=pricePages(pages,3,'Monochrome',200,500,setup,[1,2])
 assert.equal(reviewed.baseCentavos,1800);assert.equal(reviewed.imageCentavos,600)
})
test('real PDF analysis detects colored text and images while requiring image-fee review',async()=>{
 const pdf=await PDFDocument.create(),font=await pdf.embedFont(StandardFonts.Helvetica)
 pdf.addPage().drawText('Black text',{font,color:rgb(0,0,0)})
 pdf.addPage().drawText('Colored text without photographs',{font,color:rgb(.85,.1,.1)})
 const image=await pdf.embedPng(Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=','base64'))
 const page=pdf.addPage();page.drawImage(image,{x:40,y:40,width:100,height:100});page.drawImage(image,{x:200,y:40,width:100,height:100})
 const result=await analyzePrintPages(Buffer.from(await pdf.save()))
 assert.equal(result.pages.length,3);assert.equal(result.pages[0].hasColor,false);assert.equal(result.pages[1].hasColor,true)
 assert.equal(result.pages[1].hasImage,false);assert.equal(result.pages[2].hasImage,true);assert.equal(result.pages[2].imageReview,true)
 await assert.rejects(analyzePrintPages(Buffer.from('invalid PDF')),{code:'PRINT_ANALYSIS_UNAVAILABLE'})
})

test('private printing workflow freezes prices, rejects stale/foreign input and requires photocopy price acceptance',async()=>{
 const pg=new PGlite(),files=new Map<string,Buffer>()
 try {
  await pg.exec(`CREATE ROLE anon;CREATE ROLE authenticated;
   CREATE TABLE users(user_id bigint PRIMARY KEY,school_id text,full_name text,user_role text,account_status text);
   CREATE TABLE accounts(account_id bigint PRIMARY KEY,user_id bigint REFERENCES users,role text,account_status text);
   CREATE TABLE bond_paper_stocks(paper_stock_id bigint PRIMARY KEY,paper_size_dimension text,is_active boolean,deleted_at timestamptz,configuration_version int DEFAULT 1);
   CREATE TABLE paper_brand_stocks(paper_brand_stock_id bigint PRIMARY KEY,paper_stock_id bigint REFERENCES bond_paper_stocks,brand text,deleted_at timestamptz);
   CREATE TABLE print_pricing_rules(pricing_rule_id bigint,print_type text,paper_size text,price_per_page numeric(10,2),is_active int);
   CREATE TABLE print_supply_details(paper_stock_id bigint,width numeric,height numeric,dimension_unit text);
   CREATE TABLE printing_service_settings(settings_id int PRIMARY KEY,accepting_requests int,unavailable_reason text,updated_at timestamptz);
   CREATE TABLE print_requests(documents_expired_at timestamptz,document_retention_hold boolean DEFAULT false,request_id bigint GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,user_id bigint,file_name text,file_path text,number_of_copies int,print_type text,paper_size text,page_count int,total_sheets int,optional_notes text,calculated_cost numeric(12,2),payment_status text,job_status text,row_version int DEFAULT 1,updated_at timestamptz);
   CREATE TABLE print_cash_payments(print_cash_payment_id bigint,request_id bigint,amount_paid numeric);
   CREATE TABLE print_payment_receipts(print_cash_payment_id bigint,request_id bigint,amount_received numeric,receipt_status text);
   CREATE TABLE print_status_history(request_id bigint,from_status text,to_status text,changed_by_user_id bigint,reason text);
   CREATE TABLE notifications(user_id bigint,message_title text,message_body text,trigger_type text,source_type text,source_id bigint,action_path text,priority text,dedupe_key text,delivered_at timestamptz,UNIQUE(user_id,dedupe_key));
   INSERT INTO users VALUES(7,'QA','Borrower','Student','Active'),(8,'OTHER','Other','Student','Active'),(9,'DESK','Desk','Librarian','Active');
   INSERT INTO accounts VALUES(70,7,'Student','Active'),(80,8,'Student','Active'),(90,9,'Librarian','Active');
   INSERT INTO bond_paper_stocks VALUES(1,'A4',TRUE,NULL,1);
   INSERT INTO paper_brand_stocks VALUES(1,1,'Brand One',NULL);
   INSERT INTO print_pricing_rules VALUES(1,'Monochrome','A4',2,1),(2,'Colored','A4',5,1);
   INSERT INTO printing_service_settings VALUES(1,1,NULL,NOW());
   INSERT INTO print_requests(user_id,calculated_cost,file_name,job_status,payment_status) VALUES(7,10,'Legacy','Pending','Unpaid');`)
  await pg.exec(readFileSync(new URL('../../../../../database/supabase/051_loaded_paper_brand_prices.sql',import.meta.url),'utf8'))
  await pg.exec(readFileSync(new URL('../../../../../database/supabase/053_printing_analysis_and_service_setup.sql',import.meta.url),'utf8'))
  const execute=async(sql:string,args:unknown[]=[])=>{
   const write=/^\s*(INSERT|UPDATE|DELETE)/i.test(sql),insert=/^\s*INSERT/i.test(sql)
   const result=await pg.query<any>(toPgPlaceholders(sql)+(insert&&!/RETURNING/i.test(sql)?' RETURNING *':''),args)
   return [write?{insertId:Number(result.rows[0]?.request_id??0),affectedRows:result.affectedRows,rows:result.rows}:result.rows]
  }
  const connection={execute,beginTransaction:()=>pg.exec('BEGIN'),commit:()=>pg.exec('COMMIT'),rollback:()=>pg.exec('ROLLBACK'),release(){}}
  const pool={execute,getConnection:async()=>connection} as never
  const source=Buffer.from('%PDF-private-document'),service=createPrintingPhaseOneService(pool,{
   inspect:async()=>({pageCount:2,sourceHash:'a'.repeat(64),printableName:'private.pdf',printableFile:{buffer:source} as Express.Multer.File}),
   analyze:async()=>({pages:[{page:1,hasImage:false,hasColor:false,imageReview:false},{page:2,hasImage:true,hasColor:true,imageReview:true}],engine:'qa'}),
   store:async file=>{const id=randomUUID();files.set(id,file!.buffer);return {storedPath:id} as any},read:async id=>Buffer.from(files.get(id)!),remove:async id=>{files.delete(id)},
  })
  const owner={accountId:70,schoolId:'QA',role:'Student'},other={accountId:80,schoolId:'OTHER',role:'Student'},staff={accountId:90,schoolId:'DESK',role:'Librarian'}
  const body={service_kind:'Print',number_of_copies:2,print_type:'Automatic',paper_size:'A4'}
  const quote=await service.quote(owner,body,{mimetype:'application/pdf'} as any)
  assert.equal(quote.calculated_cost,14);assert.equal(quote.needs_review,false)
  await assert.rejects(service.preview(other,quote.analysis_id),{status:409})
  assert.deepEqual(await service.preview(owner,quote.analysis_id),source)
  await pg.exec("UPDATE printing_document_analyses SET page_findings=jsonb_set(page_findings,'{paper}',jsonb_build_object('heightMm',297,'widthMm',210,'name','A4'))")
  const input={...body,request_key:randomUUID(),analysis_id:quote.analysis_id,document_sha256:quote.document_sha256,settings_version:1,quoted_cost:14,paper_brand_stock_id:quote.paper_brand_stock_id??0,quoted_mono_rate:quote.pricing.monoRate,quoted_color_rate:quote.pricing.colorRate}
  const accepted=await service.submit(owner,input)
  assert.equal((await service.submit(owner,input)).request_id,accepted.request_id)
  await assert.rejects(service.submit(owner,{...input,number_of_copies:3}),{status:409})
  await pg.exec('UPDATE print_pricing_rules SET price_per_page=9')
  assert.equal(Number((await pg.query<any>('SELECT calculated_cost FROM print_requests WHERE request_id=$1',[accepted.request_id])).rows[0].calculated_cost),14)
  const stale=await service.quote(owner,{...body,analysis_id:quote.analysis_id})
  await pg.exec('UPDATE print_pricing_rules SET price_per_page=10')
  await assert.rejects(service.submit(owner,{...input,request_key:randomUUID(),quoted_cost:stale.calculated_cost}),{status:409})
  const photocopy={service_kind:'Photocopy',number_of_copies:1,print_type:'Automatic',paper_size:'A4',page_count:2}
  const pq=await service.quote(owner,photocopy)
  assert.equal(pq.needs_review,false)
  const readyPhotocopy=await service.submit(owner,{...photocopy,request_key:randomUUID(),settings_version:1,quoted_cost:pq.calculated_cost,paper_brand_stock_id:pq.paper_brand_stock_id??0,quoted_mono_rate:pq.pricing.monoRate,quoted_color_rate:pq.pricing.colorRate})
  assert.equal(readyPhotocopy.pricing_review_state,'Ready')
  assert.ok(await createPaymentsRepository(connection as never).charge({kind:'Printing',targetId:readyPhotocopy.request_id},7),'photocopy request is immediately payable without page review')
  const unused=await service.quote(owner,body,{mimetype:'application/pdf'} as any)
  await pg.exec("UPDATE printing_document_analyses SET expires_at=NOW()-INTERVAL '1 minute'")
  assert.equal(await service.cleanupExpired(),1,'only expired unsubmitted previews are removed')
  assert.equal(files.size,1,'request-linked artifact remains protected')
  await assert.rejects(service.preview(owner,unused.analysis_id),{status:409})
  await pg.exec('UPDATE printing_service_settings SET accepting_requests=0')
  const closedQuote=await service.quote(owner,photocopy);await assert.rejects(service.submit(owner,{...photocopy,request_key:randomUUID(),settings_version:1,quoted_cost:closedQuote.calculated_cost}),{status:422})
  assert.deepEqual(await service.requestPreview(owner,accepted.request_id),source,'closing intake does not block existing documents')
  await pg.query('UPDATE print_requests SET documents_expired_at=NOW() WHERE request_id=$1',[accepted.request_id])
  await assert.rejects(service.requestPreview(owner,accepted.request_id),{status:410})
  await assert.rejects(service.saveConfiguration(owner,{...setup,imageFeeMono:1,imageFeeColor:1}),{status:403})
  await assert.rejects(service.saveConfiguration(staff,{...setup,imageFeeMono:0,imageFeeColor:1,scheduleEnabled:false}),{status:422})
  await assert.rejects(service.saveConfiguration(staff,{...setup,imageFeeMono:1.5,imageFeeColor:1,scheduleEnabled:false}),{status:422})
  const config=await service.saveConfiguration(staff,{...setup,imageFeeMono:1,imageFeeColor:1,scheduleEnabled:false})
  assert.equal(config.version,2)
  // Shared policy must apply to both services, including verified image additions.
  const shared=await service.saveConfiguration(staff,{...config,imageFeeMono:2,imageFeeColor:3,scheduleEnabled:false})
  await pg.exec('UPDATE printing_service_settings SET accepting_requests=1')
  for(const kind of ['Print','Photocopy']) {
   const request={...body,service_kind:kind,page_count:2}
   const fresh=await service.quote(owner,request,kind==='Print'?{mimetype:'application/pdf'} as any:undefined)
   const submitted=await service.submit(owner,{...request,request_key:randomUUID(),analysis_id:fresh.analysis_id,document_sha256:fresh.document_sha256,settings_version:shared.version,quoted_cost:fresh.calculated_cost,paper_brand_stock_id:fresh.paper_brand_stock_id??0,quoted_mono_rate:fresh.pricing.monoRate,quoted_color_rate:fresh.pricing.colorRate})
   assert.equal(submitted.pricing_review_state,'Ready',`${kind} is immediately ready for payment without page review`)
  }
  await service.saveConfiguration(staff,{...shared,scheduleEnabled:true,weekly:[],exceptions:[]})
  assert.equal((await service.serviceStatus()).accepting_requests,0)
  for(const kind of ['Print','Photocopy']) {
   await assert.rejects(service.submit(owner,{...body,service_kind:kind,request_key:randomUUID()}),error=>{
    assert.equal((error as any).status,422)
    assert.match((error as Error).message,/closed|No printing opening/i)
    return true
   },`${kind} must respect the shared closed schedule`)
  }
  const protections=await pg.query<any>("SELECT relname,relrowsecurity,has_table_privilege('anon',oid,'SELECT') AS anon FROM pg_class WHERE relname IN ('printing_phase_one_settings','printing_setup_events','printing_document_analyses','printing_price_review_events')")
  assert.equal(protections.rows.length,4);assert.ok(protections.rows.every(row=>row.relrowsecurity&&!row.anon))
  assert.equal((await pg.query<any>('SELECT pricing_review_state FROM print_requests WHERE request_id=1')).rows[0].pricing_review_state,'Ready')
 }finally{await pg.close()}
})
