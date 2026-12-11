import { useState } from 'react'
import { Button, NoticeBanner } from '../../components/ui'
import type { ActivationTerms } from './auth-api'

export function TermsAcknowledgmentCard({
  terms,
  busy = false,
  error = '',
  submitLabel = 'Acknowledge and continue',
  onAcknowledge,
  secondaryAction,
}: {
  terms?: ActivationTerms | null
  busy?: boolean
  error?: string
  submitLabel?: string
  onAcknowledge: () => void
  secondaryAction?: React.ReactNode
}) {
  const [accepted, setAccepted] = useState(false)
  const hasOfficialTerms = Boolean(terms?.content?.trim())

  return (
    <section
      aria-label="Library terms and conditions"
      className="space-y-4 rounded-2xl border border-[#0b5ea2]/20 bg-[#f8fbff] p-4 text-sm text-slate-900 dark:border-white/15 dark:bg-slate-900/60 dark:text-slate-100"
    >
      <div>
        <h3 className="font-display text-base font-bold text-[#0b5ea2] dark:text-sky-300">
          {terms?.title?.trim() || 'STI College Ormoc Library Terms and Conditions'}
        </h3>
        {terms?.version || terms?.effectiveDate ? (
          <p className="mt-0.5 text-xs text-[var(--sl-text-muted)]">
            {[terms.version ? `Version ${terms.version}` : null, terms.effectiveDate ? `Effective ${terms.effectiveDate}` : null]
              .filter(Boolean)
              .join(' · ')}
          </p>
        ) : null}
      </div>

      {hasOfficialTerms ? (
        <div
          tabIndex={0}
          aria-label="Official terms text"
          className="max-h-48 overflow-y-auto whitespace-pre-wrap rounded-xl border border-[#0b5ea2]/15 bg-white p-3.5 text-xs leading-relaxed text-slate-800 dark:border-white/10 dark:bg-slate-950 dark:text-slate-200"
        >
          {terms!.content}
        </div>
      ) : (
        <NoticeBanner tone="info" className="mb-0">
          <p className="font-semibold">Official institutional Terms and Conditions text is pending backend configuration.</p>
          <p className="mt-1 text-xs">
            By acknowledging below, you confirm that your library account follows STI College Ormoc Library circulation, clearance, and acceptable-use policies.
          </p>
        </NoticeBanner>
      )}

      {error ? <NoticeBanner tone="error" className="mb-0">{error}</NoticeBanner> : null}

      <label className="flex cursor-pointer items-start gap-2.5 text-xs font-semibold leading-5">
        <input
          type="checkbox"
          checked={accepted}
          disabled={busy}
          onChange={event => setAccepted(event.target.checked)}
          className="mt-0.5 h-4 w-4 shrink-0 accent-[#0b5ea2]"
        />
        <span>I have read and acknowledge the STI College Ormoc Library terms and conditions.</span>
      </label>

      <div className="flex flex-wrap items-center gap-2">
        <Button type="button" disabled={busy || !accepted} onClick={onAcknowledge}>
          {busy ? 'Recording acknowledgment…' : submitLabel}
        </Button>
        {secondaryAction}
      </div>
    </section>
  )
}
