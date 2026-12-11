import assert from 'node:assert/strict'
import { mock, test } from 'node:test'
import { PGlite } from '@electric-sql/pglite'
import { db } from '../../config/db.js'
import { toPgPlaceholders } from '../../config/sql.js'
import { publicCatalog, publicDetail } from './catalog-enhancements.service.ts'

test('public catalog shows research metadata and maintained book copy conditions in details',async()=>{
 const pg=new PGlite()
 try{
  await pg.exec(`
   CREATE TABLE titles(title_id BIGINT,title TEXT,record_type TEXT,cover_image_path TEXT,isbn TEXT,publisher TEXT,publication_year INT,call_number TEXT,max_borrowable_copies INT,category_id BIGINT,lifecycle_status TEXT);
   CREATE TABLE categories(category_id BIGINT,category_name TEXT,shelf_location TEXT);
   CREATE TABLE authors(title_id BIGINT,author_name TEXT,author_order INT);
   CREATE TABLE catalog_title_details(title_id BIGINT,copyright_year INT,edition TEXT,page_count INT,synopsis TEXT,glossary_text TEXT,row_version INT,type_id BIGINT);
   CREATE TABLE catalog_resource_types(type_id BIGINT,name TEXT);
   CREATE TABLE catalog_title_programs(title_id BIGINT,program_id BIGINT);
   CREATE TABLE catalog_programs(program_id BIGINT,name TEXT,code TEXT);
   CREATE TABLE catalog_title_courses(title_id BIGINT,course_id BIGINT);
   CREATE TABLE catalog_courses(course_id BIGINT,name TEXT,program_id BIGINT,code TEXT);
   CREATE TABLE physical_copies(physical_copy_id BIGINT,title_id BIGINT,material_id BIGINT,lifecycle_status TEXT,availability_status TEXT,condition_status TEXT,accession_number TEXT,barcode TEXT,shelf_location TEXT,shelf_column INT DEFAULT 1,shelf_row INT DEFAULT 1,row_version INT DEFAULT 1,condition_detail_id BIGINT,dewey_classification_id BIGINT);
   CREATE TABLE copy_conditions (condition_id BIGINT, name TEXT);
   CREATE TABLE dewey_classifications (classification_id BIGINT, code TEXT, description TEXT);
   CREATE TABLE borrow_transactions (physical_copy_id BIGINT, material_id BIGINT, transaction_status TEXT);
   CREATE TABLE in_library_uses (physical_copy_id BIGINT, ended_at TIMESTAMPTZ);
   CREATE TABLE reservations (assigned_physical_copy_id BIGINT, reservation_status TEXT);
   CREATE TABLE materials(material_id BIGINT,availability_status TEXT);
   CREATE TABLE research_academic_groups(research_group_id BIGINT,department TEXT,program TEXT,year_level INT);
   CREATE TABLE research_records(research_record_id BIGINT,title_id BIGINT,research_group_id BIGINT,research_code TEXT,adviser_name TEXT,department_or_program TEXT,abstract_text TEXT,keywords_text TEXT,viewing_status TEXT);
   CREATE TABLE research_inventory(research_inventory_id BIGINT,title_id BIGINT,accession_number TEXT,barcode TEXT,shelf_location TEXT,shelf_column INT DEFAULT 1,shelf_row INT DEFAULT 1,row_version INT DEFAULT 1,condition_state TEXT,availability_status TEXT,lifecycle_status TEXT);
   CREATE TABLE catalog_digital_files(file_id BIGINT,title_id BIGINT,original_name TEXT,byte_size INT,created_at TIMESTAMPTZ,lifecycle_status TEXT);
   INSERT INTO categories VALUES(10,'Research','Reference Section');
   INSERT INTO titles(title_id,title,record_type,publication_year,category_id,lifecycle_status) VALUES
    (1,'Coastal Study','Research/Thesis',2026,10,'Active'),(2,'Sample Book','Book',2025,NULL,'Active'),(3,'Archived Study','Research/Thesis',2024,10,'Active');
   INSERT INTO authors VALUES(1,'Sample Author',1),(2,'Book Author',1);
   INSERT INTO research_records VALUES
    (1,1,NULL,'R-OLD','Old Adviser','OLD','Old abstract',NULL,'Archived'),
    (2,1,NULL,'R-2026','Dr. Elena Cruz','BSTM','Current abstract','tourism, coastal','Available for Viewing'),
    (3,3,NULL,'R-2024','Dr. Old','BSIT','Archived abstract',NULL,'Archived');
   INSERT INTO research_inventory(research_inventory_id,title_id,accession_number,barcode,shelf_location,condition_state,availability_status,lifecycle_status)
    VALUES(100,1,'TH-001','BC-TH-001','Reference Section','Good','available','Active');
   INSERT INTO copy_conditions VALUES (1, 'Light wear');
   INSERT INTO physical_copies (physical_copy_id,title_id,material_id,lifecycle_status,availability_status,condition_status,accession_number,barcode,shelf_location,condition_detail_id)
    VALUES (101,2,11,'Active','Available','Fair','Book-001','BC-Book-001','Book Shelf',1);
  `)
  mock.method(db,'execute',(async(sql:string,values:unknown[]=[])=>{
   const result=await pg.query(toPgPlaceholders(sql),values)
   return [result.rows,result]
  }) as typeof db.execute)
  const catalog=await publicCatalog({kind:'Research/Thesis'})
  assert.equal(catalog.items.length,1)
  assert.equal(catalog.items[0].department,'BSTM')
  assert.equal(catalog.items[0].adviser,'Dr. Elena Cruz')
  assert.equal(catalog.items[0].researchCode,'R-2026')
  assert.equal(catalog.items[0].keywords,'tourism, coastal')
  assert.equal(catalog.items[0].shelfLocation,'Reference Section')
  assert.equal(catalog.items[0].accessStatus,'Available')
  assert.equal(catalog.items[0].publicationYear,2026)
  assert.deepEqual(catalog.items[0].programs,[])
  const detail=await publicDetail(1) as Record<string,unknown>
  assert.equal(detail.department,'BSTM')
  assert.equal(detail.adviser,'Dr. Elena Cruz')
  assert.equal(detail.researchCode,'R-2026')
  assert.equal(detail.keywords,'tourism, coastal')
  assert.equal(detail.shelfLocation,'Reference Section')
  assert.equal(detail.accessStatus,'Available')
  assert.equal(detail.title,'Coastal Study')
  assert.equal((detail.copies as unknown[]).length,1)
  for (const term of ['Elena Cruz', 'BSTM', 'R-2026', 'tourism', '2026']) {
   const found = await publicCatalog({ kind: 'Research/Thesis', q: term })
   assert.equal(found.items.length, 1, `expected search term "${term}" to match research paper`)
  }
  const books=await publicCatalog({kind:'Book'})
  assert.equal(books.items[0].kind,'Book')
  assert.equal(books.items[0].department,null)
  assert.equal(books.items[0].adviser,null)
  const bookDetail=await publicDetail(2)
  assert.equal(Number(bookDetail.copies[0].id),101)
  assert.equal(bookDetail.copies[0].condition,'Fair')
  assert.equal(bookDetail.copies[0].conditionLabel,'Light wear')
  assert.equal(bookDetail.copies[0].canBorrow,true)
 }finally{mock.restoreAll();await pg.close()}
})
