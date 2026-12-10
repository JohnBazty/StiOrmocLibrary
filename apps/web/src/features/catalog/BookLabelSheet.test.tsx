import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { BookLabelSheet } from './BookLabelSheet'

const api = vi.hoisted(() => ({ downloadAssetPng: vi.fn() }))
vi.mock('./catalog-api', () => ({ catalogApi: api }))
vi.mock('./AssetCodeCanvas', () => ({
  AssetCodeCanvas: ({ testId, heading, footer }: { testId?: string; heading?: string; footer?: string }) => <canvas role="img" aria-label={heading ? `${heading} Barcode image ${footer}` : 'QR code image'} data-testid={testId} />,
  downloadCanvasPng: vi.fn(),
}))

const batch = {
  titleId: 8, createdTitle: true, numberOfCopies: 2,
  copies: [142, 143].map((sequence, index) => ({
    physicalCopyId: 20 + index, materialId: 30 + index, titleId: 8, title: 'Clean Code', author: 'Robert C. Martin', isbn: '9780132350884', shelfLocation: 'Shelf A-1',
    accessionNumber: `STI-ACC-2026-000${sequence}`, barcode: `STIORMOC2026000${sequence}`,
    qrCodeData: `data:image/png;base64,qr${sequence}`, barcodeImageData: `data:image/svg+xml;base64,bar${sequence}`,
  })),
}

describe('BookLabelSheet', () => {
  it('renders each generated QR and barcode side by side and starts printing', () => {
    const print = vi.spyOn(window, 'print').mockImplementation(() => undefined)
    render(<BookLabelSheet batch={batch} onClose={() => undefined} />)
    expect(screen.getAllByTestId(/label-qr-/)).toHaveLength(2)
    expect(screen.getAllByTestId(/label-barcode-/)).toHaveLength(2)
    expect(screen.getAllByRole('img', { name: /STI COLLEGE ORMOC Barcode image/ })).toHaveLength(2)
    expect(screen.getAllByRole('button', { name: 'Download QR Code PNG' })).toHaveLength(2)
    expect(screen.getAllByRole('button', { name: 'Download Barcode PNG' })).toHaveLength(2)
    expect(screen.getByRole('img', { name: /STIORMOC2026000142/ })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Print labels' }))
    expect(print).toHaveBeenCalledOnce()
  })

  it('prints a barcode-only label for newly added books', () => {
    const barcodeOnly = { ...batch, copies: batch.copies.map(({ qrCodeData: _qr, ...copy }) => copy) }
    render(<BookLabelSheet batch={barcodeOnly} onClose={() => undefined} />)
    expect(screen.queryAllByTestId(/label-qr-/)).toHaveLength(0)
    expect(screen.queryByRole('button', { name: 'Download QR Code PNG' })).toBeNull()
    expect(screen.getAllByTestId(/label-barcode-/)).toHaveLength(2)
    expect(screen.getAllByRole('button', { name: 'Download Barcode PNG' })).toHaveLength(2)
  })

  it('paginates generated copy barcodes when adding more than 6 copies', () => {
    const largeBatch = {
      titleId: 9,
      createdTitle: true,
      numberOfCopies: 14,
      copies: Array.from({ length: 14 }, (_, index) => ({
        physicalCopyId: 100 + index,
        materialId: 200 + index,
        titleId: 9,
        title: 'Clean Code',
        author: 'Robert C. Martin',
        isbn: '9780132350884',
        shelfLocation: 'Shelf A-1',
        accessionNumber: `STI-ACC-2026-${String(index + 1).padStart(6, '0')}`,
        barcode: `STIORMOC2026${String(index + 1).padStart(6, '0')}`,
        barcodeImageData: `data:image/svg+xml;base64,bar${index + 1}`,
      })),
    }
    render(<BookLabelSheet batch={largeBatch} onClose={() => undefined} />)
    expect(screen.getAllByTestId(/label-barcode-/)).toHaveLength(6)
    expect(screen.getByText('Showing 1–6 of 14 labels')).toBeTruthy()
    expect(screen.getByText('Page 1 of 3')).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: 'Next' }))
    expect(screen.getAllByTestId(/label-barcode-/)).toHaveLength(6)
    expect(screen.getByText('Showing 7–12 of 14 labels')).toBeTruthy()
    expect(screen.getByText('Page 2 of 3')).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: 'Next' }))
    expect(screen.getAllByTestId(/label-barcode-/)).toHaveLength(2)
    expect(screen.getByText('Showing 13–14 of 14 labels')).toBeTruthy()
    expect(screen.getByText('Page 3 of 3')).toBeTruthy()
  })
})

afterEach(() => { cleanup(); vi.restoreAllMocks() })
