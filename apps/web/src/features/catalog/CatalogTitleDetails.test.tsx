import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeAll, expect, it, vi } from 'vitest'
import { CatalogTitleDetails } from './CatalogTitleDetails'
import type { CatalogItem } from './types'

const uploadCover = vi.hoisted(() => vi.fn())
vi.mock('./CatalogDetailsPanel', () => ({ CatalogDetailsPanel: ({ view }: { view?: string }) => <p>Selected title panel: {view}</p> }))
vi.mock('./enhanced-catalog-api', () => ({ enhancedCatalog: { uploadCover } }))
afterEach(() => { cleanup(); vi.clearAllMocks() })
beforeAll(() => {
  Object.defineProperty(HTMLDialogElement.prototype, 'showModal', { configurable: true, value() { this.setAttribute('open', '') } })
  Object.defineProperty(HTMLDialogElement.prototype, 'close', { configurable: true, value() { this.removeAttribute('open') } })
})
const item = { titleId: 12, title: 'Example book', recordType: 'Book', authors: ['Example author'], isbn: '9780141439518', publicationYear: 2020, availability: 'Available', coverImagePath: null } as CatalogItem

it('keeps title context across metadata, files, copies and historical links', () => {
  render(<CatalogTitleDetails item={item} onClose={vi.fn()} />)
  fireEvent.click(screen.getByRole('button', { name: 'Copies & location' }))
  expect(screen.getByRole('link', { name: 'Open copy inventory' }).getAttribute('href')).toBe('/librarian/inventory?q=Example%20book')
  fireEvent.click(screen.getByRole('button', { name: 'Catalog details' }))
  expect(screen.getByText('Selected title panel: metadata')).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: 'Cover' }))
  expect(screen.getByRole('button', { name: 'Upload cover' })).toBeTruthy()
  expect(screen.getByRole('link', { name: 'Open bulk cover tools' }).getAttribute('href')).toBe('/librarian/catalog?tool=covers')
  fireEvent.click(screen.getByRole('button', { name: 'History' }))
  expect(screen.getByRole('link', { name: /Open borrowing report/i }).getAttribute('href')).toContain('q=Example%20book')
  expect(screen.getByRole('link', { name: /Open archive history/i }).getAttribute('href')).toContain('q=Example%20book')
})

it('uploads a new cover image and notifies the parent list', async () => {
  const onCoverUpdated = vi.fn()
  uploadCover.mockResolvedValue({ titleId: 12, coverImagePath: 'https://example.test/covers/new.jpg' })
  render(<CatalogTitleDetails item={item} onClose={vi.fn()} onCoverUpdated={onCoverUpdated} />)
  fireEvent.click(screen.getByRole('button', { name: 'Cover' }))
  const file = new File([new Uint8Array([0xff, 0xd8, 0xff])], 'cover.jpg', { type: 'image/jpeg' })
  fireEvent.change(screen.getByLabelText('Upload cover image'), { target: { files: [file] } })

  await waitFor(() => expect(uploadCover).toHaveBeenCalledWith(12, file))
  expect(await screen.findByRole('status')).toHaveProperty('textContent', 'Cover updated.')
  expect(onCoverUpdated).toHaveBeenCalledWith(12, 'https://example.test/covers/new.jpg')
})

it('rejects unsupported cover file types without calling the API', async () => {
  render(<CatalogTitleDetails item={item} onClose={vi.fn()} />)
  fireEvent.click(screen.getByRole('button', { name: 'Cover' }))
  const badFile = new File(['not-an-image'], 'notes.txt', { type: 'text/plain' })
  fireEvent.change(screen.getByLabelText('Upload cover image'), { target: { files: [badFile] } })

  expect((await screen.findByRole('alert')).textContent).toBe('Choose a JPEG, PNG, or WebP image.')
  expect(uploadCover).not.toHaveBeenCalled()
})
