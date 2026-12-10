import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { StudentPrintingPage } from './StudentPrintingPage'
import { MemoryRouter } from 'react-router-dom'

const api=vi.hoisted(()=>({serviceStatus:vi.fn(),pricing:vi.fn(),mine:vi.fn(),receipts:vi.fn(),quote:vi.fn(),submit:vi.fn(),cancel:vi.fn(),downloadReceipt:vi.fn()}))
vi.mock('./printing-api',()=>({printingApi:api}))
vi.mock('../../components/PdfFilePreview',()=>({default:()=> <div>PDF preview</div>}))

const rates=(rows:any[])=>[...rows,...rows.filter(row=>row.print_type==='Monochrome'&&!rows.some(other=>other.paper_size===row.paper_size&&other.print_type==='Colored')).map(row=>({...row,pricing_rule_id:row.pricing_rule_id+100,print_type:'Colored',price_per_page:5}))]
const receipt={print_receipt_id:8,request_id:4,receipt_number:'PR-20260923-000021',verification_code:'A1B2C3D4E5F60708',receipt_status:'Issued',document_label:'Payment Record',student_name:'Student User',school_id:'0200000001',file_name:'capstone.pdf',page_count:6,number_of_copies:2,total_sheets:12,print_type:'Monochrome',paper_size:'A4',amount_received:36,payment_method:'Cash',received_by:'Library Admin',received_at:'2026-09-23T10:30:00+08:00'}

beforeEach(()=>{vi.resetAllMocks();api.serviceStatus.mockResolvedValue({accepting_requests:1,unavailable_reason:null,docx_auto_count_available:true});api.pricing.mockResolvedValue(rates([{pricing_rule_id:1,print_type:'Monochrome',paper_size:'A4',price_per_page:3}]));api.mine.mockResolvedValue([{request_id:4,file_name:'capstone.pdf',number_of_copies:2,print_type:'Monochrome',paper_size:'A4',page_count:6,total_sheets:12,calculated_cost:36,payment_status:'Paid',job_status:'Ready for Pickup',created_at:'2026-09-23T09:00:00+08:00',print_receipt_id:8,receipt_number:receipt.receipt_number,verification_code:receipt.verification_code,receipt_status:'Issued'}]);api.receipts.mockResolvedValue([receipt]);api.downloadReceipt.mockResolvedValue(undefined)})
afterEach(cleanup)

it('keeps the existing request mounted while returning from another tab and after refresh failure',async()=>{
  renderPage()
  const link=await screen.findByRole('link',{name:'View payment record'})
  let reject!: (cause:Error)=>void
  api.mine.mockImplementationOnce(()=>new Promise((_,fail)=>{reject=fail}))
  fireEvent.focus(window)
  await waitFor(()=>expect(api.mine).toHaveBeenCalledTimes(2))
  expect(screen.getByRole('link',{name:'View payment record'})).toBe(link)
  expect(screen.queryByText('Loading requests…')).toBeNull()
  reject(new Error('Updates are temporarily unavailable.'))
  await screen.findByText('Updates are temporarily unavailable.')
  expect(screen.getByRole('link',{name:'View payment record'})).toBe(link)
})

function renderPage(){return render(<MemoryRouter><StudentPrintingPage/></MemoryRouter>)}

it('uses configured future paper sizes and keeps the draft when a selected size is disabled',async()=>{
  api.pricing.mockResolvedValue(rates([{pricing_rule_id:1,print_type:'Monochrome',paper_size:'A4',price_per_page:3},{pricing_rule_id:2,print_type:'Monochrome',paper_size:'A3',price_per_page:5}]))
  api.quote.mockResolvedValue({page_count:1,total_sheets:1,calculated_cost:5,document_sha256:'abc',printable_file_name:'custom.pdf'})
  renderPage()
  await screen.findByRole('option',{name:'A3 · 297 × 420 mm · ₱5.00/page'})
  fireEvent.change(screen.getByLabelText('Paper size'),{target:{value:'A3'}})
  const file=new File(['%PDF-1.4'],'custom.pdf',{type:'application/pdf'})
  fireEvent.change(screen.getByLabelText('Print document'),{target:{files:[file]}})
  await waitFor(()=>expect(api.quote).toHaveBeenCalled())
  expect((api.quote.mock.calls.at(-1)![0] as FormData).get('paper_size')).toBe('A3')
  api.pricing.mockResolvedValue(rates([{pricing_rule_id:1,print_type:'Monochrome',paper_size:'A4',price_per_page:3}]))
  fireEvent.focus(window)
  await screen.findByRole('option',{name:'A3 · Unavailable'})
  expect((screen.getByLabelText('Paper size') as HTMLSelectElement).value).toBe('A3')
  expect((screen.getByLabelText('Print document') as HTMLInputElement).files?.[0]).toBe(file)
  expect((screen.getByRole('button',{name:'Submit print request'}) as HTMLButtonElement).disabled).toBe(true)
})

it('links to combined Payment records without loading duplicate receipt lists',async()=>{
  renderPage()
  expect(await screen.findByRole('link',{name:'Payment records'})).toBeTruthy()
  expect(api.receipts).not.toHaveBeenCalled()
})

it('links a paid job to its payment record reference',async()=>{
  renderPage()
  const link=await screen.findByRole('link',{name:'View payment record'})
  expect(link.getAttribute('href')).toBe('/student/transactions?search=PR-20260923-000021')
})

it('reads pages automatically and requotes when copies change', async () => {
  api.quote.mockImplementation(async(form:FormData)=>({page_count:12,total_sheets:12*Number(form.get('number_of_copies')),calculated_cost:36*Number(form.get('number_of_copies')),document_sha256:'abc',printable_file_name:'course.pdf'}))
  renderPage()
  await screen.findByRole('link',{name:'View payment record'})
  const copies = screen.getByLabelText('Copies') as HTMLInputElement
  fireEvent.change(screen.getByLabelText('Print document'), { target: { files: [new File(['%PDF-test'],'course.pdf',{type:'application/pdf'})] } })
  await waitFor(()=>expect(screen.getByLabelText('Pages in document').textContent).toBe('12'))
  fireEvent.change(copies, { target: { value: '' } })
  expect(copies.value).toBe('')
  expect(screen.getByLabelText('Pages in document').textContent).toBe('12')
  expect((screen.getByRole('button',{name:'Submit print request'}) as HTMLButtonElement).disabled).toBe(true)
  fireEvent.change(copies, { target: { value: '2' } })
  expect(copies.value).toBe('2')
  await waitFor(()=>expect(screen.getByText('₱72.00')).toBeTruthy())
})

const quoteResult={page_count:3,total_sheets:3,calculated_cost:9,document_sha256:'abc',printable_file_name:'course.pdf'}
function uploadDocument(extension='pdf'){
  fireEvent.change(screen.getByLabelText('Print document'),{target:{files:[new File(['test document'],`course.${extension}`,{type:extension==='pdf'?'application/pdf':'application/vnd.openxmlformats-officedocument.wordprocessingml.document'})]}})
}

it('removes the selected document and ignores an analysis result arriving afterward', async () => {
  let finish!: (result: typeof quoteResult) => void
  api.quote.mockImplementationOnce(() => new Promise(resolve => { finish = resolve }))
  renderPage(); uploadDocument()
  await waitFor(() => expect(api.quote).toHaveBeenCalledOnce())
  expect(screen.getByText('course.pdf')).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: 'Remove selected file' }))
  finish(quoteResult)
  await waitFor(() => expect(screen.getByLabelText('Pages in document').textContent).toBe('—'))
  expect(screen.queryByText('course.pdf')).toBeNull()
  expect(screen.getByRole('button', { name: 'Submit print request' }).hasAttribute('disabled')).toBe(true)
  expect((screen.getByLabelText('Print document') as HTMLInputElement).value).toBe('')
  expect(api.submit).not.toHaveBeenCalled()
})

it.each(['pdf','docx'])('counts a %s even when printing is paused',async(extension)=>{
  api.serviceStatus.mockResolvedValue({accepting_requests:0,unavailable_reason:'Paused by the library.',docx_auto_count_available:true})
  api.quote.mockResolvedValue(quoteResult)
  renderPage();uploadDocument(extension)
  expect(screen.getByRole('img', { name: `${extension.toUpperCase()} file` })).toBeTruthy()
  expect(screen.queryByText('PDF preview')).toBeNull()
  expect(screen.queryByText(/Word preview:/)).toBeNull()
  await waitFor(()=>expect(screen.getByLabelText('Pages in document').textContent).toBe('3'))
  expect((screen.getByRole('button',{name:'Submit print request'}) as HTMLButtonElement).disabled).toBe(true)
})

it('keeps counting and availability working if payment history fails to load',async()=>{
  api.receipts.mockRejectedValue(new Error('Payment history is temporarily unavailable.'))
  api.quote.mockResolvedValue(quoteResult)
  renderPage();uploadDocument()
  await screen.findByText('Accepting requests'); expect(api.receipts).not.toHaveBeenCalled()
  await waitFor(()=>expect(screen.getByLabelText('Pages in document').textContent).toBe('3'))
  expect(screen.getByText('Accepting requests')).toBeTruthy()
  expect((screen.getByRole('button',{name:'Submit print request'}) as HTMLButtonElement).disabled).toBe(false)
})

it('counts the file while Copies is empty without offering an invalid price or submission',async()=>{
  api.quote.mockResolvedValue(quoteResult)
  renderPage()
  fireEvent.change(screen.getByLabelText('Copies'),{target:{value:''}});uploadDocument()
  await waitFor(()=>expect(screen.getByLabelText('Pages in document').textContent).toBe('3'))
  expect(screen.queryByText('₱9.00')).toBeNull()
  expect((screen.getByRole('button',{name:'Submit print request'}) as HTMLButtonElement).disabled).toBe(true)
})

it.each(['Retry quote','Refresh'])('recovers a failed count with %s without reselecting the file',async(button)=>{
  api.quote.mockRejectedValueOnce(new Error('The database is temporarily unavailable.')).mockResolvedValue(quoteResult)
  renderPage();uploadDocument()
  await screen.findByText('The database is temporarily unavailable.')
  fireEvent.click(screen.getByRole('button',{name:button}))
  await waitFor(()=>expect(screen.getByLabelText('Pages in document').textContent).toBe('3'))
  expect(screen.queryByText('The database is temporarily unavailable.')).toBeNull()
})

it('shows the loaded brand and both page prices before choosing a document',async()=>{
 api.pricing.mockResolvedValue(rates([{pricing_rule_id:1,print_type:'Monochrome',paper_size:'A4',price_per_page:2,price_brand_stock_id:7,paper_brand:'School Paper'},{pricing_rule_id:2,print_type:'Colored',paper_size:'A4',price_per_page:5,price_brand_stock_id:7,paper_brand:'School Paper'}]))
 renderPage()
 expect(await screen.findByText('Loaded paper: School Paper')).toBeTruthy()
 expect(screen.getByRole('option',{name:/₱2.00\/page/})).toBeTruthy()
 expect(screen.getByText('₱5.00/page')).toBeTruthy()
 expect(api.quote).not.toHaveBeenCalled()
})

it('offers Request refund on a paid pending print request',async()=>{
 api.mine.mockResolvedValue([{request_id:9,file_name:'collection-full.pdf',number_of_copies:10,print_type:'Colored',paper_size:'A4',page_count:11,total_sheets:110,calculated_cost:550,payment_status:'Paid',job_status:'Pending',created_at:'2026-09-23T09:00:00+08:00'}])
 renderPage()
 const button=await screen.findByRole('button',{name:'Request refund'})
 fireEvent.click(button)
 expect(await screen.findByRole('dialog',{name:'Request a printing refund'})).toBeTruthy()
})

it('paginates My print requests at 3 per page with Next and Previous controls',async()=>{
 api.mine.mockResolvedValue(
  Array.from({length:5},(_,i)=>({
   request_id:100+i,
   file_name:`doc-${i+1}.pdf`,
   number_of_copies:1,
   print_type:'Monochrome',
   paper_size:'A4',
   page_count:2,
   total_sheets:2,
   calculated_cost:4,
   payment_status:'Paid',
   job_status:'Completed',
   created_at:'2026-09-23T09:00:00+08:00',
  })),
 )
 renderPage()
 expect((await screen.findAllByText('doc-1.pdf')).length).toBeGreaterThan(0)
 expect(screen.getAllByText('doc-3.pdf').length).toBeGreaterThan(0)
 expect(screen.queryByText('doc-4.pdf')).toBeNull()
 expect(screen.getByText('Showing 1–3 of 5')).toBeTruthy()
 expect(screen.getByText('Page 1 of 2')).toBeTruthy()
 fireEvent.click(screen.getByRole('button',{name:'Next'}))
 expect(screen.getAllByText('doc-4.pdf').length).toBeGreaterThan(0)
 expect(screen.getAllByText('doc-5.pdf').length).toBeGreaterThan(0)
 expect(screen.queryByText('doc-1.pdf')).toBeNull()
 expect(screen.getByText('Page 2 of 2')).toBeTruthy()
 fireEvent.click(screen.getByRole('button',{name:'Previous'}))
 expect(screen.getAllByText('doc-1.pdf').length).toBeGreaterThan(0)
})
