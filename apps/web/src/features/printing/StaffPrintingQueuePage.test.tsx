import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { gcashApi } from '../payments/payments-api'
import { printingApi } from './printing-api'
import { StaffPrintingQueuePage } from './StaffPrintingQueuePage'

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

describe('StaffPrintingQueuePage', () => {
  it('renders a Vaadin ResponsiveTable with inline Review GCash action and semantic error banner', async () => {
    vi.spyOn(printingApi, 'queue').mockResolvedValue({
      rows: [
        {
          request_id: 101,
          full_name: 'Juan Dela Cruz',
          school_id: '02000111111',
          file_name: 'capstone.pdf',
          number_of_copies: 1,
          print_type: 'Monochrome',
          paper_size: 'A4',
          page_count: 10,
          total_sheets: 10,
          calculated_cost: 35,
          payment_status: 'Unpaid',
          job_status: 'Pending',
          created_at: '2026-12-08T00:00:00Z',
          pending_gcash_submission_id: '00000000-0000-4000-8000-000000000099',
        },
      ],
      pagination: { page: 1, limit: 20, total: 1, total_pages: 1 },
    })
    vi.spyOn(gcashApi, 'listAdminQueue').mockResolvedValue({
      items: [],
      pagination: { page: 1, limit: 25, total: 0 },
    })

    render(<StaffPrintingQueuePage />)

    expect(await screen.findByRole('table')).toBeTruthy()
    expect(screen.getByText(/GCash awaiting review/i)).toBeTruthy()
    const reviewBtn = screen.getByRole('button', { name: /Review GCash/i })
    fireEvent.click(reviewBtn)
    expect(await screen.findByText(/Review Printing GCash receipt/i)).toBeTruthy()
  })

  it('uses semantic NoticeBanner (role="alert") instead of yellow error alert on load failure', async () => {
    vi.spyOn(printingApi, 'queue').mockRejectedValue(new Error('Queue offline'))
    render(<StaffPrintingQueuePage />)
    const alert = await screen.findByRole('alert')
    expect(alert.textContent).toMatch(/Queue offline/i)
    expect(alert.className).not.toMatch(/#FFF200/)
  })
})
