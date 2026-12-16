import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { PrintRequestForm } from './PrintRequestForm'
import { PrintAnalysisSummary } from './PrintAnalysisSummary'
import { PrintingServiceSetup } from './PrintingServiceSetup'
import { PrintPriceReview } from './PrintPriceReview'
import type { PrintRequest } from './printing-api'

const api=vi.hoisted(()=>({quote:vi.fn(),submit:vi.fn(),setup:vi.fn(),saveSetup:vi.fn(),reviewPrice:vi.fn()}))
vi.mock('./printing-api',()=>({printingApi:api}))
const pricing=[{pricing_rule_id:1,paper_size:'A4',print_type:'Monochrome' as const,price_per_page:2},{pricing_rule_id:2,paper_size:'A4',print_type:'Colored' as const,price_per_page:5}]
const bill={monoPages:1,colorPages:1,images:[],coloredPages:[2],pageCount:2,baseCentavos:700,imageCentavos:0,totalCentavos:700,monoRate:200,colorRate:500,imageFeeMono:0,imageFeeColor:0,settingsVersion:1,mode:'Automatic' as const,copies:1}
const quote={analysis_id:'8b45509a-4364-44bf-9b62-eb03caa05f05',settings_version:1,document_sha256:'hash',printable_file_name:'report.pdf',page_count:2,total_sheets:2,calculated_cost:7,pricing:bill,pages:[],needs_review:false}
const service={accepting_requests:1,unavailable_reason:null,max_document_mb:10}
beforeEach(()=>{vi.resetAllMocks();api.quote.mockResolvedValue(quote);api.submit.mockResolvedValue({});HTMLDialogElement.prototype.showModal=function(){this.setAttribute('open','')};HTMLDialogElement.prototype.close=function(){this.removeAttribute('open')}})
afterEach(cleanup)

it('reuses the private analysis when copies change and submits only the reviewed artifact reference',async()=>{
 const saved=vi.fn(async()=>{})
 render(<PrintRequestForm service={service} pricing={pricing} onSubmitted={saved}/>)
 fireEvent.change(screen.getByLabelText('Print document'),{target:{files:[new File(['%PDF-file'],'report.pdf',{type:'application/pdf'})]}})
 await waitFor(()=>expect(api.quote).toHaveBeenCalledTimes(1))
 fireEvent.change(screen.getByLabelText('Copies'),{target:{value:'2'}})
 await waitFor(()=>expect(api.quote).toHaveBeenCalledTimes(2))
 expect(api.quote.mock.calls[1][0].get('analysis_id')).toBe(quote.analysis_id)
 expect(api.quote.mock.calls[1][0].get('document')).toBeNull()
 await waitFor(()=>expect(screen.getByRole('button',{name:'Submit print request'}).hasAttribute('disabled')).toBe(false))
 fireEvent.click(screen.getByRole('button',{name:'Submit print request'}))
 await waitFor(()=>expect(api.submit).toHaveBeenCalledTimes(1))
 const body=api.submit.mock.calls[0][0] as FormData
 expect(body.get('document')).toBeNull();expect(body.get('analysis_id')).toBe(quote.analysis_id)
 expect(body.get('quoted_mono_rate')).toBe('200');expect(body.get('settings_version')).toBe('1')
 expect(body.get('request_key')).toMatch(/^[a-f0-9-]{36}$/)
 expect(saved).toHaveBeenCalledOnce()
})
it('takes photocopy originals without an upload and submits directly without a page-review gate',async()=>{
 api.quote.mockResolvedValue({...quote,analysis_id:null,needs_review:false,preview_url:null,printable_file_name:'Photocopy originals'})
 render(<PrintRequestForm service={service} pricing={pricing} onSubmitted={async()=>{}}/>)
 fireEvent.click(screen.getByRole('button',{name:'Photocopy'}))
 expect(screen.queryByLabelText('Print document')).toBeNull()
 fireEvent.change(screen.getByLabelText('Original pages'),{target:{value:'4'}})
 await waitFor(()=>expect(api.quote).toHaveBeenCalled())
 expect(api.quote.mock.calls.at(-1)![0].get('page_count')).toBe('4')
 expect(screen.queryByText(/Staff will verify the pages/)).toBeNull()
 expect(screen.getByRole('button',{name:'Submit print request'})).toBeTruthy()
})
it('image-page settings require whole numbers of at least 1, require review before saving, and leave accepted bills unchanged',async()=>{
 const settings={version:1,imageFeeMono:0,imageFeeColor:0,scheduleEnabled:true,weekly:[{day:1,opens:'07:00',closes:'17:00'}],exceptions:[],availability:service}
 api.setup.mockResolvedValue(settings);api.saveSetup.mockResolvedValue({...settings,version:2,imageFeeMono:2,imageFeeColor:3,scheduleEnabled:false,weekly:[],exceptions:[]})
 render(<PrintingServiceSetup/>)
 await screen.findByRole('heading',{name:'Photocopy and online printing'})
 expect(screen.queryByRole('checkbox',{name:'Use one schedule for photocopy and online printing'})).toBeNull()
 expect(screen.queryByText('Weekly opening times')).toBeNull()
 expect(screen.queryByText('Date exceptions')).toBeNull()
 const reviewButton=screen.getByRole('button',{name:'Review changes'}) as HTMLButtonElement
 expect(reviewButton.disabled).toBe(true)
 expect(screen.getByText(/Monochrome image page must be a whole number of at least 1/i)).toBeTruthy()
 fireEvent.change(screen.getByLabelText('Monochrome image page (₱)'),{target:{value:'1.50'}})
 expect(reviewButton.disabled).toBe(true)
 fireEvent.change(screen.getByLabelText('Monochrome image page (₱)'),{target:{value:'2'}})
 fireEvent.change(screen.getByLabelText('Colored image page (₱)'),{target:{value:'3'}})
 expect(reviewButton.disabled).toBe(false)
 fireEvent.click(reviewButton)
 expect(api.saveSetup).not.toHaveBeenCalled()
 expect(screen.getByText(/Existing bills stay unchanged/)).toBeTruthy()
 fireEvent.click(screen.getByRole('button',{name:'Confirm and save'}))
 await screen.findByText(/Photocopy and online printing image-page additions saved/)
 expect(api.saveSetup.mock.calls[0][0].version).toBe(1)
 expect(api.saveSetup.mock.calls[0][0].imageFeeMono).toBe(2)
 expect(api.saveSetup.mock.calls[0][0].imageFeeColor).toBe(3)
 expect(api.saveSetup.mock.calls[0][0].scheduleEnabled).toBe(false)
})
it('staff must verify original pages and a review note before sending the final price',async()=>{
 const row={request_id:4,row_version:2,page_count:3,service_kind:'Photocopy',full_name:'QA Borrower'} as PrintRequest
 api.reviewPrice.mockResolvedValue({})
 render(<PrintPriceReview row={row} onClose={()=>{}} onSaved={async()=>{}}/>)
 const button=screen.getByRole('button',{name:'Send final price for confirmation'})
 expect(button.hasAttribute('disabled')).toBe(true)
 fireEvent.change(screen.getByLabelText('Pages containing color'),{target:{value:'2-3'}})
 fireEvent.change(screen.getByLabelText('Review note'),{target:{value:'Checked the originals at the desk'}})
 fireEvent.click(screen.getByRole('checkbox'))
 fireEvent.click(button)
 await waitFor(()=>expect(api.reviewPrice).toHaveBeenCalledOnce())
 expect(api.reviewPrice.mock.calls[0][1].color_pages).toEqual([2,3])
})

it('shows automatic peso totals in PrintAnalysisSummary without multiplication formulas',()=>{
 render(<PrintAnalysisSummary bill={{...bill,monoPages:0,colorPages:2,baseCentavos:1000,imageCentavos:0,totalCentavos:1000,monoRate:200,colorRate:500,copies:1}} review/>)
 expect(screen.queryByText(/×/)).toBeNull()
 expect(screen.getAllByText('₱0.00').length).toBeGreaterThanOrEqual(2)
 expect(screen.getAllByText('₱10.00').length).toBeGreaterThanOrEqual(2)
})
