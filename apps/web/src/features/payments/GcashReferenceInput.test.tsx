import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { useState } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { GcashReferenceInput } from './GcashReferenceInput'

afterEach(cleanup)

function Harness({
  onCheck,
  onStatusChange,
}: {
  onCheck?: (ref: string) => Promise<{ valid: boolean; reference: string; available: boolean; status: 'Available' | 'Pending' | 'Recorded'; message: string }>
  onStatusChange?: (status: 'idle' | 'checking' | 'available' | 'duplicate' | 'invalid') => void
}) {
  const [value, setValue] = useState('')
  return (
    <GcashReferenceInput
      value={value}
      onChange={setValue}
      checkReference={onCheck}
      onAvailabilityChange={onStatusChange}
    />
  )
}

describe('GcashReferenceInput', () => {
  it('formats 13 digits visually in 4-3-6 groups while storing clean digits and extracting from pasted SMS', async () => {
    const check = vi.fn().mockResolvedValue({
      valid: true,
      reference: '0012345678901',
      available: true,
      status: 'Available',
      message: 'Reference number is available.',
    })
    render(<Harness onCheck={check} />)

    const input = screen.getByLabelText(/GCash reference number/i) as HTMLInputElement
    fireEvent.change(input, { target: { value: 'You sent PHP 35.00. Ref No. 0012 345 678901.' } })

    expect(input.value).toBe('0012 345 678901')
    expect(screen.getByText('13 / 13 digits')).toBeTruthy()

    await waitFor(() => expect(check).toHaveBeenCalledWith('0012345678901'))
    expect(await screen.findByText(/Reference number is available/i)).toBeTruthy()
  })

  it('shows inline error when reference is already used (Gate 3 proactive validation)', async () => {
    const check = vi.fn().mockResolvedValue({
      valid: true,
      reference: '9999888777666',
      available: false,
      status: 'Recorded',
      message: 'This 13-digit GCash reference number is already recorded on an issued payment.',
    })
    const statuses: string[] = []
    render(<Harness onCheck={check} onStatusChange={s => statuses.push(s)} />)

    const input = screen.getByLabelText(/GCash reference number/i)
    fireEvent.change(input, { target: { value: '9999888777666' } })

    const alert = await screen.findByRole('alert')
    expect(alert.textContent).toMatch(/already recorded/i)
    expect(input.getAttribute('aria-invalid')).toBe('true')
    expect(statuses).toContain('duplicate')
  })

  it('shows inline error on blur when fewer than 13 digits are entered', () => {
    render(<Harness />)
    const input = screen.getByLabelText(/GCash reference number/i)
    fireEvent.change(input, { target: { value: '001234' } })
    fireEvent.blur(input)

    expect(screen.getByText('6 / 13 digits')).toBeTruthy()
    expect(screen.getByRole('alert').textContent).toMatch(/13 digits/i)
    expect(input.getAttribute('aria-invalid')).toBe('true')
  })

  it('ignores a check for digits the user has since removed', async () => {
    const duplicate = {
      valid: true,
      reference: '0012345678901',
      available: false,
      status: 'Recorded' as const,
      message: 'This reference is already recorded.',
    }
    let completeCheck!: (result: typeof duplicate) => void
    const check = vi.fn(() => new Promise<typeof duplicate>(resolve => { completeCheck = resolve }))
    render(<Harness onCheck={check} />)

    const input = screen.getByLabelText(/GCash reference number/i)
    fireEvent.change(input, { target: { value: duplicate.reference } })
    await waitFor(() => expect(check).toHaveBeenCalledOnce())
    fireEvent.change(input, { target: { value: '001234' } })
    fireEvent.blur(input)
    await act(async () => completeCheck(duplicate))

    expect(screen.getByRole('alert').textContent).toMatch(/Enter all 13 digits/)
    expect(screen.queryByText(duplicate.message)).toBeNull()
  })
})
