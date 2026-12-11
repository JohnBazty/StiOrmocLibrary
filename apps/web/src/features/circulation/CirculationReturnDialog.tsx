import { ArrowLeft, BookOpen, CheckCircle2, LoaderCircle, RefreshCw, X } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { RequiredMark, Button } from '../../components/ui'
import { deskCirculationApi, type ReturnCopyResult, type ReturnPreview } from './desk-circulation-api'
import { useConfirmSave } from '../../components/ConfirmSaveDialog'
import { copyConditionsApi, type CopyCondition } from '../inventory/copy-conditions-api'
import { OverdueFineBreakdownCard } from '../fines/OverdueFineBreakdownCard'
import { formatManilaDateTime, formatPhp, normalizeFineBreakdown, type OverdueFineBreakdown } from '../fines/fine-breakdown-types'

const FALLBACK_RETURN_CONDITIONS: CopyCondition[] = [
  { conditionId: 0, name: 'Good', behavesAs: 'Good', description: null, isBase: true, isActive: true, sortOrder: 1, copies: 0, updatedAt: '' },
  { conditionId: 0, name: 'Fair', behavesAs: 'Fair', description: null, isBase: true, isActive: true, sortOrder: 2, copies: 0, updatedAt: '' },
  { conditionId: 0, name: 'For Repair', behavesAs: 'For Repair', description: null, isBase: true, isActive: true, sortOrder: 3, copies: 0, updatedAt: '' },
  { conditionId: 0, name: 'Damaged', behavesAs: 'Damaged', description: null, isBase: true, isActive: true, sortOrder: 4, copies: 0, updatedAt: '' },
]

export function CirculationReturnDialog({ barcode, onClose, onReturned, expectedLoan, portalRoot }: {
  portalRoot?:HTMLElement
  expectedLoan?:{id:number;kind:'TakeHome'|'InLibrary'}
  barcode: string; onClose: () => void; onReturned: (message: string) => void
}) {
  const [preview, setPreview] = useState<ReturnPreview | null>(null)
  const [finalized, setFinalized] = useState<{ result: ReturnCopyResult; message: string; breakdown: OverdueFineBreakdown | null } | null>(null)
  const [staleError, setStaleError] = useState(false)
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [attempt, setAttempt] = useState(0)
  const [assessment, setAssessment] = useState(false)
  const { ask, dialog: confirmSave } = useConfirmSave()
  const [condition, setCondition] = useState('')
  const [conditions, setConditions] = useState<CopyCondition[]>(FALLBACK_RETURN_CONDITIONS)
  const [note, setNote] = useState('')
  const dialog = useRef<HTMLDivElement>(null)
  const saving = useRef(false)
  const key = useRef(crypto.randomUUID())
  const close = useRef(onClose)
  close.current = onClose
  const finalizedRef = useRef(finalized)
  finalizedRef.current = finalized
  const onReturnedRef = useRef(onReturned)
  onReturnedRef.current = onReturned

  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null
    const overflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    dialog.current?.focus()
    const keydown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault()
        if (saving.current) return
        if (finalizedRef.current) onReturnedRef.current(finalizedRef.current.message)
        else close.current()
      }
      if (event.key !== 'Tab') return
      const controls = [...(dialog.current?.querySelectorAll<HTMLElement>('button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled])') ?? [])]
      if (!controls.length) { event.preventDefault(); return }
      if (event.shiftKey && (document.activeElement === controls[0] || document.activeElement === dialog.current)) {
        event.preventDefault(); controls.at(-1)?.focus()
      } else if (!event.shiftKey && (document.activeElement === controls.at(-1) || document.activeElement === dialog.current)) {
        event.preventDefault(); controls[0].focus()
      }
    }
    document.addEventListener('keydown', keydown)
    return () => { document.body.style.overflow = overflow; document.removeEventListener('keydown', keydown); if (previous?.isConnected) previous.focus() }
  }, [])

  useEffect(() => {
    let active = true
    setLoading(true); setError(''); setStaleError(false); setPreview(null)
    deskCirculationApi.returnPreview(barcode).then(result => {
      if(expectedLoan&&(result.id!==expectedLoan.id||result.kind!==expectedLoan.kind))throw new Error('This copy no longer matches the selected loan. Refresh the active loans.');
      if (active) { setPreview(result); key.current = crypto.randomUUID() }
    }).catch(reason => { if (active) setError(reason instanceof Error ? reason.message : 'This loan could not be found.') })
      .finally(() => { if (active) setLoading(false) })
    return () => { active = false }
  }, [barcode, attempt, expectedLoan?.id, expectedLoan?.kind])

  useEffect(() => {
    let active = true
    copyConditionsApi.list()
      .then((list) => {
        if (!active) return
        const usable = list.filter((item) => item.isActive && item.behavesAs !== 'Lost')
        if (usable.length) setConditions(usable)
      })
      .catch(() => undefined)
    return () => { active = false }
  }, [])

  const selectedCondition = conditions.find((item) => item.name === condition) ?? null
  const requiresNote = selectedCondition ? selectedCondition.behavesAs === 'Damaged' : condition === 'Damaged'

  async function confirm() {
    if (!preview || saving.current || loading || finalized) return
    saving.current = true; setBusy(true); setError(''); setStaleError(false)
    try {
      const sentCondition = assessment ? (selectedCondition?.behavesAs ?? condition) : ''
      const sentDetailId = assessment && selectedCondition && !selectedCondition.isBase && selectedCondition.conditionId > 0
        ? selectedCondition.conditionId
        : undefined
      const result = sentDetailId !== undefined
        ? await deskCirculationApi.returnCopy(preview, key.current, sentCondition, assessment ? note : '', sentDetailId)
        : await deskCirculationApi.returnCopy(preview, key.current, sentCondition, assessment ? note : '')
      const message = `${result.title} returned.${result.damageCaseId ? ` Damage case #${result.damageCaseId} opened; the copy is held for review.` : result.assessmentNeeded ? ' Condition assessment is required; this copy is unavailable.' : ''}`
      const finalizedBreakdown = normalizeFineBreakdown(result.fineBreakdown ?? result.fineSummary)
      if (finalizedBreakdown || result.returnedAt) {
        setFinalized({ result, message, breakdown: finalizedBreakdown })
      } else {
        onReturned(message)
      }
    } catch (reason) {
      const errObj = reason as Error & { code?: string; status?: number }
      const message = reason instanceof Error ? reason.message : 'Return could not be saved. Please retry.'
      const isStale =
        errObj?.code === 'DESK_RETURN_FINE_CHANGED' ||
        errObj?.code === 'DESK_RETURN_STALE' ||
        errObj?.status === 409 ||
        /changed|stale|reload.*preview/i.test(message)
      setStaleError(isStale)
      setError(message)
    } finally { saving.current = false; setBusy(false) }
  }

  const previewBreakdown = preview ? normalizeFineBreakdown(preview.finePreview ?? preview.fineBreakdown) : null

  return createPortal(<div className="fixed inset-0 z-[120] flex items-center justify-center bg-[#0b5ea2]/60 p-3 backdrop-blur-sm sm:p-6">
    <div ref={dialog} role="dialog" aria-modal="true" aria-labelledby="return-review-heading" aria-describedby="return-review-help" tabIndex={-1} className="flex max-h-[92dvh] w-full max-w-xl flex-col overflow-hidden rounded-3xl bg-white text-[#0b5ea2] shadow-2xl outline-none dark:bg-[#001a4d] dark:text-white">
      <header className="flex items-center justify-between border-b border-[#0b5ea2]/10 p-5 dark:border-white/15">
        <div>
          <p className="text-[10px] font-bold uppercase tracking-[.18em] opacity-60">Book return</p>
          <h2 id="return-review-heading" className="mt-1 text-2xl font-bold">
            {finalized ? 'Return recorded' : 'Review & return'}
          </h2>
        </div>
        <button type="button" onClick={finalized ? () => onReturned(finalized.message) : onClose} disabled={busy} aria-label="Close return" className="rounded-xl p-2 hover:bg-[#0b5ea2]/5 disabled:opacity-40 dark:hover:bg-white/10"><X size={21} /></button>
      </header>
      <div className="space-y-4 overflow-y-auto p-5">
        <p id="return-review-help" className="text-sm opacity-75">
          {finalized
            ? 'Finalized using the server-recorded return timestamp.'
            : 'Match this barcode to the book in your hand, inspect the estimated fine calculation, then confirm its return.'}
        </p>
        <p className="break-all rounded-xl bg-[#0b5ea2]/5 p-3 font-mono text-sm font-bold dark:bg-white/10">{barcode}</p>
        {loading ? <p role="status" className="flex items-center gap-2 py-6 text-sm"><LoaderCircle className="animate-spin" size={18} /> Finding the borrower…</p> : null}
        {error ? (
          <div role="alert" className="auth-error space-y-2 rounded-xl p-3 text-sm">
            <p>{error}</p>
            {staleError && preview ? (
              <Button type="button" size="sm" variant="secondary" disabled={busy || loading} onClick={() => setAttempt(value => value + 1)}>
                <RefreshCw size={14} /> Reload preview
              </Button>
            ) : null}
          </div>
        ) : null}
        {!loading && !preview ? <Button variant="secondary" onClick={() => setAttempt(value => value + 1)}>Try lookup again</Button> : null}
        {finalized && preview ? (
          <div className="space-y-4">
            <div className="rounded-2xl border border-emerald-500/30 bg-emerald-500/10 p-4 text-sm text-emerald-950 dark:text-emerald-100">
              <p className="font-bold">{finalized.message}</p>
              {finalized.result.returnedAt ? (
                <p className="mt-1 text-xs">
                  Recorded return time: <strong>{formatManilaDateTime(finalized.result.returnedAt)}</strong>
                </p>
              ) : null}
              {typeof finalized.result.fineAmount === 'number' ? (
                <p className="mt-1 text-xs">
                  Finalized fine amount: <strong>{formatPhp(finalized.result.fineAmount)}</strong>
                </p>
              ) : null}
            </div>
            <OverdueFineBreakdownCard
              breakdown={finalized.breakdown}
              mode="finalized"
              dueAt={preview.dueAt}
              evaluatedAt={finalized.result.returnedAt ?? null}
              emptyMessage={preview.kind === 'InLibrary' ? 'In-library uses do not accrue take-home overdue fines.' : 'Return completed with no overdue fine balance recorded.'}
              compact
            />
          </div>
        ) : preview ? <>
          <div className="rounded-2xl border border-[#0b5ea2]/15 p-4 dark:border-white/15">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-start gap-3 min-w-0">
                <BookOpen className="mt-1 shrink-0" size={21} />
                <div className="min-w-0">
                  <h3 className="break-words text-lg font-bold">{preview.title}</h3>
                  <p className="mt-1 text-xs opacity-65">
                    {preview.kind === 'InLibrary' ? 'In-library use' : 'Take-home loan'} · {preview.status}
                  </p>
                </div>
              </div>
              <Button
                type="button"
                size="sm"
                variant="ghost"
                disabled={busy || loading}
                onClick={() => setAttempt(value => value + 1)}
              >
                <RefreshCw size={14} /> Refresh preview
              </Button>
            </div>
            <dl className="mt-4 grid gap-3 text-sm sm:grid-cols-3">
              <div><dt className="text-xs opacity-60">Borrower</dt><dd className="font-semibold">{preview.borrower.name} · {preview.borrower.schoolId}</dd></div>
              <div><dt className="text-xs opacity-60">Due / hand-back</dt><dd>{formatManilaDateTime(preview.dueAt)}</dd></div>
              <div><dt className="text-xs opacity-60">Recorded condition</dt><dd>{preview.condition}</dd></div>
            </dl>
          </div>
          <OverdueFineBreakdownCard
            breakdown={previewBreakdown}
            mode="estimated"
            dueAt={preview.dueAt}
            evaluatedAt={preview.proposedReturnAt ?? preview.previewGeneratedAt ?? null}
            emptyMessage={preview.kind === 'InLibrary' ? 'In-library uses do not accrue take-home overdue fines.' : 'Detailed estimated fine calculation will appear once returned by the server.'}
            compact
          />
          <label className="flex items-center gap-3 text-sm"><input type="checkbox" checked={assessment} disabled={busy} onChange={event => { setAssessment(event.target.checked); key.current = crypto.randomUUID() }} className="h-4 w-4 accent-[#0b5ea2]" />Record damage or a condition change</label>
          {assessment ? <div className="space-y-3 rounded-xl border border-[#0b5ea2]/15 p-4 dark:border-white/15"><label className="block text-sm font-semibold">Condition<RequiredMark /><select aria-required="true" value={condition} disabled={busy} onChange={event => { setCondition(event.target.value); key.current = crypto.randomUUID() }} className="mt-2 w-full rounded-xl border border-[#0b5ea2]/20 bg-white p-3 text-[#0b5ea2]"><option value="">Choose condition</option>{conditions.map((item) => <option key={item.conditionId || item.name} value={item.name}>{item.isBase ? item.name : `${item.name} (${item.behavesAs})`}</option>)}</select></label><label className="block text-sm font-semibold">Assessment note{requiresNote ? <RequiredMark /> : null}{requiresNote ? <span className="ml-2 text-xs font-normal opacity-65">Required for damage</span> : null}<input aria-required={requiresNote} value={note} maxLength={500} placeholder="Describe the condition" disabled={busy} onChange={event => { setNote(event.target.value); key.current = crypto.randomUUID() }} className="mt-2 w-full rounded-xl border border-[#0b5ea2]/20 bg-white p-3 text-[#0b5ea2]" /></label></div> : null}
          <p className="text-xs opacity-65">Opening or closing this preview does not record a return or assess a fine. Final amounts use the server timestamp when confirmed.</p>
        </> : null}
      </div>
      <footer className="flex flex-col-reverse gap-2 border-t border-[#0b5ea2]/10 p-4 sm:flex-row sm:justify-end dark:border-white/15">
        {finalized ? (
          <Button onClick={() => onReturned(finalized.message)}>Done</Button>
        ) : (
          <>
            <Button variant="secondary" disabled={busy} onClick={onClose}><ArrowLeft size={16} /> Back</Button>
            <Button disabled={loading || busy || !preview || (assessment && (!condition || (requiresNote && !note.trim())))} onClick={() => ask(`Return ${preview?.title ?? 'this book'}.`, () => { void confirm() })}><CheckCircle2 size={17} />{busy ? 'Saving return…' : 'Confirm return'}</Button>
          </>
        )}
      </footer>
    </div>
    {confirmSave}
  </div>, document.body)
}
