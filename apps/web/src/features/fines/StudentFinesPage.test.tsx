import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { StudentFinesPage } from './StudentFinesPage'
import { MemoryRouter } from 'react-router-dom'

const api=vi.hoisted(()=>({mine:vi.fn(),receipts:vi.fn(),downloadReceipt:vi.fn()}))
vi.mock('./fines-api',()=>({finesApi:api}))

const empty={range:{from:'2000-01-01',to:'2026-09-02',label:'Fine history',termId:null},summary:{assessed:0,outstanding:0,collected:0,waived:0,accountsWithBalance:0},items:[],pagination:{page:1,limit:100,total:0,totalPages:1}}

describe('StudentFinesPage',()=>{
  it('loads full history with the compatible custom range and does not show a period warning',async()=>{
    api.mine.mockResolvedValue(empty);api.receipts.mockResolvedValue([])
    render(<MemoryRouter><StudentFinesPage/></MemoryRouter>)
    await waitFor(()=>expect(api.mine).toHaveBeenCalledWith(expect.objectContaining({period:'custom',from:'2000-01-01'})))
    expect(screen.queryByText(/Select daily, weekly, monthly, semester, or custom/i)).toBeNull()
    expect(await screen.findByText('You have no book fine records.')).toBeTruthy()
expect(screen.getByText('You have no violation fine records.')).toBeTruthy()
  })
  it('shows confirmed payment status and updated summary without another Pay action',async()=>{
    api.mine.mockResolvedValue({...empty,summary:{...empty.summary,assessed:190,collected:190,outstanding:0},items:[{id:'F-1',fineId:1,lostBookReportId:null,title:'Returned book',type:'Overdue',typeLabel:'Overdue',reason:'Final charge',occurredAt:'2026-11-12T00:00:00Z',assessed:190,paid:190,adjusted:0,balance:0,status:'Paid',paymentAllowed:false,localPaymentId:'00000000-0000-4000-8000-000000000001'}]})
    render(<MemoryRouter><StudentFinesPage/></MemoryRouter>)
    expect(await screen.findByText('Paid')).toBeTruthy()
    expect(screen.getByRole('link',{name:'View payment'}).getAttribute('href')).toBe('/payments/result?payment=00000000-0000-4000-8000-000000000001')
    expect(screen.queryByRole('button',{name:'Pay'})).toBeNull()
    expect(screen.getAllByText('₱190.00').length).toBeGreaterThan(1)
  })
  it('shows a violation fine by category without the violations and warnings section',async()=>{
    const fetchSpy=vi.fn(async(url:string)=>({ok:true,json:async()=>({success:true,data:url.includes('service-charges')?[]:{items:[],total:0}})}))
    vi.stubGlobal('fetch',fetchSpy)
    api.mine.mockResolvedValue({...empty,items:[{id:'F-5',fineId:5,lostBookReportId:null,title:'Noise',type:'Infraction',typeLabel:'Violation · Noise',category:'Noise',incidentId:3,reason:'Loud talking',occurredAt:'2026-11-12T00:00:00Z',assessed:50,paid:0,adjusted:0,balance:50,status:'Unpaid',paymentAllowed:true}]})
    render(<MemoryRouter><StudentFinesPage/></MemoryRouter>)
    expect(await screen.findByText(/Violation · Noise · /)).toBeTruthy()
    expect(screen.queryByText('My violations and warnings')).toBeNull()
    expect(screen.queryByText('Warnings left')).toBeNull()
    expect(fetchSpy.mock.calls.some(call=>String(call[0]).includes('/violations'))).toBe(false)
  })
  it('labels voided or legacy adjusted fine amounts as Voided / adjusted', async () => {
    api.mine.mockResolvedValue({
      ...empty,
      summary: { ...empty.summary, assessed: 28, waived: 28, outstanding: 0 },
      items: [{
        id: 'F-9', fineId: 9, lostBookReportId: null, title: 'Clean Code', type: 'Overdue', typeLabel: 'Overdue',
        reason: '14 hourly unit(s) at PHP 2.00', occurredAt: '2026-11-12T00:00:00Z', assessed: 28, paid: 0, adjusted: 28,
        balance: 0, status: 'Voided', paymentAllowed: false,
      }],
    })
    render(<MemoryRouter><StudentFinesPage /></MemoryRouter>)
    expect(await screen.findByText('Voided / adjusted: ₱28.00')).toBeTruthy()
    expect(screen.queryByText(/Waived or reduced/i)).toBeNull()
  })
  it('opens the finalized overdue fine breakdown dialog when fineBreakdown is present', async () => {
    api.mine.mockResolvedValue({
      ...empty,
      summary: { ...empty.summary, assessed: 36, outstanding: 36 },
      items: [{
        id: 'F-12', fineId: 12, lostBookReportId: null, title: 'Database Systems', type: 'Overdue', typeLabel: 'Overdue',
        reason: 'Cumulative overdue fine', occurredAt: '2026-12-17T09:50:00+08:00', assessed: 36, paid: 0, adjusted: 0,
        balance: 36, status: 'Unpaid', paymentAllowed: false,
        fineBreakdown: {
          mode: 'finalized', isOverdue: true, dueAt: '2026-12-16T08:59:00+08:00', evaluatedAt: '2026-12-17T09:50:00+08:00',
          hourlyRate: 2, dailyRate: 10, maximumFine: 500, totalBillableHours: 13, hourlySubtotal: 26,
          billableDays: 1, dailySubtotal: 10, combinedBeforeCap: 36, capAdjustment: 0, capApplied: false, finalAmount: 36,
          hourlyByDate: [],
        },
      }],
    })
    render(<MemoryRouter><StudentFinesPage /></MemoryRouter>)
    fireEvent.click(await screen.findByRole('button', { name: 'View breakdown' }))
    expect(await screen.findByText('Final recorded fine')).toBeTruthy()
    expect(screen.getAllByText('₱36.00').length).toBeGreaterThanOrEqual(2)
  })
})

afterEach(()=>{cleanup();vi.clearAllMocks();vi.unstubAllGlobals()})
