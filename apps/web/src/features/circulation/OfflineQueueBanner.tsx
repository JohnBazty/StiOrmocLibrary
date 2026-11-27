import { CloudOff, RefreshCw, Trash2, Wifi } from 'lucide-react'
import { useCallback, useEffect, useState } from 'react'
import { Button } from '../../components/ui'
import { deskCirculationApi } from './desk-circulation-api'
import {
  listOfflineTransactions,
  removeOfflineTransaction,
  subscribeOfflineQueue,
  syncOfflineTransactions,
  type OfflineCirculationItem,
} from './offline-circulation-queue'

export function OfflineQueueBanner({ onSynced }: { onSynced?: () => void }) {
  const [online, setOnline] = useState(() => (typeof navigator === 'undefined' ? true : navigator.onLine))
  const [items, setItems] = useState<OfflineCirculationItem[]>(() => listOfflineTransactions())
  const [syncing, setSyncing] = useState(false)
  const [statusMessage, setStatusMessage] = useState('')

  const runSync = useCallback(async () => {
    if (syncing || !listOfflineTransactions().length) return
    setSyncing(true)
    setStatusMessage('')
    try {
      const result = await syncOfflineTransactions(async (item) => {
        if (item.borrowerPayload) {
          await deskCirculationApi.checkout(item.borrowerPayload, item.barcode, item.mode, item.requestId)
        } else if (item.schoolId) {
          await deskCirculationApi.manualCheckout(item.schoolId, item.barcode, item.mode, item.requestId)
        } else {
          throw new Error('Missing borrower identifier for queued transaction.')
        }
      })
      setItems(listOfflineTransactions())
      if (result.synced > 0) {
        onSynced?.()
        setStatusMessage(
          `Synced ${result.synced} queued ${result.synced === 1 ? 'transaction' : 'transactions'}${result.failed ? `; ${result.failed} need review.` : '.'}`,
        )
      } else if (result.failed > 0) {
        setStatusMessage(`${result.failed} queued ${result.failed === 1 ? 'transaction' : 'transactions'} could not sync yet.`)
      }
    } finally {
      setSyncing(false)
    }
  }, [syncing, onSynced])

  useEffect(() => {
    const refresh = () => setItems(listOfflineTransactions())
    const unsub = subscribeOfflineQueue(refresh)
    const onOnline = () => {
      setOnline(true)
      void runSync()
    }
    const onOffline = () => setOnline(false)
    window.addEventListener('online', onOnline)
    window.addEventListener('offline', onOffline)
    return () => {
      unsub()
      window.removeEventListener('online', onOnline)
      window.removeEventListener('offline', onOffline)
    }
  }, [runSync])

  if (online && items.length === 0 && !statusMessage) return null

  return (
    <div
      role="status"
      className={`mb-4 space-y-2 rounded-xl border p-3.5 text-xs ${
        !online
          ? 'border-amber-300 bg-amber-50 text-amber-950 dark:border-amber-800 dark:bg-amber-950/35 dark:text-amber-100'
          : 'border-[#0b5ea2]/25 bg-[#f0f7ff] text-[#132a3f] dark:border-sky-700/50 dark:bg-sky-950/30 dark:text-sky-100'
      }`}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="flex items-center gap-2 font-bold">
          {!online ? <CloudOff size={15} aria-hidden="true" /> : <Wifi size={15} aria-hidden="true" />}
          {!online
            ? 'Offline mode active — desk checkouts will be queued locally and synced automatically when reconnected.'
            : items.length > 0
              ? `${items.length} queued offline ${items.length === 1 ? 'transaction' : 'transactions'} waiting to sync`
              : statusMessage}
        </p>
        {online && items.length > 0 ? (
          <Button size="sm" variant="secondary" disabled={syncing} onClick={() => void runSync()}>
            <RefreshCw size={13} className={syncing ? 'animate-spin' : ''} /> {syncing ? 'Syncing…' : 'Sync now'}
          </Button>
        ) : null}
      </div>
      {statusMessage && items.length > 0 ? <p className="font-medium">{statusMessage}</p> : null}
      {items.length > 0 ? (
        <ul className="space-y-1.5 pt-1">
          {items.map((item) => (
            <li
              key={item.requestId}
              className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-black/10 bg-white/80 px-2.5 py-1.5 dark:border-white/10 dark:bg-slate-900/60"
            >
              <span>
                <strong>{item.borrowerLabel}</strong> · Copy <code>{item.barcode}</code> ({item.mode})
                {item.lastError ? <span className="ml-2 text-red-700 dark:text-red-300">{item.lastError}</span> : null}
              </span>
              <button
                type="button"
                aria-label={`Discard queued checkout ${item.barcode}`}
                onClick={() => removeOfflineTransaction(item.requestId)}
                className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] font-semibold text-red-700 hover:bg-red-50 dark:text-red-300 dark:hover:bg-red-950/40"
              >
                <Trash2 size={12} aria-hidden="true" /> Discard
              </button>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  )
}
