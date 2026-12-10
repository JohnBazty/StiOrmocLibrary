import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, expect, it } from 'vitest'
import { computePaperBox, paperOrientation, PaperSizeIcon, toMillimetres } from './PaperSizeIcon'

afterEach(cleanup)

it('scales larger paper sizes proportionally larger than smaller ones', () => {
  const a2 = computePaperBox(420, 594, 594)!
  const a4 = computePaperBox(210, 297, 594)!
  expect(a2.w).toBeGreaterThan(a4.w)
  expect(a2.h).toBeGreaterThan(a4.h)
  expect(a2.h).toBeGreaterThan(a2.w)
})

it('converts inches to millimetres and distinguishes Legal from Letter', () => {
  const legalW = toMillimetres(8.5, 'in')!
  const legalH = toMillimetres(14, 'in')!
  const letterH = toMillimetres(11, 'in')!
  expect(legalH).toBeGreaterThan(letterH)
  expect(paperOrientation(legalW, legalH)).toBe('Portrait')
  expect(paperOrientation(297, 210)).toBe('Landscape')
  expect(paperOrientation(100, 100)).toBe('Square')
})

it('renders a live SVG sheet for valid dimensions and a placeholder when blank', () => {
  const { rerender } = render(<PaperSizeIcon width="210" height="297" label="A4 icon" />)
  const svg = screen.getByLabelText('A4 icon').querySelector('svg')!
  expect(Number(svg.getAttribute('data-paper-height'))).toBeGreaterThan(Number(svg.getAttribute('data-paper-width')))

  rerender(<PaperSizeIcon width="" height="" label="Blank icon" />)
  expect(screen.getByLabelText('Blank icon').textContent).toContain('?')
})
