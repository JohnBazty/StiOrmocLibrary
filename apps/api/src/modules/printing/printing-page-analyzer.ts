import { existsSync } from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { GlobalWorkerOptions, getDocument, OPS } from 'pdfjs-dist/legacy/build/pdf.mjs'
import type { PageFinding } from './printing-phase-one.rules.ts'

export const PRINT_ANALYSIS_ENGINE = 'pdfjs-6.4.299-raster-v1'
const MAX_PDF_PAGES = 500
const MAX_IMAGE_SIZE = 16_000_000
const CANVAS_MAX_AREA_IN_BYTES = 32_000_000
const MAX_RENDER_DIMENSION = 512
const MAX_RENDER_SCALE = 0.5
const CONTENT_PIXEL_THRESHOLD = 240
const COLOR_ALPHA_THRESHOLD = 128
const COLOR_CHANNEL_DELTA = 32
const COLOR_MAX_LOW_CHANNEL = 230
const MIN_COLORED_PIXELS = 10
const COLORED_CONTENT_RATIO = 0.002

export type AnalysisStage =
  | 'init'
  | 'load'
  | 'page-dimensions'
  | 'operator-list'
  | 'canvas-create'
  | 'render'
  | 'pixel-scan'
  | 'aborted'

export type SerializedAnalysisError = {
  name: string
  message: string
  code?: string
  stage?: AnalysisStage
  page?: number
  stack?: string
}

export type PageAnalysisResult = {
  pages: Array<PageFinding & { hasGraphics: boolean }>
  engine: string
}

const IMAGE_OPERATIONS = new Set<number>([
  OPS.paintImageXObject,
  OPS.paintInlineImageXObject,
  OPS.paintImageMaskXObject,
  OPS.paintImageXObjectRepeat,
  OPS.paintImageMaskXObjectRepeat,
  OPS.paintInlineImageXObjectGroup,
  OPS.paintImageMaskXObjectGroup,
])

const requireFromHere = createRequire(import.meta.url)

let workerSrcConfigured = false

function ensurePdfWorkerConfigured(): void {
  if (workerSrcConfigured) return
  try {
    const workerPath = requireFromHere.resolve('pdfjs-dist/legacy/build/pdf.worker.mjs')
    GlobalWorkerOptions.workerSrc = pathToFileURL(workerPath).href
    workerSrcConfigured = true
  } catch {
    // Allow pdfjs-dist default resolution if resolve fails; real errors will be logged on load.
  }
}

function optionalAssetDir(distribution: string, folder: string): string | undefined {
  const fullPath = path.join(distribution, folder)
  if (!existsSync(fullPath)) return undefined
  return `${fullPath.replaceAll('\\', '/')}/`
}

function resolvePdfJsAssetOptions(): {
  standardFontDataUrl?: string
  cMapUrl?: string
  wasmUrl?: string
} {
  try {
    const distribution = path.dirname(requireFromHere.resolve('pdfjs-dist/package.json'))
    return {
      standardFontDataUrl: optionalAssetDir(distribution, 'standard_fonts'),
      cMapUrl: optionalAssetDir(distribution, 'cmaps'),
      wasmUrl: optionalAssetDir(distribution, 'wasm'),
    }
  } catch {
    return {}
  }
}

export class PrintPageAnalysisError extends Error {
  stage: AnalysisStage
  page?: number
  causeError?: unknown

  constructor(stage: AnalysisStage, causeError: unknown, page?: number) {
    const message = causeError instanceof Error ? causeError.message : String(causeError ?? 'Unknown PDF analysis error')
    super(message)
    this.name = causeError instanceof Error ? causeError.name : 'PrintPageAnalysisError'
    this.stage = stage
    this.page = page
    this.causeError = causeError
    if (causeError instanceof Error && causeError.stack) {
      this.stack = causeError.stack
    }
  }
}

export function serializeAnalysisError(error: unknown, fallbackStage?: AnalysisStage): SerializedAnalysisError {
  if (error instanceof PrintPageAnalysisError) {
    const code = typeof (error.causeError as { code?: unknown } | undefined)?.code === 'string'
      ? (error.causeError as { code: string }).code
      : undefined
    return {
      name: error.name || 'Error',
      message: error.message || 'Unknown PDF analysis error',
      ...(code ? { code } : {}),
      stage: error.stage,
      ...(error.page !== undefined ? { page: error.page } : {}),
      ...(error.stack ? { stack: error.stack } : {}),
    }
  }
  if (error instanceof Error) {
    const rawCode = (error as Error & { code?: unknown }).code
    const code = typeof rawCode === 'string' ? rawCode : undefined
    return {
      name: error.name || 'Error',
      message: error.message || 'Unknown error',
      ...(code ? { code } : {}),
      ...(fallbackStage ? { stage: fallbackStage } : {}),
      ...(error.stack ? { stack: error.stack } : {}),
    }
  }
  return {
    name: 'Error',
    message: String(error ?? 'Unknown error'),
    ...(fallbackStage ? { stage: fallbackStage } : {}),
  }
}

type CanvasSurface = {
  canvas: { width: number; height: number }
  context: {
    getImageData(x: number, y: number, width: number, height: number): { data: Uint8ClampedArray }
  }
}

type CanvasFactory = {
  create(width: number, height: number): CanvasSurface
  destroy(surface: unknown): void
}

function throwIfAborted(signal?: AbortSignal): void {
  if (signal?.aborted) {
    throw new PrintPageAnalysisError('aborted', new Error('PDF page analysis aborted'))
  }
}

export async function runPrintPageAnalysis(
  contents: Uint8Array,
  options: { signal?: AbortSignal } = {},
): Promise<PageAnalysisResult> {
  const { signal } = options
  throwIfAborted(signal)

  ensurePdfWorkerConfigured()
  const assets = resolvePdfJsAssetOptions()

  let stage: AnalysisStage = 'load'
  let currentPage: number | undefined

  const task = getDocument({
    data: new Uint8Array(contents),
    useSystemFonts: false,
    disableFontFace: true,
    verbosity: 0,
    maxImageSize: MAX_IMAGE_SIZE,
    canvasMaxAreaInBytes: CANVAS_MAX_AREA_IN_BYTES,
    stopAtErrors: false,
    cMapPacked: true,
    useWorkerFetch: false,
    ...assets,
  })

  const onAbort = () => {
    void task.destroy().catch(() => undefined)
  }
  signal?.addEventListener('abort', onAbort, { once: true })

  try {
    const document = await task.promise
    if (document.numPages < 1 || document.numPages > MAX_PDF_PAGES) {
      throw new Error(`Page count ${document.numPages} outside allowed range 1-${MAX_PDF_PAGES}`)
    }

    const factory = document.canvasFactory as CanvasFactory
    const pages: Array<PageFinding & { hasGraphics: boolean }> = []

    for (let number = 1; number <= document.numPages; number++) {
      throwIfAborted(signal)
      currentPage = number
      stage = 'page-dimensions'

      const page = await document.getPage(number)
      const original = page.getViewport({ scale: 1 })
      const scale = Math.min(MAX_RENDER_SCALE, MAX_RENDER_DIMENSION / Math.max(original.width, original.height))
      if (!Number.isFinite(scale) || scale <= 0) {
        page.cleanup()
        throw new Error('Invalid page dimensions')
      }

      const viewport = page.getViewport({ scale })
      let surface: CanvasSurface | null = null

      try {
        stage = 'operator-list'
        const operators = await page.getOperatorList()
        const hasImage = operators.fnArray.some(operation => IMAGE_OPERATIONS.has(operation))
        const hasGraphics = operators.fnArray.some(operation => operation === OPS.constructPath)

        throwIfAborted(signal)
        stage = 'canvas-create'
        surface = factory.create(
          Math.max(1, Math.ceil(viewport.width)),
          Math.max(1, Math.ceil(viewport.height)),
        )

        stage = 'render'
        await page.render({
          canvas: surface.canvas as never,
          canvasContext: surface.context as never,
          viewport,
          background: 'rgb(255,255,255)',
        }).promise

        stage = 'pixel-scan'
        const pixels = surface.context.getImageData(0, 0, surface.canvas.width, surface.canvas.height).data
        let colored = 0
        let content = 0
        for (let index = 0; index < pixels.length; index += 4) {
          const low = Math.min(pixels[index], pixels[index + 1], pixels[index + 2])
          const high = Math.max(pixels[index], pixels[index + 1], pixels[index + 2])
          if (low < CONTENT_PIXEL_THRESHOLD) content++
          if (
            pixels[index + 3] > COLOR_ALPHA_THRESHOLD &&
            high - low > COLOR_CHANNEL_DELTA &&
            low < COLOR_MAX_LOW_CHANNEL
          ) {
            colored++
          }
        }

        // Presence is observable; whether a bitmap is a photo, logo or scanned text
        // needs staff review before a separate image fee is allowed.
        pages.push({
          page: number,
          hasImage,
          hasGraphics,
          hasColor: colored >= Math.max(MIN_COLORED_PIXELS, content * COLORED_CONTENT_RATIO),
          imageReview: hasImage || hasGraphics,
        })
      } finally {
        if (surface) factory.destroy(surface)
        page.cleanup()
      }
    }

    return { pages, engine: PRINT_ANALYSIS_ENGINE }
  } catch (error) {
    if (error instanceof PrintPageAnalysisError) throw error
    throw new PrintPageAnalysisError(stage, error, currentPage)
  } finally {
    signal?.removeEventListener('abort', onAbort)
    await task.destroy().catch(() => undefined)
  }
}
