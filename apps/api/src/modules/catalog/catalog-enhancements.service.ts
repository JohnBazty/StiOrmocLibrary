import {acceptedImportCover} from './import-cover.service.ts'
import { listManagedShelves, lockShelfCapacity, saveManagedShelf } from './shelf-capacity.service.ts'
import { importCopyPlacement } from './import-placement.ts'
import { createHash, randomUUID } from 'node:crypto'
import { lookupReviewFacts } from './import-lookup-fill.ts'
import { createClient } from '@supabase/supabase-js'
import type { PoolConnection, RowDataPacket, ResultSetHeader } from '../../config/db.js'
import { db } from '../../config/db.js'
import { env } from '../../config/env.js'
import { HttpError } from '../../core/http-error.ts'
import { assignDeweyCopies, deweyService, type ReviewedDewey } from './dewey.service.ts'
import { deweyCode } from './dewey-lookup.service.ts'
import { normalizeIsbn } from './catalog.validation.ts'
import { requireLibraryActor } from '../../core/library-permissions.ts'
import { borrowableBookCopySql } from '../inventory/book-copy-eligibility.ts'
import { refreshCollectionReview } from './collection-review.service.ts'
import { clean, holdingsFields, holdingsIdentity, holdingsMappingIdentity, identityList, key, mappedRows, positiveId, readHoldings, validateHoldingsData, type HoldingsData, type SheetMapping } from './holdings-parser.ts'
import { parseImportDate, retainImportCorrections, type ImportReferences } from './holdings-cleanup.ts'
import { insertAuthors, insertLegacyBookMaterial, insertPhysicalCopy, insertTitle } from './catalog.repository.ts'
import { lockCategoryShelf, reserveBarcodeSequence } from './bulk-book.repository.ts'
import { COVER_MAX_BYTES, coverSignatureMatches, removeStoredCover, storeCoverImage } from './cover-image.storage.ts'

const fail=(message:string,status=422)=>new HttpError(status,'CATALOG_REVIEW_REQUIRED',message)
const id=(value:unknown)=>{const n=positiveId(value);if(!n)throw fail('Choose a valid record.');return n}
type Query=Pick<PoolConnection,'execute'>
async function rows(q:Query,sql:string,values:any[]=[]){const [data]=await q.execute<RowDataPacket[]>(sql,values);return data}
async function transaction<T>(actor:number,fn:(c:PoolConnection)=>Promise<T>){const c=await db.getConnection();try{await c.beginTransaction();await lockShelfCapacity(c);await requireLibraryActor(c,actor,'library.manage');const result=await fn(c);await c.commit();return result}catch(e){await c.rollback();throw e}finally{c.release()}}
const foundation={locations:{table:'catalog_locations',id:'location_id'},programs:{table:'catalog_programs',id:'program_id'},courses:{table:'catalog_courses',id:'course_id'},types:{table:'catalog_resource_types',id:'type_id'}} as const
type FoundationKind=keyof typeof foundation
function foundationKind(value:string):FoundationKind{if(!Object.hasOwn(foundation,value))throw fail('Choose locations, programs, courses or types.');return value as FoundationKind}
export async function catalogOptions(publicOnly=false){
 const result:Record<string,unknown>={}
 for(const [kind,spec] of Object.entries(foundation)){if(kind==='locations')continue;result[kind]=await rows(db,`SELECT ${spec.id} AS id,name,lifecycle_status AS status,row_version AS version${kind==='programs'||kind==='courses'?',code':''}${kind==='courses'?',program_id AS "programId"':''}${kind==='types'?',record_kind AS "recordKind"':''}${kind==='locations'?',COALESCE((SELECT column_count FROM floor_plan_shelves s WHERE s.label=name),1) AS "columnCount",COALESCE((SELECT row_count FROM floor_plan_shelves s WHERE s.label=name),1) AS "rowCount"':''} FROM ${spec.table} ${publicOnly?"WHERE lifecycle_status='Active'":''} ORDER BY name`)}
 result.locations=(await listManagedShelves(db,!publicOnly)).map(shelf=>({...shelf,name:shelf.label}))
 result.categories=await rows(db,`SELECT category_id AS id,category_name AS name,'Active' AS status,1 AS version,shelf_location AS "shelfLocation",shelf_column AS "shelfColumn",shelf_row AS "shelfRow",record_kind AS "recordKind" FROM categories ORDER BY category_name`)
 return result
}
export async function saveFoundation(kindValue:string,recordId:unknown,body:Record<string,unknown>,actor:number){
 const kind=foundationKind(kindValue),spec=foundation[kind],record=recordId?id(recordId):null
 if(kind==='locations'){await saveManagedShelf(record,{...body,label:body.name},actor);return catalogOptions()}
 const name=clean(body.name),code=clean(body.code).toUpperCase(),status=body.status==='Archived'?'Archived':'Active'
 if(!name||name.length>(kind==='programs'||kind==='courses'?150:100))throw fail('Enter a name within the allowed length.')
 if((kind==='programs'||kind==='courses')&&(!code||code.length>40))throw fail('Enter a code up to 40 characters.')
 let program=kind==='courses'&&body.programId?id(body.programId):null
 const recordKind=kind==='types'?body.recordKind:null
 if(kind==='types'&&!['Book','Research/Thesis'].includes(String(recordKind)))throw fail('Choose Book or Research / Thesis.')
 await transaction(actor,async c=>{
  await c.execute('SELECT pg_advisory_xact_lock(734032)')
  const old=record?(await rows(c,`SELECT * FROM ${spec.table} WHERE ${spec.id}=? FOR UPDATE`,[record]))[0]:null
  if(record&&(!old||Number(old.row_version)!==Number(body.version)))throw fail('This entry changed. Refresh and try again.',409)
  if(kind==='courses'&&!program){
   if(old?.program_id){program=Number(old.program_id)}
   else{
    const shs=(await rows(c,"SELECT program_id FROM catalog_programs WHERE UPPER(code)='SHS' AND lifecycle_status='Active' LIMIT 1"))[0]
    if(shs){program=Number(shs.program_id)}
    else{
     const inserted=await rows(c,"INSERT INTO catalog_programs(code,name,lifecycle_status) VALUES('SHS','Senior High School','Active') ON CONFLICT(code) DO UPDATE SET lifecycle_status='Active' RETURNING program_id")
     program=Number(inserted[0].program_id)
    }
   }
  }
  if(program&&!(await rows(c,"SELECT program_id FROM catalog_programs WHERE program_id=? AND lifecycle_status='Active'",[program])).length)throw fail('Choose an active program.')
  if(old&&kind==='types'&&old.record_kind!==recordKind&&(await rows(c,'SELECT 1 FROM catalog_title_details WHERE type_id=? LIMIT 1',[record])).length)throw fail('The type is in use. Its book/research classification cannot change.')
  if((await rows(c,`SELECT 1 FROM ${spec.table} WHERE LOWER(name)=LOWER(?) AND ${spec.id}<>?${kind==='courses'?' AND program_id=?':''} LIMIT 1`,kind==='courses'?[name,record??0,program]:[name,record??0])).length)throw fail('An entry with this name already exists.')
  const columns=['name','lifecycle_status'],values:any[]=[name,status]
  if(kind==='programs'||kind==='courses'){columns.push('code');values.push(code)}
  if(kind==='courses'){columns.push('program_id');values.push(program)}
  if(kind==='types'){columns.push('record_kind');values.push(recordKind)}
  if(record)await c.execute(`UPDATE ${spec.table} SET ${columns.map(col=>`${col}=?`).join(',')},row_version=row_version+1,updated_at=NOW() WHERE ${spec.id}=?`,[...values,record])
  else await c.execute(`INSERT INTO ${spec.table} (${columns.join(',')}) VALUES (${columns.map(()=>'?').join(',')})`,values)
 })
 return catalogOptions()
}
const publicSelect=`SELECT t.title_id AS id,t.title,t.record_type AS kind,t.cover_image_path AS "coverImagePath",t.isbn,t.publisher,t.publication_year AS "publicationYear",t.call_number AS "callNumber",t.max_borrowable_copies AS "maxBorrowableCopies",c.category_name AS category,
 (SELECT COALESCE(CASE WHEN g.department='SHS' THEN 'Grade '||g.year_level||' · '||g.program WHEN g.department='College' THEN g.program||' · Year '||g.year_level END,rr.department_or_program) FROM research_records rr LEFT JOIN research_academic_groups g ON g.research_group_id=rr.research_group_id WHERE rr.title_id=t.title_id AND rr.viewing_status<>'Archived' ORDER BY rr.research_record_id LIMIT 1) AS department,
 (SELECT rr.adviser_name FROM research_records rr WHERE rr.title_id=t.title_id AND rr.viewing_status<>'Archived' ORDER BY rr.research_record_id LIMIT 1) AS adviser,
 (SELECT rr.research_code FROM research_records rr WHERE rr.title_id=t.title_id AND rr.viewing_status<>'Archived' ORDER BY rr.research_record_id LIMIT 1) AS "researchCode",
 (SELECT rr.keywords_text FROM research_records rr WHERE rr.title_id=t.title_id AND rr.viewing_status<>'Archived' ORDER BY rr.research_record_id LIMIT 1) AS keywords,
 CASE WHEN t.record_type='Research/Thesis' THEN COALESCE((SELECT MIN(ri.shelf_location) FROM research_inventory ri WHERE ri.title_id=t.title_id AND ri.lifecycle_status='Active'),c.shelf_location,'Research Archive') ELSE NULL END AS "shelfLocation",
 CASE WHEN t.record_type='Research/Thesis' THEN CASE WHEN EXISTS(SELECT 1 FROM research_inventory ri WHERE ri.title_id=t.title_id AND ri.lifecycle_status='Active' AND LOWER(ri.availability_status)='available') AND EXISTS(SELECT 1 FROM research_records rr WHERE rr.title_id=t.title_id AND rr.viewing_status='Available for Viewing') THEN 'Available' WHEN EXISTS(SELECT 1 FROM research_inventory ri WHERE ri.title_id=t.title_id AND ri.lifecycle_status='Active' AND LOWER(ri.availability_status)='reserved') THEN 'Reserved' ELSE 'Unavailable' END ELSE NULL END AS "accessStatus",
 COALESCE((SELECT string_agg(a.author_name,', ' ORDER BY a.author_order) FROM authors a WHERE a.title_id=t.title_id),'') AS author,
 d.copyright_year AS "copyrightYear",d.edition,d.page_count AS pages,d.synopsis,d.glossary_text AS glossary,d.row_version AS version,d.type_id AS "typeId",rt.name AS "resourceType",
 COALESCE((SELECT jsonb_agg(jsonb_build_object('id',p.program_id,'name',p.name,'code',p.code)) FROM catalog_title_programs tp JOIN catalog_programs p ON p.program_id=tp.program_id WHERE tp.title_id=t.title_id),'[]') AS programs,
 COALESCE((SELECT jsonb_agg(jsonb_build_object('id',s.course_id,'name',s.name,'programId',s.program_id,'code',s.code)) FROM catalog_title_courses tc JOIN catalog_courses s ON s.course_id=tc.course_id WHERE tc.title_id=t.title_id),'[]') AS courses,
 (SELECT COUNT(*) FROM physical_copies pc WHERE pc.title_id=t.title_id AND pc.lifecycle_status='Active') AS "copyCount",
 (SELECT COUNT(*) FROM physical_copies pc WHERE pc.title_id=t.title_id AND pc.lifecycle_status='Active' AND pc.availability_status='Borrowed') AS borrowed,
 (SELECT COUNT(*) FROM physical_copies pc WHERE pc.title_id=t.title_id AND pc.lifecycle_status='Active' AND pc.availability_status='Reserved') AS reserved,
 (SELECT COUNT(*) FROM physical_copies pc JOIN materials m ON m.material_id=pc.material_id WHERE pc.title_id=t.title_id AND pc.lifecycle_status='Active' AND pc.availability_status='Available' AND m.availability_status='Available' AND pc.condition_status NOT IN ('Lost','Damaged','For Repair')) AS available,
 COALESCE((SELECT abstract_text FROM research_records rr WHERE rr.title_id=t.title_id AND rr.viewing_status<>'Archived' ORDER BY rr.research_record_id LIMIT 1),'') AS abstract
 FROM titles t LEFT JOIN categories c ON c.category_id=t.category_id LEFT JOIN catalog_title_details d ON d.title_id=t.title_id LEFT JOIN catalog_resource_types rt ON rt.type_id=d.type_id`
function publicWhere(query:Record<string,unknown>){
 const clauses=["t.lifecycle_status='Active'","(t.record_type='Book' OR EXISTS(SELECT 1 FROM research_records rr WHERE rr.title_id=t.title_id AND rr.viewing_status<>'Archived'))"],values:any[]=[]
 const q=clean(query.q).slice(0,120);if(q){clauses.push("(t.title ILIKE ? OR t.isbn ILIKE ? OR CAST(t.publication_year AS TEXT) = ? OR EXISTS(SELECT 1 FROM authors a WHERE a.title_id=t.title_id AND a.author_name ILIKE ?) OR EXISTS(SELECT 1 FROM research_records rr LEFT JOIN research_academic_groups g ON g.research_group_id=rr.research_group_id WHERE rr.title_id=t.title_id AND rr.viewing_status<>'Archived' AND (rr.adviser_name ILIKE ? OR rr.department_or_program ILIKE ? OR rr.research_code ILIKE ? OR rr.keywords_text ILIKE ? OR g.program ILIKE ?)))");values.push(`%${q}%`,`%${q}%`,q,`%${q}%`,`%${q}%`,`%${q}%`,`%${q}%`,`%${q}%`,`%${q}%`)}
 if(['Book','Research/Thesis'].includes(String(query.kind))){clauses.push('t.record_type=?');values.push(query.kind)}
 if(positiveId(query.categoryId)){clauses.push('t.category_id=?');values.push(positiveId(query.categoryId))}
 for(const [param,table,col] of [['programId','catalog_title_programs','program_id'],['courseId','catalog_title_courses','course_id'],['typeId','catalog_title_details','type_id']])if(positiveId(query[param])){clauses.push(`EXISTS(SELECT 1 FROM ${table} f WHERE f.title_id=t.title_id AND f.${col}=?)`);values.push(positiveId(query[param]))}
 return {sql:clauses.join(' AND '),values}
}
export async function publicCatalog(query:Record<string,unknown>){const where=publicWhere(query),page=Math.max(1,Math.min(10000,positiveId(query.page)??1)),limit=24
 const [items,count]=await Promise.all([rows(db,`${publicSelect} WHERE ${where.sql} ORDER BY t.title,t.title_id LIMIT ${limit} OFFSET ${(page-1)*limit}`,where.values),rows(db,`SELECT COUNT(*) AS total FROM titles t WHERE ${where.sql}`,where.values)])
 return {items,pagination:{page,limit,total:Number(count[0].total)}}
}
export async function publicDetail(value:unknown){const titleId=id(value),where=publicWhere({}),book=(await rows(db,`${publicSelect} WHERE ${where.sql} AND t.title_id=?`,[titleId]))[0];if(!book)throw fail('This catalog entry is unavailable.',404)
 const copies=book.kind==='Book'?await rows(db,`SELECT d.code AS "deweyCode",d.description AS "deweyDescription",
   pc.physical_copy_id AS id,pc.accession_number AS accession,pc.barcode,pc.shelf_location AS shelf,
   pc.shelf_column AS "shelfColumn",pc.shelf_row AS "shelfRow",pc.row_version AS version,
   pc.condition_status AS condition,COALESCE(cd.name,pc.condition_status) AS "conditionLabel",
   pc.availability_status AS availability,(${borrowableBookCopySql}) AS "canBorrow"
   FROM physical_copies pc LEFT JOIN copy_conditions cd ON cd.condition_id=pc.condition_detail_id
   LEFT JOIN dewey_classifications d ON d.classification_id=pc.dewey_classification_id
   WHERE pc.title_id=? AND pc.lifecycle_status='Active' ORDER BY pc.physical_copy_id`,[titleId]):await rows(db,`SELECT research_inventory_id AS id,accession_number AS accession,barcode,shelf_location AS shelf,shelf_column AS "shelfColumn",shelf_row AS "shelfRow",row_version AS version,condition_state AS condition,availability_status AS availability FROM research_inventory WHERE title_id=? AND lifecycle_status='Active' ORDER BY research_inventory_id`,[titleId])
 const files=await rows(db,"SELECT file_id AS id,original_name AS name,byte_size AS size,created_at AS uploaded FROM catalog_digital_files WHERE title_id=? AND lifecycle_status='Active' ORDER BY file_id",[titleId])
 return {...book,version:Number(book.version??0),copies,files}
}
function ids(value:unknown){if(!Array.isArray(value)||value.length>50)throw fail('Select at most 50 program or course links.');return [...new Set(value.map(id))]}
export async function saveDetails(value:unknown,body:Record<string,unknown>,actor:number){
 const titleId=id(value),copyright=body.copyrightYear===''||body.copyrightYear==null?null:Number(body.copyrightYear),pages=body.pages===''||body.pages==null?null:Number(body.pages),edition=clean(body.edition),synopsis=String(body.synopsis??'').trim(),glossary=String(body.glossary??'').trim(),typeId=body.typeId?id(body.typeId):null,programs=ids(body.programIds??[]),courses=ids(body.courseIds??[])
 if(copyright!==null&&(!Number.isInteger(copyright)||copyright<1000||copyright>new Date().getFullYear()))throw fail('Enter a valid copyright year or leave it blank.')
 if(pages!==null&&(!Number.isSafeInteger(pages)||pages<1||pages>1000000))throw fail('Enter a positive page count or leave it blank.')
 if(edition.length>100||synopsis.length>50000||glossary.length>50000)throw fail('Edition or descriptive text is too long.')
 await transaction(actor,async c=>{
  const title=(await rows(c,"SELECT record_type FROM titles WHERE title_id=? AND lifecycle_status='Active' FOR UPDATE",[titleId]))[0];if(!title)throw fail('Choose an active title.')
  const old=(await rows(c,'SELECT row_version FROM catalog_title_details WHERE title_id=? FOR UPDATE',[titleId]))[0]
  if(Number(body.version)!==Number(old?.row_version??0))throw fail('The details changed. Reload before saving.',409)
  if(typeId&&!(await rows(c,"SELECT 1 FROM catalog_resource_types WHERE type_id=? AND lifecycle_status='Active' AND record_kind=?",[typeId,title.record_type])).length)throw fail('Choose an active resource type matching this title.')
  for(const program of programs)if(!(await rows(c,"SELECT 1 FROM catalog_programs WHERE program_id=? AND lifecycle_status='Active'",[program])).length)throw fail('Choose active programs.')
  for(const course of courses){const row=(await rows(c,"SELECT program_id FROM catalog_courses WHERE course_id=? AND lifecycle_status='Active'",[course]))[0];if(!row||!programs.includes(Number(row.program_id)))throw fail('Each course must belong to a selected program.')}
  await c.execute(`INSERT INTO catalog_title_details(title_id,copyright_year,edition,page_count,synopsis,glossary_text,type_id,updated_by) VALUES (?,?,?,?,?,?,?,?) ON CONFLICT(title_id) DO UPDATE SET copyright_year=EXCLUDED.copyright_year,edition=EXCLUDED.edition,page_count=EXCLUDED.page_count,synopsis=EXCLUDED.synopsis,glossary_text=EXCLUDED.glossary_text,type_id=EXCLUDED.type_id,updated_by=EXCLUDED.updated_by,row_version=catalog_title_details.row_version+1,updated_at=NOW()`,[titleId,copyright,edition||null,pages,synopsis,glossary,typeId,actor])
  await c.execute('DELETE FROM catalog_title_courses WHERE title_id=?',[titleId]);await c.execute('DELETE FROM catalog_title_programs WHERE title_id=?',[titleId])
  for(const program of programs)await c.execute('INSERT INTO catalog_title_programs(title_id,program_id) VALUES (?,?)',[titleId,program])
  for(const course of courses)await c.execute('INSERT INTO catalog_title_courses(title_id,course_id) VALUES (?,?)',[titleId,course])
  await refreshCollectionReview(c)
 });return publicDetail(titleId)
}
const bucket='catalog-digital-files'
const storage=()=>{if(!env.supabase.url||!env.supabase.secretKey)throw fail('Digital file storage is unavailable.',503);return createClient(env.supabase.url,env.supabase.secretKey,{auth:{persistSession:false,autoRefreshToken:false}}).storage.from(bucket)}
export async function uploadDigital(value:unknown,file:Express.Multer.File|undefined,body:Record<string,unknown>,actor:number){
 const titleId=id(value),note=clean(body.permissionNote)
 if(body.permissionConfirmed!=='true'||!note||note.length>1000)throw fail('Confirm permission for public distribution and record its basis.')
 if(!file||file.buffer.length<5||file.buffer.length>4194304||file.buffer.subarray(0,5).toString()!=='%PDF-'||!/\.pdf$/i.test(file.originalname))throw fail('Choose a PDF up to 4 MB.')
 const path=`${titleId}/${randomUUID()}.pdf`,store=storage();let uploaded=false
 try{await transaction(actor,async c=>{
  if(!(await rows(c,"SELECT title_id FROM titles WHERE title_id=? AND lifecycle_status='Active' FOR UPDATE",[titleId])).length)throw fail('Choose an active title.')
  const upload=await store.upload(path,file.buffer,{contentType:'application/pdf',upsert:false});if(upload.error)throw fail('The file could not be uploaded. Try again.',503)
  uploaded=true
  await c.execute('INSERT INTO catalog_digital_files(title_id,storage_path,original_name,byte_size,permission_note,uploaded_by) VALUES (?,?,?,?,?,?)',[titleId,path,file.originalname.slice(0,255),file.buffer.length,note,actor])
 })}catch(e){if(uploaded)await store.remove([path]);throw e}return publicDetail(titleId)
}
const COVER_MIME_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp'])
export async function uploadCover(value: unknown, file: Express.Multer.File | undefined, actor: number) {
 const titleId = id(value)
 if (!file || !COVER_MIME_TYPES.has(file.mimetype)) throw new HttpError(422, 'BOOK_COVER_INVALID', 'Book cover must be a JPEG, PNG, or WebP image.')
 if (!file.buffer.length || file.buffer.length > COVER_MAX_BYTES) throw new HttpError(422, 'BOOK_COVER_INVALID', 'Book cover must not exceed 2 MB.')
 if (!coverSignatureMatches(file.mimetype, file.buffer)) throw new HttpError(422, 'BOOK_COVER_INVALID', 'The uploaded file content does not match its declared image type.')
 let storedPath: string | null = null
 let previousPath: string | null = null
 try {
  await transaction(actor, async c => {
   const existing = await rows(c, "SELECT cover_image_path FROM titles WHERE title_id=? AND lifecycle_status='Active' FOR UPDATE", [titleId])
   if (!existing.length) throw fail('Choose an active title.', 404)
   previousPath = existing[0]?.cover_image_path ? String(existing[0].cover_image_path) : null
   const dataUri = `data:${file.mimetype};base64,${file.buffer.toString('base64')}`
   storedPath = await storeCoverImage(dataUri)
   await c.execute('UPDATE titles SET cover_image_path=?, updated_at=NOW() WHERE title_id=?', [storedPath, titleId])
  })
 } catch (e) {
  if (storedPath) await removeStoredCover(storedPath).catch(() => undefined)
  throw e
 }
 if (previousPath && previousPath !== storedPath) await removeStoredCover(previousPath).catch(() => undefined)
 return { titleId, coverImagePath: storedPath! }
}
export async function archiveDigital(value:unknown,actor:number){await transaction(actor,async c=>{await c.execute("UPDATE catalog_digital_files SET lifecycle_status='Archived' WHERE file_id=?",[id(value)])});return {archived:true}}
export async function digitalDownload(value:unknown){const file=(await rows(db,"SELECT f.storage_path,f.original_name FROM catalog_digital_files f JOIN titles t ON t.title_id=f.title_id WHERE f.file_id=? AND f.lifecycle_status='Active' AND t.lifecycle_status='Active' AND LENGTH(TRIM(f.permission_note))>0",[id(value)]))[0];if(!file)throw fail('This digital file is unavailable.',404)
 const result=await storage().download(file.storage_path);if(result.error||!result.data)throw fail('The digital file could not be downloaded.',503)
 return {bytes:Buffer.from(await result.data.arrayBuffer()),name:String(file.original_name)}
}
export async function inspectHoldings(file:Express.Multer.File|undefined){if(!file)throw fail('Choose a holdings file.');const sheets=await readHoldings(file);return sheets.map(s=>({name:s.name,rowCount:s.rows.length,headers:s.headers,mapping:s.mapping,preview:s.rows.slice(0,12)}))}
export async function stageHoldings(file:Express.Multer.File|undefined,mappings:SheetMapping[],actor:number){
 if(!file)throw fail('Choose a holdings file.');if(!Array.isArray(mappings)||!mappings.length||mappings.length>12)throw fail('Confirm the sheet mappings.')
 const sheets=await readHoldings(file)
 const [categories,locations]=await Promise.all([
  rows(db,"SELECT category_id AS id,category_name AS name,'Active' AS status FROM categories WHERE COALESCE(record_kind,'Book')='Book'"),
  rows(db,"SELECT location_id AS id,name,lifecycle_status AS status FROM catalog_locations WHERE lifecycle_status='Active'"),
 ])
 const {items,ignored}=mappedRows(sheets,mappings,{categories,locations} as ImportReferences)
 for(const item of items){item.data.accessions='';item.data.generateAccessions=true}
 const fingerprint=createHash('sha256').update(file.buffer).update(holdingsMappingIdentity(mappings)).digest('hex')
 const batchId=await transaction(actor,async c=>{
  const [insert]=await c.execute<ResultSetHeader>('INSERT INTO catalog_import_batches(fingerprint,filename,mapping_json,created_by) VALUES (?,?,?::jsonb,?) ON CONFLICT(fingerprint) DO NOTHING',[fingerprint,file.originalname.slice(0,255),JSON.stringify(mappings),actor])
  const batch=(await rows(c,'SELECT batch_id FROM catalog_import_batches WHERE fingerprint=? FOR UPDATE',[fingerprint]))[0]
  if(insert.affectedRows)await c.execute(`INSERT INTO catalog_import_rows(batch_id,sheet_name,source_row,source_json,data_json) SELECT ?,entry->>'sheet',(entry->>'sourceRow')::integer,entry->'source',entry->'data' FROM jsonb_array_elements(?::jsonb) entry`,[batch.batch_id,JSON.stringify(items)])
  return Number(batch.batch_id)
 });return {batchId,ignored,reused:!(await rows(db,"SELECT 1 FROM catalog_import_rows WHERE batch_id=? AND status<>'Review' LIMIT 1",[batchId])).length?false:true}
}
export async function importBatches(){return rows(db,`SELECT b.batch_id AS id,b.filename,b.created_at AS created,COUNT(r.import_row_id)::int AS total,COUNT(*) FILTER(WHERE r.status='Imported')::int AS imported,COUNT(*) FILTER(WHERE r.status='Skipped')::int AS skipped,COUNT(*) FILTER(WHERE r.status='Ready')::int AS ready FROM catalog_import_batches b LEFT JOIN catalog_import_rows r ON r.batch_id=b.batch_id GROUP BY b.batch_id ORDER BY b.batch_id DESC LIMIT 50`)}
async function matchTitles(q:Query,data:HoldingsData){return rows(q,`SELECT t.title_id AS id,t.title,t.isbn,t.lifecycle_status AS status,COALESCE((SELECT string_agg(author_name,', ' ORDER BY author_order) FROM authors WHERE title_id=t.title_id),'') AS author FROM titles t WHERE t.record_type='Book' AND ((?<>'' AND t.isbn=?) OR LOWER(TRIM(t.title))=LOWER(TRIM(?))) ORDER BY t.title_id LIMIT 20`,[data.isbn,data.isbn,data.title])}
export async function importBatch(value:unknown){const batchId=id(value),batch=(await rows(db,'SELECT batch_id AS id,filename,mapping_json AS mapping FROM catalog_import_batches WHERE batch_id=?',[batchId]))[0];if(!batch)throw fail('Import batch not found.',404)
 const entries=await rows(db,'SELECT import_row_id AS id,sheet_name AS sheet,source_row AS "sourceRow",source_json AS source,data_json AS data,status,decision,target_title_id AS "targetTitleId",reuse_row_id AS "reuseRowId",row_version AS version,result_json AS result,error_text AS error FROM catalog_import_rows WHERE batch_id=? ORDER BY import_row_id',[batchId])
 const groups=new Map<string,number[]>();for(const row of entries){const identity=holdingsIdentity(row.data);groups.set(identity,[...(groups.get(identity)??[]),Number(row.id)])}
 // Match titles once per identity, rather than once per repeated workbook row.
 const existing=await rows(db,`SELECT t.title_id AS id,t.title,t.isbn,t.lifecycle_status AS status,COALESCE((SELECT string_agg(author_name,', ' ORDER BY author_order) FROM authors WHERE title_id=t.title_id),'') AS author FROM titles t WHERE t.record_type='Book'`)
 const matches=new Map<string,RowDataPacket[]>();for(const row of entries){const identity=holdingsIdentity(row.data);if(!matches.has(identity))matches.set(identity,existing.filter(t=>(row.data.isbn&&t.isbn===row.data.isbn)||key(t.title)===key(row.data.title)).slice(0,20));row.matches=matches.get(identity);row.overlaps=groups.get(identity)?.filter(n=>n!==Number(row.id));row.errors=validateHoldingsData(row.data,!['link','reuse','skip'].includes(row.decision))}
 return {...batch,rows:entries}
}
function normalizedData(body:Record<string,unknown>):HoldingsData{return {...Object.fromEntries(holdingsFields.map(f=>[f,f==='accessions'||f==='barcodes'?String(body[f]??'').trim():clean(body[f])])),categoryId:positiveId(body.categoryId),location:clean(body.location),locationId:body.locationId===undefined?undefined:Number(body.locationId),shelfColumn:body.shelfColumn===undefined?undefined:Number(body.shelfColumn),shelfRow:body.shelfRow===undefined?undefined:Number(body.shelfRow),programId:positiveId(body.programId),generateAccessions:body.generateAccessions===true} as HoldingsData}
async function validateImportReferences(c:Query,data:HoldingsData,needsCopies:boolean){
 if(data.programId&&!(await rows(c,"SELECT 1 FROM catalog_programs WHERE program_id=? AND lifecycle_status='Active'",[data.programId])).length)throw fail('Choose an active program.')
 if(needsCopies){
  const category=(await rows(c,'SELECT category_id,record_kind FROM categories WHERE category_id=?',[data.categoryId]))[0]
  if(!category)throw fail('Choose an existing category.')
  if(category.record_kind&&String(category.record_kind)!=='Book')throw fail('Choose a book category.')
  if(data.location&&!(await rows(c,"SELECT 1 FROM catalog_locations WHERE name=? AND lifecycle_status='Active'",[data.location])).length)throw fail('Choose an active managed shelf location, or leave the shelf empty to import as Unassigned.')
 }
}
function storedImportDewey(stored: unknown, deweyNumber: unknown, rawIsbn: unknown): ReviewedDewey | null {
 if(stored&&typeof stored==='object'){
  const entry=stored as Record<string,unknown>,code=deweyCode(entry.code)
  if(code&&(entry.source==='manual'||entry.source==='open_library'||entry.source==='local_rule')){
   return {code,source:entry.source,sourceUrl:typeof entry.sourceUrl==='string'?entry.sourceUrl:null,isbn:typeof entry.isbn==='string'?entry.isbn:normalizeIsbn(rawIsbn)}
  }
 }
 const fromColumn=deweyCode(typeof deweyNumber==='string'?deweyNumber:'')
 return fromColumn?{code:fromColumn,source:'manual',sourceUrl:null,isbn:normalizeIsbn(rawIsbn)}:null
}
export async function reviewImport(value:unknown,body:Record<string,unknown>,actor:number){
 const rowId=id(value),decision=String(body.decision),rawData=(body.data&&typeof body.data==='object'?body.data:{}) as Record<string,unknown>,data=normalizedData(rawData),needsCopies=['new','add'].includes(decision)
 const hasDeweyField=Object.hasOwn(rawData,'dewey')
 const dewey=needsCopies?await deweyService.prepare(rawData.dewey,data.isbn):null
 if(!['new','add','link','reuse','skip'].includes(decision))throw fail('Choose how to handle this row.')
 if(decision!=='skip'){const errors=validateHoldingsData(data,needsCopies);if(errors.length)throw fail(errors.join(' '))}
 await transaction(actor,async c=>{
  const row=(await rows(c,'SELECT * FROM catalog_import_rows WHERE import_row_id=? FOR UPDATE',[rowId]))[0];if(!row||row.status==='Imported')throw fail('An imported row cannot be changed.',409)
  if(Number(row.row_version)!==Number(body.version))throw fail('This row changed. Reload before reviewing.',409)
  data.autoCorrections=retainImportCorrections(row.data_json?.autoCorrections)
  // Lookup facts come from the stored row; a row the lookup filled needs the librarian's checked tick (LOOKUP_NOT_CHECKED).
  Object.assign(data,lookupReviewFacts(row.data_json,decision,body.lookupChecked,actor,new Date()))
  // Only trust server-prepared Dewey or server-staged Excel Dewey when untouched; never trust client-forged reviewedDewey.
  if(dewey)data.reviewedDewey=dewey
  else if(needsCopies&&!hasDeweyField){const kept=storedImportDewey(row.data_json?.reviewedDewey,data.deweyNumber,data.isbn);if(kept)data.reviewedDewey=kept}
  if(decision!=='skip')await validateImportReferences(c,data,needsCopies)
  let target:number|null=null,reuse:number|null=null
  if(decision==='link'||decision==='add'){target=id(body.targetTitleId);if(!(await rows(c,"SELECT 1 FROM titles WHERE title_id=? AND record_type='Book' AND lifecycle_status='Active'",[target])).length)throw fail('Choose an active existing book.')}
  if(decision==='new'&&(await matchTitles(c,data)).length)throw fail(`Duplicate book error: "${data.title}" already exists in the library catalog and cannot be added again.`)
  if(decision==='reuse'){
   const requestedReuse=positiveId(body.reuseRowId)
   if(requestedReuse){
    if(requestedReuse>=rowId||!(await rows(c,"SELECT 1 FROM catalog_import_rows WHERE import_row_id=? AND batch_id=? AND decision IN ('new','add','link','reuse') AND status IN ('Ready','Imported')",[requestedReuse,row.batch_id])).length)throw fail('Choose an earlier reviewed row in this batch.')
    reuse=requestedReuse
   }else{
    const earlier=(await rows(c,"SELECT import_row_id FROM catalog_import_rows WHERE batch_id=? AND import_row_id<>? ORDER BY import_row_id ASC LIMIT 1",[row.batch_id,rowId]))[0]
    reuse=earlier?Number(earlier.import_row_id):null
   }
  }
  await c.execute("UPDATE catalog_import_rows SET data_json=?::jsonb,decision=?,target_title_id=?,reuse_row_id=?,status=?,reviewed_by=?,reviewed_at=NOW(),row_version=row_version+1,error_text=NULL,updated_at=NOW() WHERE import_row_id=?",[JSON.stringify(data),decision,target,reuse,decision==='skip'||(decision==='reuse'&&!reuse)?'Skipped':'Ready',actor,rowId])
 });return {reviewed:true}
}
export async function commitImport(value:unknown,actor:number){
 const batchId=id(value),selected=await rows(db,"SELECT import_row_id FROM catalog_import_rows WHERE batch_id=? AND status='Ready' AND (error_text IS NULL OR error_text='') ORDER BY import_row_id LIMIT 10",[batchId]);const errors:Array<{rowId:number;message:string;code?:string;details?:unknown}>=[];let imported=0
 for(const entry of selected){const rowId=Number(entry.import_row_id)
  try{const saved=await transaction(actor,async c=>{
   // Serializes commits for the same batch and retains a durable per-row result.
   await rows(c,'SELECT batch_id FROM catalog_import_batches WHERE batch_id=? FOR UPDATE',[batchId])
   const row=(await rows(c,'SELECT * FROM catalog_import_rows WHERE import_row_id=? AND batch_id=? FOR UPDATE',[rowId,batchId]))[0];if(!row||row.status!=='Ready'||row.error_text)return false
   const data=row.data_json as HoldingsData,needsCopies=['new','add'].includes(row.decision),issues=validateHoldingsData(data,needsCopies);if(issues.length)throw fail(issues.join(' '));await validateImportReferences(c,data,needsCopies)
   const category=needsCopies?await lockCategoryShelf(c,data.categoryId!):null
   if(needsCopies&&!category)throw fail('Choose an existing category.')
   // No shelf yet: the copies are imported as Unassigned without a capacity check.
   const placement=needsCopies?await importCopyPlacement(c,data,category,Number(data.copies)):null
   // A global transaction lock closes concurrent duplicate-title races across imports.
   await c.execute("SELECT pg_advisory_xact_lock(734031)")
   let titleId=Number(row.target_title_id),copyIds:number[]=[]
   if(row.decision==='reuse'){
    const prior=row.reuse_row_id?(await rows(c,"SELECT result_json FROM catalog_import_rows WHERE import_row_id=? AND batch_id=? AND status='Imported'",[row.reuse_row_id,batchId]))[0]:null
    titleId=prior?.result_json?.titleId?Number(prior.result_json.titleId):0
   }
   if(row.decision==='new'){
    if((await matchTitles(c,data)).length)throw fail(`Duplicate book error: "${data.title}" already exists in the library catalog and cannot be added as a duplicate.`)
    const coverImagePath=await acceptedImportCover(c,rowId,data as unknown as Record<string,unknown>)
    titleId=Number(await insertTitle(c,{title:data.title,recordType:'Book',categoryId:data.categoryId,isbn:data.isbn||null,publisher:data.publisher||null,publicationYear:data.publicationYear?Number(data.publicationYear):null,callNumber:data.callNumber||null,searchText:[data.title,data.author,data.isbn].join(' ')}));if(coverImagePath)await c.execute('UPDATE titles SET cover_image_path=? WHERE title_id=?',[coverImagePath,titleId]);await insertAuthors(c,titleId,[data.author])
    if(data.callNumber||data.volumes||data.remarks)await c.execute('UPDATE titles SET classification=COALESCE(?,classification),volumes=COALESCE(?,volumes),remarks=COALESCE(?,remarks) WHERE title_id=?',[data.callNumber||null,data.volumes||null,data.remarks||null,titleId])
    await c.execute('INSERT INTO catalog_title_details(title_id,copyright_year,edition,page_count,synopsis,type_id,updated_by) VALUES (?,?,?,?,?,(SELECT type_id FROM catalog_resource_types WHERE name=?),?)',[titleId,data.copyrightYear?Number(data.copyrightYear):null,data.edition||null,data.pages?Number(data.pages):null,data.summary||data.remarks||'','Book',actor])
   }else if(row.decision!=='reuse'&&!(await rows(c,"SELECT title_id FROM titles WHERE title_id=? AND record_type='Book' AND lifecycle_status='Active' FOR UPDATE",[titleId])).length)throw fail('The selected holding is no longer active.')
   if(needsCopies){
    const count=Number(data.copies),missing=Number(data.missingCopies||0),year=new Date().getFullYear(),start=await reserveBarcodeSequence(c,year,count),accessions:string[]=[],barcodes=identityList(data.barcodes)
    // Existing-title additions use canonical title metadata for the legacy circulation bridge.
    const canonical=(await rows(c,'SELECT t.title,t.isbn,t.category_id,t.publication_year,COALESCE((SELECT string_agg(author_name,\', \') FROM authors WHERE title_id=t.title_id),?) AS author FROM titles t WHERE title_id=?',[data.author,titleId]))[0]
    for(let index=0;index<count;index++){
     const serial=String(start+index).padStart(6,'0'),barcode=barcodes[index]??`STIORMOC${year}${serial}`,accession=accessions[index]??`STI-ACC-${year}-${serial}`
     if((await rows(c,'SELECT 1 FROM physical_copies WHERE barcode=? OR accession_number=? UNION SELECT 1 FROM research_inventory WHERE barcode=? OR accession_number=? UNION SELECT 1 FROM materials WHERE barcode=? LIMIT 1',[barcode,accession,barcode,accession,barcode])).length)throw fail('An accession or barcode already exists. Correct the row before retrying.')
     const copy={barcode,accessionNumber:accession,shelfLocation:placement!.shelfLocation,shelfColumn:placement!.shelfColumn,shelfRow:placement!.shelfRow,conditionStatus:index<missing?'Lost':'Good',legacyMaterialId:null as number|null}
     copy.legacyMaterialId=Number(await insertLegacyBookMaterial(c,{title:canonical.title,authors:[canonical.author],isbn:canonical.isbn,categoryId:canonical.category_id,publicationYear:canonical.publication_year,publisher:null,callNumber:null,copy}))
     const copyId=Number(await insertPhysicalCopy(c,titleId,copy));await c.execute('UPDATE physical_copies SET qr_code_data=NULL,availability_status=? WHERE physical_copy_id=?',[index<missing?'Unavailable':'Available',copyId])
     if(data.fundSource||data.fundDetail||data.costPhp||data.receivedOn){const parsedCost=data.costPhp&&/^\d+(?:\.\d{1,2})?$/.test(data.costPhp)?Number(data.costPhp):null,parsedDate=parseImportDate(data.receivedOn);await c.execute('UPDATE physical_copies SET fund_source=COALESCE(?,fund_source),fund_detail=COALESCE(?,fund_detail),cost_php=COALESCE(?,cost_php),acquired_at=COALESCE(?,acquired_at) WHERE physical_copy_id=?',[data.fundSource||null,data.fundDetail||null,parsedCost,parsedDate,copyId])}
     copyIds.push(copyId)
    }
   }
   await assignDeweyCopies(c,data.reviewedDewey??null,copyIds.map(id=>({id,version:0})),actor)
   if(data.programId)await c.execute('INSERT INTO catalog_title_programs(title_id,program_id) VALUES (?,?) ON CONFLICT DO NOTHING',[titleId,data.programId])
   await c.execute("UPDATE catalog_import_rows SET status='Imported',result_json=?::jsonb,row_version=row_version+1,error_text=NULL,updated_at=NOW() WHERE import_row_id=?",[JSON.stringify({titleId,copyIds}),rowId]);return true
  });if(saved)imported++}catch(e){const pgConstraint=(e as {code?:string;message?:string})?.code==='23514'&&typeof (e as {message?:string})?.message==='string'?(e as {message:string}).message:null;const message=e instanceof HttpError?e.message:pgConstraint??'The row could not be imported. Review its identifiers and try again.';errors.push({rowId,message,...(e instanceof HttpError?{code:e.code,details:e.details}:{})});await db.execute("UPDATE catalog_import_rows SET error_text=? WHERE import_row_id=? AND status='Ready'",[message,rowId])}
 }
 // Refresh collection review once per commit chunk instead of re-scanning the entire catalog on every single row.
 if(imported>0){try{await transaction(actor,c=>refreshCollectionReview(c))}catch{/* Collection review can refresh on next read without failing already-saved books. */}}
 const remaining=await rows(db,"SELECT COUNT(*) AS total FROM catalog_import_rows WHERE batch_id=? AND status='Ready' AND (error_text IS NULL OR error_text='')",[batchId]);return {imported,remaining:Number(remaining[0].total),errors}
}
