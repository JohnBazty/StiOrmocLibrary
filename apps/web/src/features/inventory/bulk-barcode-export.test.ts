import { describe, expect, it } from 'vitest'
import { BULK_BARCODE_LAYOUT, buildPdfFromJpegPages } from './bulk-barcode-export'

describe('bulk-barcode-export', () => {
  it('uses a balanced fixed medium barcode card size (3 columns × 5 rows per A4 page)', () => {
    expect(BULK_BARCODE_LAYOUT.cols).toBe(3)
    expect(BULK_BARCODE_LAYOUT.rowsPerPdfPage).toBe(5)
    expect(BULK_BARCODE_LAYOUT.cardWidth).toBeGreaterThanOrEqual(240)
    expect(BULK_BARCODE_LAYOUT.cardWidth).toBeLessThanOrEqual(320)
    expect(BULK_BARCODE_LAYOUT.cardHeight).toBeGreaterThanOrEqual(120)
    expect(BULK_BARCODE_LAYOUT.cardHeight).toBeLessThanOrEqual(160)
  })

  it('builds a valid multi-page A4 PDF 1.4 document from JPEG page buffers', () => {
    const fakeJpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0xff, 0xd9])
    const pdfBytes = buildPdfFromJpegPages([
      { jpegBytes: fakeJpeg, widthPx: 1800, heightPx: 1600 },
      { jpegBytes: fakeJpeg, widthPx: 1800, heightPx: 1600 },
    ])
    const text = new TextDecoder('latin1').decode(pdfBytes)
    expect(text.startsWith('%PDF-1.4\n')).toBe(true)
    expect(text).toContain('/Type /Pages /Kids [3 0 R 6 0 R] /Count 2')
    expect(text).toContain('/MediaBox [0 0 595.28 841.89]')
    expect(text).toContain('/Filter /DCTDecode')
    expect(text.trimEnd().endsWith('%%EOF')).toBe(true)
  })
})
