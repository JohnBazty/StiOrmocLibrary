import { PAPER_SIZE_PRESETS } from './paper-size-presets'

export function toMillimetres(value: number | string | null | undefined, unit?: string | null): number | null {
  if (value === null || value === undefined || value === '') return null
  const num = Number(value)
  if (!Number.isFinite(num) || num <= 0) return null
  if (unit === 'in') return num * 25.4
  if (unit === 'cm') return num * 10
  return num
}

export function paperOrientation(widthMm: number | null, heightMm: number | null): 'Portrait' | 'Landscape' | 'Square' | null {
  if (!widthMm || !heightMm) return null
  const ratio = widthMm / heightMm
  if (Math.abs(ratio - 1) < 0.03) return 'Square'
  return widthMm > heightMm ? 'Landscape' : 'Portrait'
}

export function computePaperBox(
  widthMm: number | null,
  heightMm: number | null,
  maxReferenceMm = 594,
  boxMax = 34,
  boxMin = 8,
): { w: number; h: number } | null {
  if (!widthMm || !heightMm) return null
  const ref = Math.max(maxReferenceMm, widthMm, heightMm, 1)
  let w = (widthMm / ref) * boxMax
  let h = (heightMm / ref) * boxMax
  const largest = Math.max(w, h)
  if (largest < boxMin) {
    const scale = boxMin / largest
    w *= scale
    h *= scale
  }
  w = Math.max(4, Math.min(boxMax, w))
  h = Math.max(4, Math.min(boxMax, h))
  return { w: Number(w.toFixed(1)), h: Number(h.toFixed(1)) }
}

export function PaperSizeIcon({
  name,
  width,
  height,
  unit = 'mm',
  maxReferenceMm = 594,
  size = 'sm',
  label,
}: {
  name?: string
  width: number | string | null | undefined
  height: number | string | null | undefined
  unit?: string | null
  maxReferenceMm?: number
  size?: 'sm' | 'lg'
  label?: string
}) {
  const preset = name ? PAPER_SIZE_PRESETS.find(item => item.name === name) : undefined
  const widthMm = toMillimetres(width, unit) ?? preset?.width ?? null
  const heightMm = toMillimetres(height, unit) ?? preset?.height ?? null
  const canvas = size === 'lg' ? 68 : 42
  const boxMax = size === 'lg' ? 54 : 32
  const boxMin = size === 'lg' ? 14 : 9
  const dims = computePaperBox(widthMm, heightMm, maxReferenceMm, boxMax, boxMin)

  if (!dims) {
    const fallbackW = size === 'lg' ? 30 : 18
    const fallbackH = size === 'lg' ? 40 : 24
    const x = (canvas - fallbackW) / 2
    const y = (canvas - fallbackH) / 2
    return (
      <span
        aria-hidden={!label}
        aria-label={label}
        className={`inline-flex shrink-0 items-center justify-center rounded-lg border border-[var(--sl-border)] bg-[var(--sl-bg-subtle)] ${
          size === 'lg' ? 'h-[68px] w-[68px]' : 'h-[42px] w-[42px]'
        }`}
      >
        <svg width={canvas} height={canvas} viewBox={`0 0 ${canvas} ${canvas}`} fill="none">
          <rect
            x={x}
            y={y}
            width={fallbackW}
            height={fallbackH}
            rx={2}
            stroke="currentColor"
            strokeOpacity="0.4"
            strokeWidth="1.4"
            strokeDasharray="3 2"
          />
          <text
            x={canvas / 2}
            y={canvas / 2 + 4}
            textAnchor="middle"
            fontSize={size === 'lg' ? 13 : 10}
            fontWeight="700"
            fill="currentColor"
            fillOpacity="0.45"
          >
            ?
          </text>
        </svg>
      </span>
    )
  }

  const x = Number(((canvas - dims.w) / 2).toFixed(1))
  const y = Number(((canvas - dims.h) / 2).toFixed(1))
  const fold = Math.max(3, Math.min(size === 'lg' ? 9 : 6, Math.min(dims.w, dims.h) * 0.28))
  const right = Number((x + dims.w).toFixed(1))
  const bottom = Number((y + dims.h).toFixed(1))
  const foldX = Number((right - fold).toFixed(1))
  const foldY = Number((y + fold).toFixed(1))

  const sheetPath = `M ${x} ${y} L ${foldX} ${y} L ${right} ${foldY} L ${right} ${bottom} L ${x} ${bottom} Z`
  const foldPath = `M ${foldX} ${y} L ${foldX} ${foldY} L ${right} ${foldY}`

  return (
    <span
      aria-hidden={!label}
      aria-label={label}
      className={`inline-flex shrink-0 items-center justify-center rounded-lg border border-[var(--sl-border)] bg-[var(--sl-bg-subtle)] ${
        size === 'lg' ? 'h-[68px] w-[68px]' : 'h-[42px] w-[42px]'
      }`}
    >
      <svg
        width={canvas}
        height={canvas}
        viewBox={`0 0 ${canvas} ${canvas}`}
        fill="none"
        data-paper-width={dims.w}
        data-paper-height={dims.h}
      >
        <path
          d={sheetPath}
          className="fill-[#0b5ea2]/15 stroke-[#0b5ea2] dark:fill-sky-400/20 dark:stroke-sky-300"
          strokeWidth="1.5"
          strokeLinejoin="round"
        />
        <path
          d={foldPath}
          className="stroke-[#0b5ea2]/70 dark:stroke-sky-300/80"
          strokeWidth="1.2"
          strokeLinejoin="round"
        />
      </svg>
    </span>
  )
}
