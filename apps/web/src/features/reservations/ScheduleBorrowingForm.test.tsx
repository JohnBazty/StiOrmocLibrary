import { cleanup,fireEvent,render,screen,waitFor } from '@testing-library/react'
import { afterEach,expect,it,vi } from 'vitest'
import { addManilaCalendarDays, manilaToday } from './reservation-window'
import { ScheduleBorrowingForm } from './ScheduleBorrowingForm'
const api=vi.hoisted(()=>({dates:vi.fn(),create:vi.fn(),mine:vi.fn()}))
vi.mock('./borrowing-schedule-api',()=>({borrowingScheduleApi:api,pickupDateLabel:(date:string)=>date}))
afterEach(()=>{cleanup();vi.resetAllMocks()})
const today = manilaToday()
const validDay = addManilaCalendarDays(today, 2)
const validDayNext = addManilaCalendarDays(today, 3)
const outOfWindowDay = addManilaCalendarDays(today, 9)
function ariaDateLabel(iso: string) {
  return new Date(`${iso}T00:00:00+08:00`).toLocaleDateString('en-US', {
    timeZone: 'Asia/Manila',
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  })
}
it('reviews once before saving and keeps the selected date after a failed save',async()=>{
 api.mine.mockResolvedValue([])
 api.dates.mockResolvedValue({available:true,dates:[validDay,outOfWindowDay],semesterEnd:addManilaCalendarDays(today, 20)});api.create.mockRejectedValueOnce(new Error('Your two schedules are full.')).mockResolvedValue({scheduleId:1})
 render(<ScheduleBorrowingForm titleId={2} title="Sample book" role="Faculty" onClose={()=>{}}/>)
 fireEvent.click(await screen.findByRole('button',{name:/Preferred pickup date: Choose a date/}))
 expect(screen.getAllByText(/7 calendar days/).length).toBeGreaterThan(0)
 const blockedDateButton = screen.getByRole('button',{name:ariaDateLabel(outOfWindowDay)}) as HTMLButtonElement
 expect(blockedDateButton.disabled).toBe(true)
 expect(blockedDateButton.getAttribute('aria-disabled')).toBe('true')
 fireEvent.click(screen.getByRole('button',{name:ariaDateLabel(validDay)}))
 fireEvent.click(screen.getByRole('button',{name:'Review schedule'}))
 expect(api.create).not.toHaveBeenCalled()
 fireEvent.click(screen.getByRole('button',{name:'Save schedule'}))
 expect(await screen.findByRole('alert')).toHaveProperty('textContent','Your two schedules are full.')
 expect(screen.getByRole('button',{name:new RegExp(`Preferred pickup date: ${ariaDateLabel(validDay)}`)})).toBeTruthy()
 fireEvent.click(screen.getByRole('button',{name:'Review schedule'}));fireEvent.click(screen.getByRole('button',{name:'Save schedule'}))
 await waitFor(()=>expect(screen.getByText(/Schedule saved/)).toBeTruthy())
 expect(screen.getByRole('link',{name:'View requests & reservations'}).getAttribute('href')).toBe('/faculty/reservations')
 expect(api.create.mock.calls[0][0].clientRequestId).toBe(api.create.mock.calls[1][0].clientRequestId)
})
it('offers no submission when all backend dates fall outside the 7-day Manila window',async()=>{
 api.mine.mockResolvedValue([])
 api.dates.mockResolvedValue({available:true,dates:[outOfWindowDay]})
 render(<ScheduleBorrowingForm titleId={2} title="Sample book" role="Student" onClose={()=>{}}/>)
 expect(await screen.findByText(/No open pickup dates/)).toBeTruthy()
 expect(screen.queryByRole('button',{name:'Review schedule'})).toBeNull()
})
it('offers no submission when the library has no open dates',async()=>{
 api.mine.mockResolvedValue([])
 api.dates.mockResolvedValue({available:true,dates:[]})
 render(<ScheduleBorrowingForm titleId={2} title="Sample book" role="Student" onClose={()=>{}}/>)
 expect(await screen.findByText(/No open pickup dates/)).toBeTruthy()
 expect(screen.queryByRole('button',{name:'Review schedule'})).toBeNull()
})
it('proactively blocks scheduling when the borrower already has 2 pending schedules',async()=>{
 api.dates.mockResolvedValue({available:true,dates:[validDay]})
 api.mine.mockResolvedValue([
  {scheduleId:10,titleId:5,title:'Book A',pickupDate:validDay,status:'scheduled',reservationId:null,reason:null},
  {scheduleId:11,titleId:6,title:'Book B',pickupDate:validDayNext,status:'scheduled',reservationId:null,reason:null},
 ])
 render(<ScheduleBorrowingForm titleId={2} title="Sample book" role="Student" onClose={()=>{}}/>)
 expect(await screen.findByText(/Scheduled borrowing limit reached/i)).toBeTruthy()
 expect(screen.queryByRole('button',{name:'Review schedule'})).toBeNull()
 expect(screen.getByRole('link',{name:/View requests & reservations/i}).getAttribute('href')).toBe('/student/reservations')
})
it('proactively blocks scheduling a book that already has a pending schedule',async()=>{
 api.dates.mockResolvedValue({available:true,dates:[validDay]})
 api.mine.mockResolvedValue([
  {scheduleId:10,titleId:2,title:'Sample book',pickupDate:validDay,status:'scheduled',reservationId:null,reason:null},
 ])
 render(<ScheduleBorrowingForm titleId={2} title="Sample book" role="Student" onClose={()=>{}}/>)
 expect(await screen.findByText(/already have a pending schedule for this book/i)).toBeTruthy()
 expect(screen.queryByRole('button',{name:'Review schedule'})).toBeNull()
})
