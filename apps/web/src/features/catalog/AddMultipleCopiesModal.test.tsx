import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AddMultipleCopiesModal } from './AddMultipleCopiesModal'

const api = vi.hoisted(() => ({ createBulkBook: vi.fn(), lookupIsbn: vi.fn(), searchTitles: vi.fn(), fetchCover: vi.fn() }))
const classification = vi.hoisted(() => ({ lookup: vi.fn() }))
vi.mock('./dewey-api', () => ({ deweyApi: classification }))
vi.mock('./catalog-api', () => ({ catalogApi: api, ApiError: class extends Error {} }))
vi.mock('./BookLabelSheet', () => ({ BookLabelSheet: () => <div data-testid="inline-label-preview">Generated labels</div> }))

const shelfApi = vi.hoisted(() => ({ listShelves: vi.fn() }))
vi.mock('../categories/category-api', () => ({ categoryApi: shelfApi, CategoryApiError: class extends Error {} }))
beforeEach(() => { shelfApi.listShelves.mockResolvedValue(['Cabinet 4-B', 'Aisle 3'].map((label,index) => ({id:index+1,label,columnCount:1,rowCount:1,defaultCapacity:50,capacityConfigured:true,status:'Active',version:1,used:0,capacity:50,remaining:50,compartments:[{column:1,row:1,capacity:50,used:0,remaining:50,status:'Available'}]}))); })
beforeEach(() => {
  classification.lookup.mockReset()
  classification.lookup.mockResolvedValue({ isbn: '9780132350884', status: 'not_found', candidates: [] })
  api.searchTitles.mockReset()
  api.searchTitles.mockResolvedValue({ source: null, candidates: [], localMatches: [] })
  api.fetchCover.mockReset()
  api.fetchCover.mockResolvedValue(null)
})

const categories = [
  { categoryId: 1, categoryName: 'Programming', shelfLocation: 'Cabinet 4-B' },
  { categoryId: 2, categoryName: 'Database', shelfLocation: 'Aisle 3' },
]

describe('AddMultipleCopiesModal', () => {
  it('requires review before saving and invalidates it when the draft changes', async () => {
    api.lookupIsbn.mockResolvedValue({isbn:'9780132350884',title:'Clean Code',author:'Sample author',source:'local_catalog'})
    api.createBulkBook.mockResolvedValue({titleId:8,createdTitle:true,numberOfCopies:3,copies:[]})
    render(<MemoryRouter><AddMultipleCopiesModal categories={categories} onCreated={vi.fn()} onClose={vi.fn()} /></MemoryRouter>)
    expect(screen.getByText('More book details').closest('details')?.open).toBe(false)
    fireEvent.change(screen.getByLabelText(/^Title\b/i),{target:{value:'Reviewed title'}})
    fireEvent.change(screen.getByLabelText(/^Author\b/i),{target:{value:'Sample author'}})
    fireEvent.change(screen.getByLabelText(/ISBN/i),{target:{value:'9780132350884'}})
    fireEvent.change(screen.getByLabelText(/^Category\b/i),{target:{value:'1'}})
    fireEvent.blur(screen.getByLabelText(/ISBN/i))
    await waitFor(()=>expect(classification.lookup).toHaveBeenCalled())
    await waitFor(()=>expect((screen.getByRole('button',{name:'Review book and copies'}) as HTMLButtonElement).disabled).toBe(false))
    fireEvent.click(screen.getByRole('button',{name:'Review book and copies'}))
    expect(api.createBulkBook).not.toHaveBeenCalled()
    expect(await screen.findByRole('button',{name:'Add book and 2 copies'})).toBeTruthy()
    fireEvent.change(screen.getByLabelText(/Number of copies/i),{target:{value:'3'}})
    expect(screen.queryByRole('button',{name:'Add book and 2 copies'})).toBeNull()
    fireEvent.click(screen.getByRole('button',{name:'Review book and copies'}))
    fireEvent.click(await screen.findByRole('button',{name:'Add book and 3 copies'}))
    await waitFor(()=>expect(api.createBulkBook).toHaveBeenCalledWith(expect.objectContaining({title:'Reviewed title',number_of_copies:'3'})))
  })

  it('requires a fresh review when a pending Dewey lookup changes the entry', async () => {
    let resolveLookup!: (result: unknown) => void
    classification.lookup.mockImplementation(() => new Promise(resolve => { resolveLookup = resolve }))
    api.lookupIsbn.mockResolvedValue({isbn:'9780132350884',title:'Fixture title',author:'Fixture author',source:'local_catalog'})
    render(<MemoryRouter><AddMultipleCopiesModal categories={categories} onCreated={vi.fn()} onClose={vi.fn()} /></MemoryRouter>)
    fireEvent.change(screen.getByLabelText(/^Title\b/i),{target:{value:'Fixture title'}})
    fireEvent.change(screen.getByLabelText(/^Author\b/i),{target:{value:'Fixture author'}})
    fireEvent.change(screen.getByLabelText(/ISBN/i),{target:{value:'9780132350884'}})
    fireEvent.blur(screen.getByLabelText(/ISBN/i))
    fireEvent.change(screen.getByLabelText(/^Category\b/i),{target:{value:'1'}})
    await waitFor(()=>expect(classification.lookup).toHaveBeenCalled())
    fireEvent.click(screen.getByRole('button',{name:'Review book and copies'}))
    expect(await screen.findByRole('button',{name:'Add book and 2 copies'})).toBeTruthy()
    resolveLookup({isbn:'9780132350884',status:'matched',candidates:[{code:'005.1'}]})
    await waitFor(()=>expect(screen.queryByRole('button',{name:'Add book and 2 copies'})).toBeNull())
    expect(api.createBulkBook).not.toHaveBeenCalled()
    expect((screen.getByRole('button',{name:'Review book and copies'}) as HTMLButtonElement).disabled).toBe(true)
    fireEvent.click(screen.getByRole('checkbox',{name:'I reviewed this Dewey number'}))
    fireEvent.click(screen.getByRole('button',{name:'Review book and copies'}))
    expect(await screen.findByRole('button',{name:'Add book and 2 copies'})).toBeTruthy()
  })

  it('opens optional details when a hidden optional field fails validation', async () => {
    api.lookupIsbn.mockResolvedValue({isbn:'9780132350884',title:'Fixture title',author:'Fixture author',source:'local_catalog'})
    render(<MemoryRouter><AddMultipleCopiesModal categories={categories} onCreated={vi.fn()} onClose={vi.fn()} /></MemoryRouter>)
    fireEvent.change(screen.getByLabelText(/^Title\b/i),{target:{value:'Fixture title'}})
    fireEvent.change(screen.getByLabelText(/^Author\b/i),{target:{value:'Fixture author'}})
    fireEvent.change(screen.getByLabelText(/ISBN/i),{target:{value:'9780132350884'}})
    fireEvent.change(screen.getByLabelText(/^Category\b/i),{target:{value:'1'}})
    fireEvent.change(screen.getByLabelText(/^Cost price/i),{target:{value:'-1'}})
    await waitFor(()=>expect((screen.getByRole('button',{name:'Review book and copies'}) as HTMLButtonElement).disabled).toBe(false))
    fireEvent.click(screen.getByRole('button',{name:'Review book and copies'}))
    expect(screen.getByText('More book details').closest('details')?.open).toBe(true)
    expect(screen.queryByRole('button',{name:'Add book and 2 copies'})).toBeNull()
    expect(api.createBulkBook).not.toHaveBeenCalled()
  })
  it('blocks a full default compartment and sends a manually chosen compartment', async () => {
    shelfApi.listShelves.mockResolvedValueOnce([{id:1,label:'Cabinet 4-B',columnCount:2,rowCount:1,defaultCapacity:5,capacityConfigured:true,status:'Active',version:1,used:6,capacity:10,remaining:4,compartments:[{column:1,row:1,capacity:5,used:5,remaining:0,status:'Full'},{column:2,row:1,capacity:5,used:1,remaining:4,status:'Available'}]}])
    api.lookupIsbn.mockResolvedValue({isbn:'9780132350884',title:'Clean Code',author:'Robert C. Martin',publisher:'',publicationYear:2008,source:'local_catalog'})
    api.createBulkBook.mockResolvedValue({ titleId: 8, createdTitle: false, numberOfCopies: 2, copies: [] })
    render(<MemoryRouter><AddMultipleCopiesModal categories={categories} onCreated={vi.fn()} onClose={vi.fn()} /></MemoryRouter>)
    fireEvent.change(screen.getByLabelText(/^Category\b/i),{target:{value:'1'}})
    fireEvent.change(screen.getByLabelText(/^Title\b/i),{target:{value:'Clean Code'}})
    fireEvent.change(screen.getByLabelText(/^Author\b/i),{target:{value:'Robert C. Martin'}})
    fireEvent.change(screen.getByLabelText(/ISBN/i),{target:{value:'9780132350884'}})
    await screen.findByRole('option',{name:/^Column.*2$/})
    expect(screen.getByText(/Only 0 spaces remain/)).toBeTruthy()
    expect((screen.getByRole('button',{name:/Review book and copies/i}) as HTMLButtonElement).disabled).toBe(true)
    fireEvent.change(screen.getByLabelText('Column'),{target:{value:'2'}})
    fireEvent.click(screen.getByRole('button',{name:/Review book and copies/i}))
    fireEvent.click(await screen.findByRole('button', { name: /^Add book and \d+ cop/ }))
    await waitFor(()=>expect(api.createBulkBook).toHaveBeenCalledWith(expect.objectContaining({locationId:'1',shelfColumn:2,shelfRow:1,shelf_location:'Cabinet 4-B'})))
  })

  it('fills the book details from a valid ISBN automatically and keeps librarian-managed fields', async () => {
    api.lookupIsbn.mockResolvedValue({ isbn: '9780132350884', title: 'Clean Code', author: 'Robert C. Martin', publisher: 'Prentice Hall', publicationYear: 2008, source: 'google_books' })
    render(<MemoryRouter><AddMultipleCopiesModal categories={categories} onCreated={() => undefined} onClose={() => undefined} /></MemoryRouter>)
    expect(screen.queryByRole('button', { name: /Auto-fill/i })).toBeNull()
    fireEvent.change(screen.getByLabelText(/Number of copies/i), { target: { value: '4' } })
    fireEvent.change(screen.getByLabelText(/Call number/i), { target: { value: '005.1 MAR' } })
    fireEvent.change(screen.getByLabelText(/^Category\b/i), { target: { value: '2' } })
    fireEvent.change(screen.getByLabelText(/ISBN/i), { target: { value: '9780132350884' } })
    await waitFor(() => expect((screen.getByLabelText(/^Title\b/i) as HTMLInputElement).value).toBe('Clean Code'))
    expect((screen.getByLabelText(/^Author\b/i) as HTMLInputElement).value).toBe('Robert C. Martin')
    expect((screen.getByLabelText(/Publisher/i) as HTMLInputElement).value).toBe('Prentice Hall')
    expect((screen.getByLabelText(/Publication year/i) as HTMLInputElement).value).toBe('2008')
    expect((screen.getByLabelText(/Number of copies/i) as HTMLInputElement).value).toBe('4')
    expect((screen.getByLabelText(/Call number/i) as HTMLInputElement).value).toBe('005.1 MAR')
    expect((screen.getByLabelText(/^Category\b/i) as HTMLSelectElement).value).toBe('2')
    expect(screen.getByText(/Book details filled from Google Books/i)).toBeTruthy()
  })

  it('clears the details an ISBN filled when the ISBN is removed, locks auto-filled metadata including Title, and keeps manually typed missing fields', async () => {
    api.lookupIsbn.mockResolvedValue({ isbn: '9780132350884', title: 'Clean Code', author: 'Robert C. Martin', publisher: null, publicationYear: 2008, source: 'google_books' })
    render(<MemoryRouter><AddMultipleCopiesModal categories={categories} onCreated={() => undefined} onClose={() => undefined} /></MemoryRouter>)
    fireEvent.change(screen.getByLabelText(/^ISBN$/i), { target: { value: '9780132350884' } })
    await waitFor(() => expect((screen.getByLabelText(/^Title\b/i) as HTMLInputElement).value).toBe('Clean Code'))
    expect((screen.getByLabelText(/^ISBN$/i) as HTMLInputElement).readOnly).toBe(false)
    expect((screen.getByLabelText(/^Title\b/i) as HTMLInputElement).readOnly).toBe(true)
    expect((screen.getByLabelText(/^Author\b/i) as HTMLInputElement).readOnly).toBe(true)
    expect((screen.getByLabelText(/Publication year/i) as HTMLInputElement).readOnly).toBe(true)
    expect((screen.getByLabelText(/Publisher/i) as HTMLInputElement).readOnly).toBe(false)

    // Auto-filled Title and Author cannot be edited while locked from ISBN, while missing fields can be typed manually.
    fireEvent.change(screen.getByLabelText(/^Title\b/i), { target: { value: 'Edited Title' } })
    expect((screen.getByLabelText(/^Title\b/i) as HTMLInputElement).value).toBe('Clean Code')
    fireEvent.change(screen.getByLabelText(/^Author\b/i), { target: { value: 'R. C. Martin' } })
    expect((screen.getByLabelText(/^Author\b/i) as HTMLInputElement).value).toBe('Robert C. Martin')
    fireEvent.change(screen.getByLabelText(/Publisher/i), { target: { value: 'Campus Press' } })
    expect((screen.getByLabelText(/Publisher/i) as HTMLInputElement).value).toBe('Campus Press')

    fireEvent.change(screen.getByLabelText(/^ISBN$/i), { target: { value: '' } })
    await waitFor(() => expect((screen.getByLabelText(/^Title\b/i) as HTMLInputElement).value).toBe(''))
    expect((screen.getByLabelText(/^Title\b/i) as HTMLInputElement).readOnly).toBe(false)
    expect((screen.getByLabelText(/^Author\b/i) as HTMLInputElement).value).toBe('')
    expect((screen.getByLabelText(/Publication year/i) as HTMLInputElement).value).toBe('')
    expect((screen.getByLabelText(/Publisher/i) as HTMLInputElement).value).toBe('Campus Press')
    expect((screen.getByLabelText(/^Author\b/i) as HTMLInputElement).readOnly).toBe(false)
    expect((screen.getByLabelText(/Publication year/i) as HTMLInputElement).readOnly).toBe(false)
  })

  it('never fills from an ISBN with a bad check digit and shows why', async () => {
    render(<MemoryRouter><AddMultipleCopiesModal categories={categories} onCreated={() => undefined} onClose={() => undefined} /></MemoryRouter>)
    fireEvent.change(screen.getByLabelText(/ISBN/i), { target: { value: '9780132350885' } })
    fireEvent.blur(screen.getByLabelText(/ISBN/i))
    await new Promise(resolve => setTimeout(resolve, 700))
    expect(api.lookupIsbn).not.toHaveBeenCalled()
    expect((screen.getByLabelText(/^Title\b/i) as HTMLInputElement).value).toBe('')
    expect(screen.getAllByText(/check digit|valid ISBN/i).length).toBeGreaterThan(0)
  })

  it('defaults to the category shelf and renders the inline preview', async () => {
    api.createBulkBook.mockResolvedValue({ titleId: 8, createdTitle: true, numberOfCopies: 2, copies: [] })
    const created = vi.fn()
    render(<MemoryRouter><AddMultipleCopiesModal categories={categories} onCreated={created} onClose={() => undefined} /></MemoryRouter>)
    expect(screen.getByRole('option', { name: 'Programming' })).toBeTruthy()
    fireEvent.change(screen.getByLabelText(/^Category\b/i), { target: { value: '1' } })
    expect((screen.getByLabelText(/^Book location\b/i) as HTMLInputElement).value).toBe('Cabinet 4-B')
    fireEvent.change(screen.getByLabelText(/^Title\b/i), { target: { value: 'Clean Code' } })
    fireEvent.change(screen.getByLabelText(/^Author\b/i), { target: { value: 'Robert C. Martin' } })
    fireEvent.change(screen.getByLabelText(/ISBN/i), { target: { value: '9780132350884' } })
    await waitFor(() => expect((screen.getByRole('button', { name: /Review book and copies/i }) as HTMLButtonElement).disabled).toBe(false))
    fireEvent.click(screen.getByRole('button', { name: /Review book and copies/i }))
    fireEvent.click(await screen.findByRole('button', { name: /^Add book and \d+ cop/ }))
    await waitFor(() => expect(api.createBulkBook).toHaveBeenCalledWith(expect.objectContaining({ category_id: '1', shelf_location: 'Cabinet 4-B', number_of_copies: '2' })))
    expect(api.createBulkBook.mock.calls[0][0]).not.toHaveProperty('purchase_price')
    expect(await screen.findByTestId('inline-label-preview')).toBeTruthy()
    expect(screen.getByText(/Saved to inventory: 2 physical copies/i)).toBeTruthy()
    expect(screen.getByRole('button', { name: /Close and view inventory/i })).toBeTruthy()
    expect(created).toHaveBeenCalled()
  })

  it('explains an invalid check digit and accepts a formatted ISBN-10', async () => {
    api.createBulkBook.mockResolvedValue({ titleId: 9, createdTitle: true, numberOfCopies: 1, copies: [] })
    render(<MemoryRouter><AddMultipleCopiesModal categories={categories} onCreated={() => undefined} onClose={() => undefined} /></MemoryRouter>)
    fireEvent.change(screen.getByLabelText(/^Title\b/i), { target: { value: "Charlotte's Web" } })
    fireEvent.change(screen.getByLabelText(/^Author\b/i), { target: { value: 'E. B. White' } })
    fireEvent.change(screen.getByLabelText(/^Category\b/i), { target: { value: '1' } })
    fireEvent.change(screen.getByLabelText(/ISBN/i), { target: { value: '9780062638500' } })
    expect(screen.getByText('Incorrect check digit. The final digit must be 2.')).toBeTruthy()
    expect((screen.getByRole('button', { name: /Review book and copies/i }) as HTMLButtonElement).disabled).toBe(true)

    fireEvent.change(screen.getByLabelText(/ISBN/i), { target: { value: 'ISBN-10: 0-13-235088-2' } })
    expect(screen.getByText('Valid ISBN-10 checksum')).toBeTruthy()
    await waitFor(() => expect((screen.getByRole('button', { name: /Review book and copies/i }) as HTMLButtonElement).disabled).toBe(false))
    fireEvent.click(screen.getByRole('button', { name: /Review book and copies/i }))
    fireEvent.click(await screen.findByRole('button', { name: /^Add book and \d+ cop/ }))
    await waitFor(() => expect(api.createBulkBook).toHaveBeenCalledWith(expect.objectContaining({ isbn: '0132350882' })))
  })

  it('sends the book register fields with the entry', async () => {
    api.createBulkBook.mockResolvedValue({ titleId: 10, createdTitle: true, numberOfCopies: 1, copies: [] })
    render(<MemoryRouter><AddMultipleCopiesModal categories={categories} onCreated={() => undefined} onClose={() => undefined} /></MemoryRouter>)
    fireEvent.change(screen.getByLabelText(/^Title\b/i), { target: { value: 'Clean Code' } })
    fireEvent.change(screen.getByLabelText(/^Author\b/i), { target: { value: 'Robert C. Martin' } })
    fireEvent.change(screen.getByLabelText(/^Category\b/i), { target: { value: '1' } })
    expect(screen.queryByLabelText(/^Class/i)).toBeNull()
    expect(screen.getAllByLabelText(/^Call number/i)).toHaveLength(1)
    fireEvent.change(screen.getByLabelText(/^Call number/i), { target: { value: '005.1' } })
    fireEvent.change(screen.getByLabelText(/^Edition/i), { target: { value: '1st ed.' } })
    fireEvent.change(screen.getByLabelText(/^Volumes/i), { target: { value: '1 vol.' } })
    fireEvent.change(screen.getByLabelText(/^Pages/i), { target: { value: '464' } })
    fireEvent.change(screen.getByLabelText(/^Source of fund/i), { target: { value: 'Donation' } })
    fireEvent.change(screen.getByLabelText(/^Fund details/i), { target: { value: 'Alumni' } })
    fireEvent.change(screen.getByLabelText(/^Cost price/i), { target: { value: '450' } })
    fireEvent.change(screen.getByLabelText(/^Date received/i), { target: { value: '2026-11-02' } })
    fireEvent.change(screen.getByLabelText(/^Remarks/i), { target: { value: 'Donated set' } })
    await waitFor(() => expect((screen.getByRole('button', { name: /Review book and copies/i }) as HTMLButtonElement).disabled).toBe(false))
    fireEvent.click(screen.getByRole('button', { name: /Review book and copies/i }))
    fireEvent.click(await screen.findByRole('button', { name: /^Add book and \d+ cop/ }))
    await waitFor(() => expect(api.createBulkBook).toHaveBeenLastCalledWith(expect.objectContaining({
      call_number: '005.1', classification: '005.1', edition: '1st ed.', volumes: '1 vol.', pages: '464', remarks: 'Donated set',
      fund_source: 'Donation', fund_detail: 'Alumni', cost_php: '450', received_on: '2026-11-02',
    })))
  })

  it('asks before closing once details were typed, and closes at once when empty', () => {
    const closed = vi.fn()
    const { unmount } = render(<MemoryRouter><AddMultipleCopiesModal categories={categories} onCreated={() => undefined} onClose={closed} /></MemoryRouter>)
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(closed).toHaveBeenCalledTimes(1)
    fireEvent.change(screen.getByLabelText(/^Title\b/i), { target: { value: 'Clean Code' } })
    fireEvent.click(screen.getByRole('button', { name: 'Close' }))
    expect(screen.getByRole('alertdialog', { name: 'You have unsaved changes' })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Keep editing' }))
    expect(closed).toHaveBeenCalledTimes(1)
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    fireEvent.click(screen.getByRole('button', { name: 'Discard changes' }))
    expect(closed).toHaveBeenCalledTimes(2)
    unmount()
  })

  it('removes the ISBN asterisk and ISBN generator, places Add category below Category, and allows saving without an ISBN', async () => {
    api.createBulkBook.mockResolvedValue({ titleId: 11, createdTitle: true, numberOfCopies: 1, copies: [] })
    render(<MemoryRouter><AddMultipleCopiesModal categories={categories} onCreated={() => undefined} onClose={() => undefined} /></MemoryRouter>)
    expect(screen.queryByText('ISBN *')).toBeNull()
    expect(screen.queryByRole('button', { name: /Generate valid ISBN/i })).toBeNull()
    expect(screen.getByRole('button', { name: /Add category/i })).toBeTruthy()
    expect(screen.getByText(/1\. Auto-populated book details/i)).toBeTruthy()
    expect(screen.getByText(/2\. Manual & library-selected details/i)).toBeTruthy()
    fireEvent.change(screen.getByLabelText(/^Title\b/i), { target: { value: 'Local Monograph' } })
    fireEvent.change(screen.getByLabelText(/^Author\b/i), { target: { value: 'Campus Press' } })
    fireEvent.change(screen.getByLabelText(/^Category\b/i), { target: { value: '1' } })
    await waitFor(() => expect((screen.getByRole('button', { name: /Review book and copies/i }) as HTMLButtonElement).disabled).toBe(false))
    fireEvent.click(screen.getByRole('button', { name: /Review book and copies/i }))
    fireEvent.click(await screen.findByRole('button', { name: /^Add book and \d+ cop/ }))
    await waitFor(() => expect(api.createBulkBook).toHaveBeenCalledWith(expect.objectContaining({ title: 'Local Monograph', isbn: null })))
  })

  it('auto-fills ISBN and other fields when entering a title whose API match includes a subtitle, and clears them when title is deleted', async () => {
    api.searchTitles.mockResolvedValue({
      source: 'google_books',
      localMatches: [],
      candidates: [
        {
          title: 'Clean Code: A Handbook of Agile Software Craftsmanship',
          author: 'Robert C. Martin',
          publisher: 'Prentice Hall',
          publicationYear: 2008,
          isbn: '9780132350884',
          abstract: 'A handbook of agile software craftsmanship.',
          subjects: ['Software engineering'],
          inCatalog: false,
        },
      ],
    })
    render(<MemoryRouter><AddMultipleCopiesModal categories={categories} onCreated={() => undefined} onClose={() => undefined} /></MemoryRouter>)
    fireEvent.change(screen.getByLabelText(/^Title\b/i), { target: { value: 'Clean Code' } })
    await waitFor(() => expect((screen.getByLabelText(/^ISBN$/i) as HTMLInputElement).value).toBe('9780132350884'), { timeout: 2500 })
    expect((screen.getByLabelText(/^ISBN$/i) as HTMLInputElement).readOnly).toBe(false)
    expect((screen.getByLabelText(/^Title\b/i) as HTMLInputElement).readOnly).toBe(false)
    expect((screen.getByLabelText(/^Author\b/i) as HTMLInputElement).readOnly).toBe(true)
    expect((screen.getByLabelText(/Publisher/i) as HTMLInputElement).readOnly).toBe(true)
    expect((screen.getByLabelText(/Publication year/i) as HTMLInputElement).readOnly).toBe(true)
    expect((screen.getByLabelText(/Abstract \/ Synopsis/i) as HTMLTextAreaElement).readOnly).toBe(true)
    expect((screen.getByLabelText(/^Author\b/i) as HTMLInputElement).value).toBe('Robert C. Martin')
    expect((screen.getByLabelText(/Publisher/i) as HTMLInputElement).value).toBe('Prentice Hall')
    expect((screen.getByLabelText(/Publication year/i) as HTMLInputElement).value).toBe('2008')
    expect((screen.getByLabelText(/Abstract \/ Synopsis/i) as HTMLTextAreaElement).value).toBe('A handbook of agile software craftsmanship.')

    fireEvent.change(screen.getByLabelText(/Publisher/i), { target: { value: 'Edited Publisher' } })
    expect((screen.getByLabelText(/Publisher/i) as HTMLInputElement).value).toBe('Prentice Hall')
    fireEvent.change(screen.getByLabelText(/Abstract \/ Synopsis/i), { target: { value: 'Edited abstract' } })
    expect((screen.getByLabelText(/Abstract \/ Synopsis/i) as HTMLTextAreaElement).value).toBe('A handbook of agile software craftsmanship.')

    fireEvent.change(screen.getByLabelText(/^Title\b/i), { target: { value: '' } })
    await waitFor(() => expect((screen.getByLabelText(/^ISBN$/i) as HTMLInputElement).value).toBe(''))
    expect((screen.getByLabelText(/^Author\b/i) as HTMLInputElement).value).toBe('')
    expect((screen.getByLabelText(/^Author\b/i) as HTMLInputElement).readOnly).toBe(false)
    expect((screen.getByLabelText(/Publisher/i) as HTMLInputElement).value).toBe('')
    expect((screen.getByLabelText(/Publisher/i) as HTMLInputElement).readOnly).toBe(false)
    expect((screen.getByLabelText(/Publication year/i) as HTMLInputElement).value).toBe('')
    expect((screen.getByLabelText(/Abstract \/ Synopsis/i) as HTMLTextAreaElement).value).toBe('')
    expect((screen.getByLabelText(/Abstract \/ Synopsis/i) as HTMLTextAreaElement).readOnly).toBe(false)
  })

  it('clears the title and other auto-filled fields when deleting an ISBN that was filled by title lookup', async () => {
    api.searchTitles.mockResolvedValue({
      source: 'open_library',
      localMatches: [],
      candidates: [
        {
          title: 'Clean Code',
          author: 'Robert C. Martin',
          publisher: 'Prentice Hall',
          publicationYear: 2008,
          isbn: '9780132350884',
          abstract: 'Agile craftsmanship guide.',
          subjects: [],
          inCatalog: false,
        },
      ],
    })
    render(<MemoryRouter><AddMultipleCopiesModal categories={categories} onCreated={() => undefined} onClose={() => undefined} /></MemoryRouter>)
    fireEvent.change(screen.getByLabelText(/^Title\b/i), { target: { value: 'Clean Code' } })
    await waitFor(() => expect((screen.getByLabelText(/^ISBN$/i) as HTMLInputElement).value).toBe('9780132350884'), { timeout: 2500 })
    expect((screen.getByLabelText(/^ISBN$/i) as HTMLInputElement).readOnly).toBe(false)

    fireEvent.change(screen.getByLabelText(/^ISBN$/i), { target: { value: '' } })
    await waitFor(() => expect((screen.getByLabelText(/^Title\b/i) as HTMLInputElement).value).toBe(''))
    expect((screen.getByLabelText(/^Author\b/i) as HTMLInputElement).value).toBe('')
    expect((screen.getByLabelText(/^Author\b/i) as HTMLInputElement).readOnly).toBe(false)
    expect((screen.getByLabelText(/Publisher/i) as HTMLInputElement).value).toBe('')
    expect((screen.getByLabelText(/Publication year/i) as HTMLInputElement).value).toBe('')
    expect((screen.getByLabelText(/Abstract \/ Synopsis/i) as HTMLTextAreaElement).value).toBe('')
  })

  it('locks Title when filled by ISBN lookup and unlocks it when ISBN is cleared', async () => {
    api.lookupIsbn.mockResolvedValue({
      isbn: '9780132350884',
      title: 'Clean Code',
      author: 'Robert C. Martin',
      publisher: 'Prentice Hall',
      publicationYear: 2008,
      abstract: 'Agile craftsmanship guide.',
      source: 'google_books',
    })
    render(<MemoryRouter><AddMultipleCopiesModal categories={categories} onCreated={() => undefined} onClose={() => undefined} /></MemoryRouter>)
    fireEvent.change(screen.getByLabelText(/^ISBN$/i), { target: { value: '9780132350884' } })
    await waitFor(() => expect((screen.getByLabelText(/^Title\b/i) as HTMLInputElement).value).toBe('Clean Code'), { timeout: 2500 })
    expect((screen.getByLabelText(/^Title\b/i) as HTMLInputElement).readOnly).toBe(true)

    fireEvent.change(screen.getByLabelText(/^ISBN$/i), { target: { value: '' } })
    await waitFor(() => expect((screen.getByLabelText(/^Title\b/i) as HTMLInputElement).value).toBe(''))
    expect((screen.getByLabelText(/^Title\b/i) as HTMLInputElement).readOnly).toBe(false)
    expect((screen.getByLabelText(/^Author\b/i) as HTMLInputElement).value).toBe('')
    expect((screen.getByLabelText(/^Author\b/i) as HTMLInputElement).readOnly).toBe(false)
    expect((screen.getByLabelText(/Publisher/i) as HTMLInputElement).value).toBe('')
    expect((screen.getByLabelText(/Publication year/i) as HTMLInputElement).value).toBe('')
    expect((screen.getByLabelText(/Abstract \/ Synopsis/i) as HTMLTextAreaElement).value).toBe('')
  })

  it('rejects leading zeros in Number of copies while allowing values like 10 and 20', () => {
    render(<MemoryRouter><AddMultipleCopiesModal categories={categories} onCreated={() => undefined} onClose={() => undefined} /></MemoryRouter>)
    const copiesInput = screen.getByLabelText(/Number of copies/i) as HTMLInputElement
    fireEvent.change(copiesInput, { target: { value: '0' } })
    expect(copiesInput.value).toBe('')
    fireEvent.change(copiesInput, { target: { value: '005' } })
    expect(copiesInput.value).toBe('5')
    fireEvent.change(copiesInput, { target: { value: '10' } })
    expect(copiesInput.value).toBe('10')
    fireEvent.change(copiesInput, { target: { value: '20' } })
    expect(copiesInput.value).toBe('20')
  })
})

afterEach(() => { cleanup(); vi.clearAllMocks() })
