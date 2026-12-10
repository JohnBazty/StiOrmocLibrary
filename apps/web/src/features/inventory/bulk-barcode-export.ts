import { catalogApi } from '../catalog/catalog-api'

export type BulkBarcodeEntry = {
  id: number
  title: string
  accession: string
  barcode: string
  callNumber?: string | null
  assetType: 'book' | 'research'
}

export type BulkBarcodeFormat = 'pdf' | 'png'

/** Fixed medium barcode label sizing (A4 3×5 = 15 labels/page, ~61mm × 48mm per label). */
export const BULK_BARCODE_LAYOUT = {
  cols: 3,
  rowsPerPdfPage: 5,
  cardWidth: 280,
  cardHeight: 136,
  gap: 16,
  pad: 24,
  headerHeight: 34,
  scale: 2,
  a4WidthPt: 595.28,
  a4HeightPt: 841.89,
} as const

type LoadedBarcode = { entry: BulkBarcodeEntry; img: HTMLImageElement }

async function loadBarcodeImages(entries: BulkBarcodeEntry[]): Promise<LoadedBarcode[]> {
  if (!entries.length) throw new Error('No copies available for bulk barcode export.')
  const loaded: LoadedBarcode[] = []
  for (let start = 0; start < entries.length; start += 6) {
    const chunk = entries.slice(start, start + 6)
    const assets = await Promise.all(
      chunk.map((entry) =>
        entry.assetType === 'research' ? catalogApi.researchAsset(entry.id) : catalogApi.asset(entry.id),
      ),
    )
    for (let i = 0; i < chunk.length; i++) {
      const asset = assets[i]
      const img = new Image()
      await new Promise<void>((resolve, reject) => {
        img.onload = () => resolve()
        img.onerror = () => reject(new Error(`Unable to decode barcode for ${chunk[i].accession}.`))
        img.src = asset.barcodeImageData
      })
      loaded.push({ entry: chunk[i], img })
    }
  }
  return loaded
}

function drawBarcodeCard(
  ctx: CanvasRenderingContext2D,
  entry: BulkBarcodeEntry,
  img: HTMLImageElement,
  x: number,
  y: number,
) {
  const { cardWidth: cardW, cardHeight: cardH } = BULK_BARCODE_LAYOUT
  ctx.strokeStyle = '#cbd5e1'
  ctx.lineWidth = 1
  ctx.strokeRect(x, y, cardW, cardH)

  ctx.fillStyle = '#132a3f'
  ctx.font = '700 9.5px Arial, sans-serif'
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.fillText('STI COLLEGE ORMOC LIBRARY', x + cardW / 2, y + 14)

  const shortTitle = entry.title.length > 36 ? `${entry.title.slice(0, 33)}…` : entry.title
  ctx.fillStyle = '#334155'
  ctx.font = '600 9px Arial, sans-serif'
  ctx.fillText(shortTitle, x + cardW / 2, y + 27)

  const maxW = cardW - 28
  const maxH = 62
  const ratio = Math.min(maxW / img.naturalWidth, maxH / img.naturalHeight)
  const drawW = img.naturalWidth * ratio
  const drawH = img.naturalHeight * ratio
  ctx.imageSmoothingEnabled = false
  ctx.drawImage(img, x + (cardW - drawW) / 2, y + 36 + (maxH - drawH) / 2, drawW, drawH)

  ctx.fillStyle = '#0b5ea2'
  ctx.font = '700 10.5px monospace'
  ctx.fillText(entry.barcode, x + cardW / 2, y + 109)

  const meta = [entry.accession, entry.callNumber].filter(Boolean).join(' · ')
  const shortMeta = meta.length > 38 ? `${meta.slice(0, 35)}…` : meta
  ctx.fillStyle = '#475569'
  ctx.font = '600 8.5px monospace'
  ctx.fillText(shortMeta, x + cardW / 2, y + 123)
}

function renderSheetCanvas(items: LoadedBarcode[], options: { fixedA4Page?: { page: number; totalPages: number } }): HTMLCanvasElement {
  const { cols, rowsPerPdfPage, cardWidth, cardHeight, gap, pad, headerHeight, scale } = BULK_BARCODE_LAYOUT
  const usedCols = options.fixedA4Page ? cols : Math.min(cols, Math.max(1, items.length))
  const usedRows = options.fixedA4Page ? rowsPerPdfPage : Math.ceil(items.length / usedCols)
  const topOffset = options.fixedA4Page ? pad + headerHeight : pad
  const width = pad * 2 + usedCols * cardWidth + (usedCols - 1) * gap
  const height = topOffset + usedRows * cardHeight + (usedRows - 1) * gap + pad

  const canvas = document.createElement('canvas')
  canvas.width = Math.round(width * scale)
  canvas.height = Math.round(height * scale)
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('Canvas rendering is unavailable.')
  ctx.scale(scale, scale)
  ctx.fillStyle = '#FFFFFF'
  ctx.fillRect(0, 0, width, height)

  if (options.fixedA4Page) {
    ctx.fillStyle = '#0b5ea2'
    ctx.font = '700 12px Arial, sans-serif'
    ctx.textAlign = 'left'
    ctx.textBaseline = 'middle'
    ctx.fillText('STI College Ormoc Library — Physical Copy Barcodes', pad, pad + 12)
    ctx.fillStyle = '#475569'
    ctx.font = '600 10px Arial, sans-serif'
    ctx.textAlign = 'right'
    ctx.fillText(
      `Page ${options.fixedA4Page.page} of ${options.fixedA4Page.totalPages}`,
      width - pad,
      pad + 12,
    )
  }

  items.forEach(({ entry, img }, index) => {
    const col = index % usedCols
    const row = Math.floor(index / usedCols)
    const x = pad + col * (cardWidth + gap)
    const y = topOffset + row * (cardHeight + gap)
    drawBarcodeCard(ctx, entry, img, x, y)
  })

  return canvas
}

/** Builds a valid multi-page A4 PDF 1.4 document embedding each rendered JPEG page. */
export function buildPdfFromJpegPages(
  pages: Array<{ jpegBytes: Uint8Array; widthPx: number; heightPx: number }>,
): Uint8Array {
  if (!pages.length) throw new Error('At least one page is required to build a PDF.')
  const encoder = new TextEncoder()
  const chunks: Uint8Array[] = []
  let byteOffset = 0
  const pushBytes = (bytes: Uint8Array) => {
    chunks.push(bytes)
    byteOffset += bytes.length
  }
  const pushText = (text: string) => pushBytes(encoder.encode(text))

  // Object numbering:
  // 1 = Catalog, 2 = Pages, then per page i (0-based):
  //   pageObj = 3 + i * 3
  //   contentObj = 4 + i * 3
  //   imageObj = 5 + i * 3
  const totalObjects = 2 + pages.length * 3
  const offsets: number[] = new Array(totalObjects + 1).fill(0)
  const { a4WidthPt: pageW, a4HeightPt: pageH } = BULK_BARCODE_LAYOUT

  pushText('%PDF-1.4\n%\xFF\xFF\xFF\xFF\n')

  const startObj = (id: number) => {
    offsets[id] = byteOffset
    pushText(`${id} 0 obj\n`)
  }
  const endObj = () => pushText('\nendobj\n')

  startObj(1)
  pushText('<< /Type /Catalog /Pages 2 0 R >>')
  endObj()

  const kids = pages.map((_, i) => `${3 + i * 3} 0 R`).join(' ')
  startObj(2)
  pushText(`<< /Type /Pages /Kids [${kids}] /Count ${pages.length} >>`)
  endObj()

  pages.forEach((page, i) => {
    const pageObj = 3 + i * 3
    const contentObj = 4 + i * 3
    const imageObj = 5 + i * 3
    const marginPt = 18
    const availW = pageW - marginPt * 2
    const availH = pageH - marginPt * 2
    const scale = Math.min(availW / page.widthPx, availH / page.heightPx)
    const drawW = (page.widthPx * scale).toFixed(2)
    const drawH = (page.heightPx * scale).toFixed(2)
    const drawX = ((pageW - page.widthPx * scale) / 2).toFixed(2)
    const drawY = (pageH - marginPt - page.heightPx * scale).toFixed(2)
    const stream = `q\n${drawW} 0 0 ${drawH} ${drawX} ${drawY} cm\n/Im0 Do\nQ\n`

    startObj(pageObj)
    pushText(
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${pageW.toFixed(2)} ${pageH.toFixed(2)}] ` +
        `/Resources << /XObject << /Im0 ${imageObj} 0 R >> >> /Contents ${contentObj} 0 R >>`,
    )
    endObj()

    startObj(contentObj)
    pushText(`<< /Length ${stream.length} >>\nstream\n${stream}endstream`)
    endObj()

    startObj(imageObj)
    pushText(
      `<< /Type /XObject /Subtype /Image /Width ${page.widthPx} /Height ${page.heightPx} ` +
        `/ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${page.jpegBytes.length} >>\nstream\n`,
    )
    pushBytes(page.jpegBytes)
    pushText('\nendstream')
    endObj()
  })

  const xrefOffset = byteOffset
  pushText(`xref\n0 ${totalObjects + 1}\n0000000000 65535 f \n`)
  for (let id = 1; id <= totalObjects; id++) {
    pushText(`${String(offsets[id]).padStart(10, '0')} 00000 n \n`)
  }
  pushText(`trailer\n<< /Size ${totalObjects + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`)

  const out = new Uint8Array(byteOffset)
  let cursor = 0
  for (const chunk of chunks) {
    out.set(chunk, cursor)
    cursor += chunk.length
  }
  return out
}

function triggerBlobDownload(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = filename
  document.body.appendChild(link)
  link.click()
  link.remove()
  window.setTimeout(() => URL.revokeObjectURL(url), 1_000)
}

function canvasToBytes(canvas: HTMLCanvasElement, mime: 'image/png' | 'image/jpeg', quality?: number): Promise<Blob> {
  return new Promise((resolve, reject) =>
    canvas.toBlob(
      (value) => (value ? resolve(value) : reject(new Error('Could not generate bulk barcode sheet.'))),
      mime,
      quality,
    ),
  )
}

export async function downloadBulkBarcodeExport(entries: BulkBarcodeEntry[], format: BulkBarcodeFormat) {
  const loaded = await loadBarcodeImages(entries)
  const stamp = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Manila' }).format(new Date())

  if (format === 'png') {
    const canvas = renderSheetCanvas(loaded, {})
    const blob = await canvasToBytes(canvas, 'image/png')
    triggerBlobDownload(blob, `sti-library-barcodes-${loaded.length}-copies-${stamp}.png`)
    return
  }

  const perPage = BULK_BARCODE_LAYOUT.cols * BULK_BARCODE_LAYOUT.rowsPerPdfPage
  const totalPages = Math.max(1, Math.ceil(loaded.length / perPage))
  const pdfPages: Array<{ jpegBytes: Uint8Array; widthPx: number; heightPx: number }> = []
  for (let pageIndex = 0; pageIndex < totalPages; pageIndex++) {
    const slice = loaded.slice(pageIndex * perPage, (pageIndex + 1) * perPage)
    const canvas = renderSheetCanvas(slice, {
      fixedA4Page: { page: pageIndex + 1, totalPages },
    })
    const jpegBlob = await canvasToBytes(canvas, 'image/jpeg', 0.94)
    const jpegBytes = new Uint8Array(await jpegBlob.arrayBuffer())
    pdfPages.push({ jpegBytes, widthPx: canvas.width, heightPx: canvas.height })
  }

  const pdfBytes = buildPdfFromJpegPages(pdfPages)
  const pdfBuffer = pdfBytes.buffer.slice(pdfBytes.byteOffset, pdfBytes.byteOffset + pdfBytes.byteLength) as ArrayBuffer
  triggerBlobDownload(
    new Blob([pdfBuffer], { type: 'application/pdf' }),
    `sti-library-barcodes-${loaded.length}-copies-${stamp}.pdf`,
  )
}
