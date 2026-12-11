import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { BookCatalog } from './BookCatalog'
import { LegacyCatalogRedirect } from './LegacyCatalogRedirect'
import { clearBookCartForTests, readBookCart } from './book-cart-store'
import { fetchBookCatalog, fetchBookOverview, reserveBookTitle } from './book-catalog-api'
import { fetchCartState } from './book-cart-api'
import { addManilaCalendarDays, manilaToday } from '../reservations/reservation-window'
import { enhancedCatalog } from './enhanced-catalog-api'

vi.mock('../auth/auth-storage', () => ({ getCurrentClaims: () => ({ userId: 99, role: 'Student', schoolId: 'TEST-99' }), getCurrentIdentity: () => ({ userId: 99, role: 'Student', schoolId: 'TEST-99' }) }))
vi.mock('./book-catalog-api', () => ({ fetchBookCatalog: vi.fn(), fetchBookOverview: vi.fn(), reserveBookTitle: vi.fn() }))
vi.mock('./book-cart-api', () => ({ fetchCartState: vi.fn() }))
vi.mock('./enhanced-catalog-api', () => ({ enhancedCatalog: { options: vi.fn(), search: vi.fn(), detail: vi.fn() } }))
vi.mock('./CatalogDetailsPanel', () => ({ catalogInput: 'field', CatalogDetailsPanel: () => <p>Digital files and catalog metadata</p> }))
vi.mock('../reservations/borrowing-schedule-api', () => ({ borrowingScheduleApi: { dates: async () => ({ available: true, dates: [addManilaCalendarDays(manilaToday(), 1)] }) }, pickupDateLabel: (date: string) => date }))

const record = { id: 42, title: 'Example book', kind: 'Book', author: 'Alex Writer', coverImagePath: '/cover.jpg', available: 1, copyCount: 1, copies: [], programs: [], courses: [], files: [] }
const overview = { titleId: 42, title: 'Example book', author: 'Alex Writer', isbn: '123', publisher: 'Publisher', publicationYear: 2024, categoryName: 'Computing', shelfLocation: 'A1', callNumber: '001', currentAvailabilityStatus: 'Available', availableCopiesCount: 1, totalCopiesCount: 1, reservableMaterialId: 1, previewBarcode: 'BOOK1' }
function Location() { const location = useLocation(); return <output data-testid="location">{location.pathname}{location.search}{location.hash}</output> }
function setup(url = '/student/library') { render(<MemoryRouter initialEntries={[url]}><BookCatalog /><Location /></MemoryRouter>) }
async function accept(name: 'Add to cart' | 'Reserve book') {
  fireEvent.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name }))
}

beforeEach(() => {
  vi.mocked(fetchCartState).mockResolvedValue({ activeTitleIds: [], outstandingBalance: 0 })
  vi.mocked(fetchBookCatalog).mockResolvedValue({ items: [], viewer: { role: 'Student', activeBookCount: 0, bookLimit: 2 }, pagination: { page: 1, limit: 24, total: 1, totalPages: 1 } })
  vi.mocked(fetchBookOverview).mockResolvedValue(overview as never)
  vi.mocked(reserveBookTitle).mockResolvedValue({ reservationId: 1, queuePosition: 3, status: 'approved', statusLabel:'Preparing',instructions:'Wait for Ready for pickup.' })
  vi.mocked(enhancedCatalog.options).mockResolvedValue({ categories: [], programs: [], courses: [], types: [], locations: [] })
  vi.mocked(enhancedCatalog.search).mockResolvedValue({ items: [record, { ...record, id: 43, title: 'Research example', kind: 'Research/Thesis' }], pagination: { page: 1, limit: 24, total: 2 } } as never)
})
afterEach(() => { cleanup(); clearBookCartForTests(); vi.resetAllMocks() })

it('shows covers and filters and adds locally without submitting a request', async () => {
  setup()
  await screen.findByText('Active books + requests: 0 / 2')
  expect(screen.getByAltText('Example book book cover').getAttribute('src')).toBe('/cover.jpg')
  fireEvent.change(screen.getByRole('textbox', { name: 'Search title, author or ISBN' }), { target: { value: 'Computing' } })
  await waitFor(() => expect(vi.mocked(enhancedCatalog.search).mock.calls.at(-1)?.[0].get('q')).toBe('Computing'))
  fireEvent.click(await screen.findByRole('button', { name: 'Borrow book' }))
  const ask = await screen.findByRole('alertdialog', { name: 'Add this book to your borrow cart?' })
  expect(within(ask).getByText('Example book')).toBeTruthy()
  fireEvent.click(within(ask).getByRole('button', { name: 'Cancel' }))
  expect(readBookCart()).toHaveLength(0)
  fireEvent.click(screen.getByRole('button', { name: 'Borrow book' }))
  await accept('Add to cart')
  await screen.findByRole('button', { name: 'In cart' })
  expect(readBookCart().map(item=>item.titleId)).toEqual([42])
  expect(screen.getByRole('link', { name: 'Review book cart, 1 book' }).getAttribute('href')).toBe('/student/cart')
  expect(reserveBookTitle).not.toHaveBeenCalled()
  expect(screen.getByRole('link', { name: 'Book cart (1)' }).getAttribute('href')).toBe('/student/cart')
  const research = screen.getByRole('heading', { name: 'Research example' }).closest('article')!
  expect(within(research).queryByRole('button', { name: 'Borrow book' })).toBeNull()
})

async function loadActiveTitles(titleIds: number[]) {
  let publish!: (value: { activeTitleIds: number[]; outstandingBalance: number }) => void
  vi.mocked(fetchCartState).mockReturnValue(new Promise(resolve => { publish = resolve }))
  setup()
  await screen.findByText('Active books + requests: 0 / 2')
  await act(async () => { publish({ activeTitleIds: titleIds, outstandingBalance: 0 }) })
}

it('stops another copy of a book that is already on an active loan or request', async () => {
  await loadActiveTitles([42])
  fireEvent.click(screen.getByRole('button', { name: 'Borrow book' }))
  expect(screen.queryByRole('alertdialog')).toBeNull()
  expect(await screen.findByRole('heading', { name: 'You already have this book' })).toBeTruthy()
  expect(screen.getByText(/You already have Example book/)).toBeTruthy()
  expect(readBookCart()).toHaveLength(0)
  expect(reserveBookTitle).not.toHaveBeenCalled()
})

it('stops a reservation for a book that is already on an active loan or request', async () => {
  vi.mocked(enhancedCatalog.search).mockResolvedValue({ items: [{ ...record, available: 0 }], pagination: { page: 1, limit: 24, total: 1 } } as never)
  await loadActiveTitles([42])
  fireEvent.click(screen.getByRole('button', { name: 'Reserve book' }))
  expect(screen.queryByRole('alertdialog')).toBeNull()
  expect(await screen.findByRole('heading', { name: 'You already have this book' })).toBeTruthy()
  expect(reserveBookTitle).not.toHaveBeenCalled()
  expect(readBookCart()).toHaveLength(0)
})

it('allows preparing a cart at the active borrowing limit and explains the submission requirement', async () => {
  vi.mocked(fetchBookCatalog).mockResolvedValue({ items: [], viewer: { role: 'Student', activeBookCount: 2, bookLimit: 2 }, pagination: { page: 1, limit: 24, total: 1, totalPages: 1 } })
  setup(); await screen.findByText('Active books + requests: 2 / 2')
  fireEvent.click(await screen.findByRole('button', { name: 'Borrow book' }))
  await accept('Add to cart')
  await screen.findByRole('button',{name:'In cart'})
  expect(readBookCart()).toHaveLength(1); expect(reserveBookTitle).not.toHaveBeenCalled()
  expect(screen.getByText(/return a book or cancel an existing request before submitting/i)).toBeTruthy()
})

it('allows adding from details when existing loans or requests fill the borrowing limit',async()=>{
  vi.mocked(fetchBookCatalog).mockResolvedValue({items:[],viewer:{role:'Student',activeBookCount:2,bookLimit:2},pagination:{page:1,limit:24,total:1,totalPages:1}})
  setup('/student/library?titleId=42')
  await screen.findByText('Active books + requests: 2 / 2')
  const dialog=await screen.findByRole('dialog')
  fireEvent.click(within(dialog).getByRole('button',{name:'Borrow book'}))
  await accept('Add to cart')
  expect(readBookCart()).toHaveLength(1)
  expect(reserveBookTitle).not.toHaveBeenCalled()
})

it('reserves unavailable books without adding them to the cart', async () => {
  vi.mocked(enhancedCatalog.search).mockResolvedValue({items:[{...record,available:0}],pagination:{page:1,limit:24,total:1}} as never)
  setup();await screen.findByText('Active books + requests: 0 / 2')
  fireEvent.click(await screen.findByRole('button',{name:'Reserve book'}))
  const ask = await screen.findByRole('alertdialog', { name: 'Reserve this book?' })
  expect(within(ask).getByText(/joins the waiting list/)).toBeTruthy()
  fireEvent.click(within(ask).getByRole('button', { name: 'Reserve book' }))
  await screen.findByRole('button',{name:'Reserved'})
  const waiting = await screen.findByRole('dialog', { name: 'On the waiting list' })
  expect(within(waiting).getByText('We will notify you when a copy of Example book is ready.')).toBeTruthy()
  expect(reserveBookTitle).toHaveBeenCalledWith(42,expect.any(String))
  expect(readBookCart()).toHaveLength(0)
  expect(screen.queryByRole('button',{name:'Borrow book'})).toBeNull()
})

it('shows Reserve book in unavailable-book details and keeps errors visible',async()=>{
  vi.mocked(fetchBookOverview).mockResolvedValue({...overview,availableCopiesCount:0} as never)
  vi.mocked(reserveBookTitle).mockRejectedValueOnce(new Error('This book has an available copy. Add it to your cart instead.'))
  setup('/student/library?titleId=42')
  const dialog=await screen.findByRole('dialog')
  fireEvent.click(await within(dialog).findByRole('button',{name:'Reserve book'}))
  await accept('Reserve book')
  await within(dialog).findByText(/This book has an available copy/)
  expect(readBookCart()).toHaveLength(0)
})

it('adds from card metadata without waiting for a separate book-details request', async () => {
  vi.mocked(fetchBookOverview).mockRejectedValue(new Error('Details service unavailable'))
  setup();await screen.findByText('Active books + requests: 0 / 2')
  fireEvent.click(screen.getByRole('button',{name:'Borrow book'}))
  await accept('Add to cart')
  await screen.findByRole('button',{name:'In cart'})
  expect(readBookCart()).toEqual([expect.objectContaining({titleId:42,title:'Example book',author:'Alex Writer',coverImagePath:'/cover.jpg'})])
  expect(fetchBookOverview).not.toHaveBeenCalled();expect(reserveBookTitle).not.toHaveBeenCalled()
})

it('adds from details while preserving the selected catalog filters', async () => {
  setup('/student/library?titleId=42&request=1&q=Computing&programId=1')
  await screen.findByText('Active books + requests: 0 / 2')
  const dialog=await screen.findByRole('dialog')
  expect(within(dialog).queryByRole('button',{name:'Generate APA reference'})).toBeNull()
  expect(within(dialog).getByRole('textbox',{name:'APA 7th Edition reference'})).toHaveProperty('value',expect.stringContaining('Example book'))
  fireEvent.click(within(dialog).getByRole('button',{name:'Borrow book'}))
  await accept('Add to cart')
  expect(readBookCart()).toHaveLength(1);expect(reserveBookTitle).not.toHaveBeenCalled()
  fireEvent.click(within(dialog).getByRole('button',{name:'Close'}))
  expect(screen.getByTestId('location').textContent).toBe('/student/library?q=Computing&programId=1')
})

it('redirects the former catalog URL without losing selected title, filters or hash', async () => {
  render(<MemoryRouter initialEntries={['/faculty/catalog?titleId=42&q=Computing#catalog']}><Routes><Route path="/faculty/catalog" element={<LegacyCatalogRedirect />} /><Route path="/faculty/library" element={<Location />} /></Routes></MemoryRouter>)
  expect((await screen.findByTestId('location')).textContent).toBe('/faculty/library?titleId=42&q=Computing#catalog')
})

it('shows unpaid fines upfront and disables Reserve book proactively when fines are unpaid or limit is full', async () => {
  vi.mocked(enhancedCatalog.search).mockResolvedValue({ items: [{ ...record, available: 0 }], pagination: { page: 1, limit: 24, total: 1 } } as never)
  vi.mocked(fetchCartState).mockResolvedValue({ activeTitleIds: [], outstandingBalance: 75 })
  setup()
  expect(await screen.findByText(/Settle your unpaid library balance of ₱75.00/i)).toBeTruthy()
  expect(screen.getByRole('link', { name: /View fines/i }).getAttribute('href')).toBe('/student/fines')
  expect((screen.getByRole('button', { name: 'Reserve book' }) as HTMLButtonElement).disabled).toBe(true)
})

it('keeps digital-only book details accessible without the physical-copy API', async () => {
  const digital = { ...record, available: 0, copyCount: 0 }
  vi.mocked(enhancedCatalog.search).mockResolvedValue({ items: [digital], pagination: { page: 1, limit: 24, total: 1 } } as never)
  vi.mocked(enhancedCatalog.detail).mockResolvedValue(digital as never)
  setup()
  fireEvent.click(await screen.findByRole('button', { name: 'View details' }))
  await screen.findByRole('dialog')
  expect(screen.getByText('Digital files and catalog metadata')).toBeTruthy()
  expect(fetchBookOverview).not.toHaveBeenCalled()
  expect(screen.queryByRole('button', { name: 'Join waitlist' })).toBeNull()
})

it('shows the faculty cart and respects its server-provided unlimited selection',async()=>{
  vi.mocked(fetchBookCatalog).mockResolvedValue({items:[],viewer:{role:'Faculty',activeBookCount:4,bookLimit:null},pagination:{page:1,limit:24,total:1,totalPages:1}})
  setup('/faculty/library')
  await waitFor(()=>expect(screen.getByRole('link',{name:'Book cart (0)'}).getAttribute('href')).toBe('/faculty/cart'))
  fireEvent.click(await screen.findByRole('button',{name:'Borrow book'}));await accept('Add to cart');await screen.findByRole('button',{name:'In cart'})
  expect(readBookCart()).toHaveLength(1)
})
it('allows local selection while eligibility is still loading',async()=>{
  vi.mocked(fetchBookCatalog).mockImplementation(()=>new Promise(()=>{}))
  setup()
  const add=await screen.findByRole('button',{name:'Borrow book'})
  expect(add).toHaveProperty('disabled',false)
  fireEvent.click(add)
  await accept('Add to cart')
  expect(readBookCart().map(item=>item.titleId)).toEqual([42])
  expect(screen.getByRole('link', { name: 'Review book cart, 1 book' }).getAttribute('href')).toBe('/student/cart')
  expect(reserveBookTitle).not.toHaveBeenCalled()
})
it('allows local selection with a clear notice if eligibility cannot be loaded',async()=>{
  vi.mocked(fetchBookCatalog).mockRejectedValue(new Error('Borrowing service unavailable.'))
  setup();await screen.findByText(/Borrowing service unavailable/)
  const add=screen.getByRole('button',{name:'Borrow book'})
  expect(add).toHaveProperty('disabled',false)
  fireEvent.click(add)
  await accept('Add to cart')
  expect(readBookCart()).toHaveLength(1)
  expect(screen.getByText(/eligibility will be checked when you submit/i)).toBeTruthy()
  expect(reserveBookTitle).not.toHaveBeenCalled()
})
it.each([1,0])('opens the pickup-date form directly from the catalog calendar with %s available copies',async available=>{
  vi.mocked(enhancedCatalog.search).mockResolvedValue({items:[{...record,available}],pagination:{page:1,limit:24,total:1}} as never)
  setup('/student/library?q=Computing')
  const calendar=await screen.findByRole('button',{name:'Schedule borrowing for Example book'})
  expect(calendar.getAttribute('title')).toBe('Schedule borrowing')
  fireEvent.click(calendar)
  expect(await screen.findByLabelText('Preferred pickup date')).toBeTruthy()
  expect(screen.getByTestId('location').textContent).toContain('q=Computing')
  expect(readBookCart()).toHaveLength(0)
  expect(reserveBookTitle).not.toHaveBeenCalled()
  fireEvent.click(within(screen.getByRole('dialog')).getByRole('button',{name:'Close'}))
  expect(screen.getByTestId('location').textContent).toBe('/student/library?q=Computing')
})
it('does not offer scheduled borrowing for digital-only titles',async()=>{
  vi.mocked(enhancedCatalog.search).mockResolvedValue({items:[{...record,copyCount:0}],pagination:{page:1,limit:24,total:1}} as never)
  setup();await screen.findByRole('button',{name:'No copies available'})
  expect(screen.queryByRole('button',{name:'Schedule borrowing for Example book'})).toBeNull()
})

it('lets the borrower choose an available copy by condition without exposing accession numbers', async () => {
  const multiOverview = {
    ...overview,
    availableCopiesCount: 2,
    totalCopiesCount: 3,
    copies: [
      { copyId: 425, accessionNumber: 'STI-ACC-2026-000425', barcode: 'STIORMOC2026000425', availability: 'Borrowed', condition: 'Fair', shelf: 'SHELF 2B', deweyCode: '813.4' },
      { copyId: 426, accessionNumber: 'STI-ACC-2026-000426', barcode: 'STIORMOC2026000426', availability: 'Available', condition: 'Good', shelf: 'SHELF 2B', deweyCode: '813.4' },
      { copyId: 427, accessionNumber: 'STI-ACC-2026-000427', barcode: 'STIORMOC2026000427', availability: 'Available', condition: 'Good', shelf: 'SHELF 2B', deweyCode: '813.4' },
    ],
  }
  vi.mocked(fetchBookOverview).mockResolvedValue(multiOverview as never)
  setup('/student/library?titleId=42')
  const dialog = await screen.findByRole('dialog')
  expect(await within(dialog).findByText(/Selected copy: Good \(Copy 1 of 2\)/i)).toBeTruthy()
  expect(within(dialog).queryByText(/STI-ACC-2026-000426/)).toBeNull()
  expect(within(dialog).queryByText(/STIORMOC2026000426/)).toBeNull()

  fireEvent.click(within(dialog).getByRole('button', { name: 'Borrow book' }))
  const ask = await screen.findByRole('alertdialog', { name: 'Add this book to your borrow cart?' })
  expect(within(ask).getByText(/Choose a copy to borrow \(2 available\)/i)).toBeTruthy()
  expect(within(ask).queryByText(/STI-ACC-2026-000427/)).toBeNull()
  fireEvent.click(within(ask).getByLabelText(/Good \(Copy 2 of 2\)/i))
  fireEvent.click(within(ask).getByRole('button', { name: 'Add to cart' }))

  expect(readBookCart()).toEqual([
    expect.objectContaining({
      titleId: 42,
      selectedCopyId: 427,
      selectedCondition: 'Good (Copy 2 of 2)',
    }),
  ])
})
