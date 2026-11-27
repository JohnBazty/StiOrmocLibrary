import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  enqueueOfflineTransaction,
  listOfflineTransactions,
  syncOfflineTransactions,
} from './offline-circulation-queue'

describe('offline-circulation-queue', () => {
  beforeEach(() => {
    window.localStorage.clear()
  })

  it('queues offline checkouts idempotently and replays in FIFO order preserving requestId', async () => {
    enqueueOfflineTransaction({
      requestId: 'req-001',
      mode: 'TakeHome',
      borrowerLabel: 'Juan Dela Cruz',
      schoolId: '02000123456',
      barcode: 'STIORMOC2026000001',
    })
    // Duplicate requestId should not duplicate queue entry
    enqueueOfflineTransaction({
      requestId: 'req-001',
      mode: 'TakeHome',
      borrowerLabel: 'Juan Dela Cruz',
      schoolId: '02000123456',
      barcode: 'STIORMOC2026000001',
    })
    enqueueOfflineTransaction({
      requestId: 'req-002',
      mode: 'InLibrary',
      borrowerLabel: 'Maria Clara',
      schoolId: '02000654321',
      barcode: 'STIORMOC2026000002',
    })

    expect(listOfflineTransactions()).toHaveLength(2)

    const order: string[] = []
    const submit = vi.fn(async (item) => {
      order.push(item.requestId)
      if (item.requestId === 'req-002') throw new Error('Copy already borrowed')
    })

    const result = await syncOfflineTransactions(submit)
    expect(order).toEqual(['req-001', 'req-002'])
    expect(result).toEqual({ synced: 1, failed: 1, remaining: 1 })
    expect(listOfflineTransactions()[0].requestId).toBe('req-002')
    expect(listOfflineTransactions()[0].lastError).toBe('Copy already borrowed')
  })
})
