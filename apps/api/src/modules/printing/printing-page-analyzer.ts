import { createRequire } from 'node:module'
import path from 'node:path'
import { createCanvas, DOMMatrix, ImageData, Path2D, type Canvas, type SKRSContext2D } from '@napi-rs/canvas'
import { getDocument, OPS } from 'pdfjs-dist/legacy/build/pdf.mjs'
import * as pdfjsWorker from 'pdfjs-dist/legacy/build/pdf.worker.mjs'
import type { PageFinding } from './printing-phase-one.rules.ts'

export const PRINT_ANALYSIS_ENGINE = 'pdfjs-6.4.299-raster-v1'
const MAX_ANALYZED_PAGES = 500
const MAX_RENDER_EDGE_PX = 512
const MAX_ERROR_REASON_CHARS = 300

type CanvasSurface = {
  canvas: Canvas | null
  context: SKRSContext2D | null
}

// Register the statically imported pdf.js worker and canvas globals so serverless bundlers
// (Vercel NFT) trace them and pdf.js never needs a dynamic relative import at runtime.
const globals = globalThis as Record<string, unknown>
if (!globals.pdfjsWorker) globals.pdfjsWorker = pdfjsWorker
if (!globals.DOMMatrix) globals.DOMMatrix = DOMMatrix
if (!globals.ImageData) globals.ImageData = ImageData
if (!globals.Path2D) globals.Path2D = Path2D

class NapiCanvasFactory {
  create(width: number, height: number): CanvasSurface {
    if (width <= 0 || height <= 0) throw new Error('Invalid canvas size')
    const canvas = createCanvas(width, height)
    return { canvas, context: canvas.getContext('2d') }
  }

  reset(surface: CanvasSurface, width: number, height: number) {
    if (!surface.canvas) throw new Error('Canvas is not specified')
    if (width <= 0 || height <= 0) throw new Error('Invalid canvas size')
    surface.canvas.width = width
    surface.canvas.height = height
  }

  destroy(surface: CanvasSurface) {
    if (!surface.canvas) return
    surface.canvas.width = 0
    surface.canvas.height = 0
    surface.canvas = null
    surface.context = null
  }
}

const require = createRequire(import.meta.url)
const distribution = path.dirname(require.resolve('pdfjs-dist/package.json'))
const standardFontDataUrl = path.join(distribution, 'standard_fonts').replaceAll('\\', '/') + '/'
const cMapUrl = path.join(distribution, 'cmaps').replaceAll('\\', '/') + '/'
const wasmUrl = path.join(distribution, 'wasm').replaceAll('\\', '/') + '/'

const imageOperations = new Set<number>([
  OPS.paintImageXObject,
  OPS.paintInlineImageXObject,
  OPS.paintImageMaskXObject,
  OPS.paintImageXObjectRepeat,
  OPS.paintImageMaskXObjectRepeat,
  OPS.paintInlineImageXObjectGroup,
  OPS.paintImageMaskXObjectGroup,
])

export type AnalyzedPage = PageFinding & { hasGraphics: boolean }

export function formatAnalysisError(error: unknown): string {
  const raw = error instanceof Error ? `${error.name}: ${error.message}` : 'Unknown failure'
  return raw.replace(/[\r\n\t]+/g, ' ').trim().slice(0, MAX_ERROR_REASON_CHARS) || 'Unknown failure'
}

export async function analyzePdfPages(
  contents: Uint8Array,
  signal?: AbortSignal,
): Promise<{ pages: AnalyzedPage[]; engine: string }> {
  const task = getDocument({
    data: new Uint8Array(contents),
    CanvasFactory: NapiCanvasFactory as never,
    useSystemFonts: false,
    verbosity: 0,
    maxImageSize: 16_000_000,
    canvasMaxAreaInBytes: 32_000_000,
    stopAtErrors: true,
    standardFontDataUrl,
    cMapUrl,
    cMapPacked: true,
    useWorkerFetch: false,
    wasmUrl,
  })
  const abort = () => { void task.destroy() }
  signal?.addEventListener('abort', abort, { once: true })
  try {
    if (signal?.aborted) throw new Error('Timed out')
    const document = await task.promise
    if (document.numPages < 1 || document.numPages > MAX_ANALYZED_PAGES) throw new Error('Page limit')
    const factory = new NapiCanvasFactory()
    const pages: AnalyzedPage[] = []
    for (let number = 1; number <= document.numPages; number++) {
      if (signal?.aborted) throw new Error('Timed out')
      const page = await document.getPage(number)
      const original = page.getViewport({ scale: 1 })
      const scale = Math.min(0.5, MAX_RENDER_EDGE_PX / Math.max(original.width, original.height))
      if (!Number.isFinite(scale) || scale <= 0) throw new Error('Invalid page dimensions')
      const viewport = page.getViewport({ scale })
      const surface = factory.create(Math.max(1, Math.ceil(viewport.width)), Math.max(1, Math.ceil(viewport.height)))
      try {
        const operators = await page.getOperatorList()
        const hasImage = operators.fnArray.some(operation => imageOperations.has(operation))
        const hasGraphics = operators.fnArray.some(operation => operation === OPS.constructPath)
        await page.render({
          canvas: surface.canvas as never,
          canvasContext: surface.context as never,
          viewport,
          background: 'rgb(255,255,255)',
        }).promise
        const pixels = surface.context!.getImageData(0, 0, surface.canvas!.width, surface.canvas!.height).data
        let colored = 0
        let content = 0
        for (let index = 0; index < pixels.length; index += 4) {
          const low = Math.min(pixels[index], pixels[index + 1], pixels[index + 2])
          const high = Math.max(pixels[index], pixels[index + 1], pixels[index + 2])
          if (low < 240) content++
          if (pixels[index + 3] > 128 && high - low > 32 && low < 230) colored++
        }
        // Presence is observable; whether a bitmap is a photo, logo or scanned text
        // needs staff review before a separate image fee is allowed.
        pages.push({
          page: number,
          hasImage,
          hasGraphics,
          hasColor: colored >= Math.max(10, content * 0.002),
          imageReview: hasImage || hasGraphics,
        })
      } finally {
        factory.destroy(surface)
        page.cleanup()
      }
    }
    return { pages, engine: PRINT_ANALYSIS_ENGINE }
  } finally {
    signal?.removeEventListener('abort', abort)
    await task.destroy()
  }
}
