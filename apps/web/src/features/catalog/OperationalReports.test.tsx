import {afterEach,describe,it,expect,vi} from 'vitest'
import {render,screen,fireEvent,cleanup,waitFor} from '@testing-library/react'
import {MemoryRouter} from 'react-router-dom'
import {OperationalReports} from './OperationalReports'
const data={title:'Take-home borrowing',label:'All recorded dates',timezone:'Asia/Manila',generatedAt:'2026-10-12T00:00:00Z',columns:['title','status'],rows:[{title:'Test book',status:'Borrowed'}],total:1,metrics:{},terms:[{id:1,academic_year:'2026–2027',term_name:'First semester'}],note:'Borrow date'}
afterEach(()=>{cleanup();vi.unstubAllGlobals()})
describe('operational reports',()=>{
  it('uses library language for record and date headings',async()=>{
    vi.stubGlobal('fetch',vi.fn().mockResolvedValue({ok:true,json:async()=>({success:true,data:{...data,columns:['id','school_id','borrowed','due','returned'],rows:[{id:1,school_id:'FIXTURE',borrowed:'2026-11-19',due:'2026-11-20',returned:null}]}})}))
    render(<MemoryRouter><OperationalReports/></MemoryRouter>)
    expect(await screen.findByRole('columnheader',{name:'Record number'})).toBeTruthy()
    expect(screen.getByRole('columnheader',{name:'Date borrowed'})).toBeTruthy()
    expect(screen.getByRole('columnheader',{name:'Due date'})).toBeTruthy()
  })
  it('separates principal, user fees and settlement totals on payment reports',async()=>{
    vi.stubGlobal('fetch',vi.fn().mockResolvedValue({ok:true,json:async()=>({success:true,data:{...data,metrics:{principal:40,transaction_fees:1.4,gross:41.4,processing_cost:1.4,net_settled:40,settlements_recorded:1,captured_needing_review:51.5}}})}))
    render(<MemoryRouter initialEntries={['/?kind=onlinePayments']}><OperationalReports/></MemoryRouter>)
    expect(await screen.findByText('User fees (PHP)')).toBeTruthy()
    expect(screen.getByText('Recorded net settlement (PHP)')).toBeTruthy()
    expect(screen.getByText('Principal (PHP)')).toBeTruthy()
    expect(screen.getByText(/Captured payments needing review \(PHP\): 51.5/)).toBeTruthy()
  })
  it('applies a date range and search to the preview request',async()=>{
    const fetch=vi.fn().mockResolvedValue({ok:true,json:async()=>({success:true,data})});vi.stubGlobal('fetch',fetch)
    render(<MemoryRouter><OperationalReports/></MemoryRouter>);expect(await screen.findByText('Test book')).toBeTruthy()
    fireEvent.change(screen.getByLabelText('Reporting period'),{target:{value:'custom'}})
    fireEvent.change(screen.getByLabelText('From date'),{target:{value:'2026-10-01'}});fireEvent.change(screen.getByLabelText('To date'),{target:{value:'2026-10-12'}})
    fireEvent.change(screen.getByLabelText('Search report'),{target:{value:'Test book'}});fireEvent.click(screen.getByRole('button',{name:'Apply filters'}))
    await waitFor(()=>expect(fetch.mock.calls.at(-1)?.[0]).toContain('from=2026-10-01'))
    expect(fetch.mock.calls.at(-1)?.[0]).toContain('q=Test+book')
  })
  it('does not present a failed request as an empty or zero report',async()=>{
    vi.stubGlobal('fetch',vi.fn().mockResolvedValue({ok:false,json:async()=>({message:'Database unavailable'})}))
    render(<MemoryRouter><OperationalReports/></MemoryRouter>);expect(await screen.findByRole('alert')).toHaveProperty('textContent','Database unavailable')
    expect(screen.queryByText('No records match these filters.')).toBeNull();expect(screen.queryByRole('button',{name:'CSV'})).toBeNull()
  })
  it('shows a genuine empty result and current-snapshot limitation',async()=>{
    vi.stubGlobal('fetch',vi.fn().mockResolvedValue({ok:true,json:async()=>({success:true,data:{...data,title:'Current supplies',rows:[],columns:[],total:0}})}))
    render(<MemoryRouter initialEntries={['/?kind=supplies']}><OperationalReports/></MemoryRouter>)
    expect(await screen.findByText('No records match these filters.')).toBeTruthy()
    expect((screen.getByLabelText('Reporting period') as HTMLSelectElement).disabled).toBe(true)
  })
  it('paginates operational report results at 10 rows per page',async()=>{
    vi.stubGlobal('fetch',vi.fn().mockResolvedValue({ok:true,json:async()=>({success:true,data:{...data,total:15}})}))
    render(<MemoryRouter><OperationalReports/></MemoryRouter>)
    expect(await screen.findByText('Page 1 of 2')).toBeTruthy()
    expect((screen.getByRole('button',{name:'Previous'}) as HTMLButtonElement).disabled).toBe(true)
    expect((screen.getByRole('button',{name:'Next'}) as HTMLButtonElement).disabled).toBe(false)
  })
})
