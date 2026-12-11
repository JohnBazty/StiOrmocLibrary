import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { Button, PageHeader, SectionCard } from '../../components/ui'
import { acceptTerms, getTermsStatus, logout, type ActivationTerms } from './auth-api'
import {
  clearAuthSession,
  dashboardForRole,
  getCurrentIdentity,
  markTermsAccepted,
  setSessionIdentity,
  termsAcceptanceRequired,
} from './auth-storage'
import { TermsAcknowledgmentCard } from './TermsAcknowledgmentCard'

export function TermsAcknowledgmentPage() {
  const navigate = useNavigate()
  const identity = getCurrentIdentity()
  const [terms, setTerms] = useState<ActivationTerms | null>(null)
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    if (!identity) {
      navigate('/login', { replace: true })
      return
    }
    if (!termsAcceptanceRequired()) {
      navigate(dashboardForRole(identity.role), { replace: true })
      return
    }
    const controller = new AbortController()
    getTermsStatus(controller.signal)
      .then(result => {
        if (!controller.signal.aborted && result?.terms) setTerms(result.terms)
      })
      .catch(() => {
        /* Terms text fallback is handled safely inside TermsAcknowledgmentCard. */
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false)
      })
    return () => controller.abort()
  }, [identity?.userId, identity?.role, navigate])

  async function handleAcknowledge() {
    if (!identity || busy) return
    setBusy(true)
    setError('')
    try {
      await acceptTerms({ termsVersion: terms?.version, schoolId: identity.schoolId })
      markTermsAccepted()
      navigate(dashboardForRole(identity.role), { replace: true })
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Unable to record terms acknowledgment. Try again.')
    } finally {
      setBusy(false)
    }
  }

  async function handleSignOut() {
    setBusy(true)
    try {
      await logout()
    } catch {
      clearAuthSession()
      setSessionIdentity(null)
    } finally {
      setBusy(false)
      navigate('/login', { replace: true })
    }
  }

  return (
    <main className="mx-auto flex min-h-screen w-full max-w-2xl flex-col justify-center px-4 py-10">
      <PageHeader
        eyebrow="Account activation"
        title="Terms and conditions"
        description="Acknowledge the STI College Ormoc Library terms and conditions before entering your library portal."
      />
      <SectionCard className="p-6">
        {loading ? (
          <p role="status" className="text-sm text-[var(--sl-text-secondary)]">
            Loading library terms…
          </p>
        ) : (
          <TermsAcknowledgmentCard
            terms={terms}
            busy={busy}
            error={error}
            submitLabel="Acknowledge and enter portal"
            onAcknowledge={() => void handleAcknowledge()}
            secondaryAction={
              <Button type="button" variant="secondary" disabled={busy} onClick={() => void handleSignOut()}>
                Sign out
              </Button>
            }
          />
        )}
      </SectionCard>
    </main>
  )
}
