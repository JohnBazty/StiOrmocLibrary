export interface OfflineCirculationItem {
  requestId: string
  mode: 'TakeHome' | 'InLibrary'
  borrowerLabel: string
  borrowerPayload?: string
  schoolId?: string
  barcode: string
  queuedAt: string
  status: 'pending' | 'failed'
  lastError?: string
}

const STORAGE_KEY = 'sti_smartlib_offline_circulation_v1'
const CHANGE_EVENT = 'sti-smartlib-offline-queue-changed'

function readRaw(): OfflineCirculationItem[] {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY)
    if (!raw) return []
    const parsed = JSON.parse(raw)
    return Array.isArray(parsed) ? parsed : []
  } catch {
    return []
  }
}

function writeRaw(items: OfflineCirculationItem[]) {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(items))
    window.dispatchEvent(new CustomEvent(CHANGE_EVENT))
  } catch {
    /* Storage quota or private mode; leave in-memory callers unaffected. */
  }
}

export function listOfflineTransactions(): OfflineCirculationItem[] {
  return readRaw()
}

export function enqueueOfflineTransaction(
  entry: Omit<OfflineCirculationItem, 'queuedAt' | 'status'>,
): OfflineCirculationItem {
  const current = readRaw()
  const existing = current.find((item) => item.requestId === entry.requestId)
  if (existing) return existing
  const created: OfflineCirculationItem = {
    ...entry,
    queuedAt: new Date().toISOString(),
    status: 'pending',
  }
  writeRaw([...current, created])
  return created
}

export function removeOfflineTransaction(requestId: string) {
  const next = readRaw().filter((item) => item.requestId !== requestId)
  writeRaw(next)
}

export function subscribeOfflineQueue(listener: () => void) {
  window.addEventListener(CHANGE_EVENT, listener)
  window.addEventListener('storage', listener)
  return () => {
    window.removeEventListener(CHANGE_EVENT, listener)
    window.removeEventListener('storage', listener)
  }
}

export async function syncOfflineTransactions(
  submit: (item: OfflineCirculationItem) => Promise<void>,
): Promise<{ synced: number; failed: number; remaining: number }> {
  const items = readRaw()
  if (!items.length) return { synced: 0, failed: 0, remaining: 0 }

  let synced = 0
  let failed = 0
  const remainingItems: OfflineCirculationItem[] = []

  for (const item of items) {
    try {
      await submit(item)
      synced += 1
    } catch (reason) {
      failed += 1
      remainingItems.push({
        ...item,
        status: 'failed',
        lastError: reason instanceof Error ? reason.message : 'Sync failed; retry when online.',
      })
    }
  }

  writeRaw(remainingItems)
  return { synced, failed, remaining: remainingItems.length }
}
