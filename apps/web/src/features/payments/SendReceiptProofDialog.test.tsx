import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { SendReceiptProofDialog } from './SendReceiptProofDialog'

const deliveryApi = vi.hoisted(() => ({
  capabilities: vi.fn(),
  listForReceipt: vi.fn(),
  send: vi.fn(),
}))

vi.mock('./payments-api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./payments-api')>()
  return { ...actual, receiptDeliveryApi: deliveryApi }
})

describe('SendReceiptProofDialog', () => {
  it('proactively disables School Email when unconfigured and submits InApp proof receipt', async () => {
    deliveryApi.capabilities.mockResolvedValue({ emailConfigured: false })
    deliveryApi.listForReceipt.mockResolvedValue([])
    deliveryApi.send.mockResolvedValue({ deliveryId: 'del-1', emailStatus: 'NotRequested' })
    const onSent = vi.fn()

    render(
      <SendReceiptProofDialog
        receiptKind="Printing"
        receiptId={501}
        recipientName="Student One"
        recipientSchoolId="02000123456"
        recordNumber="PG-20261208-000501"
        amountCentavos={2500}
        gcashReference="1112223334445"
        onClose={vi.fn()}
        onSent={onSent}
      />,
    )

    expect(await screen.findByText(/School email delivery is not configured/i)).toBeTruthy()
    const emailToggle = screen.getByLabelText(/Also send to school email/i) as HTMLInputElement
    expect(emailToggle.disabled).toBe(true)

    fireEvent.change(screen.getByLabelText(/Message to borrower/i), { target: { value: 'Verified in library GCash app.' } })
    fireEvent.click(screen.getByRole('button', { name: 'Send proof receipt' }))

    await waitFor(() =>
      expect(deliveryApi.send).toHaveBeenCalledWith(
        expect.objectContaining({
          receiptKind: 'Printing',
          receiptId: 501,
          deliveryChannel: 'InApp',
          note: 'Verified in library GCash app.',
        }),
      ),
    )
    expect(onSent).toHaveBeenCalledTimes(1)
  })
})

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})
