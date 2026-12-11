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
  const [termsApprovalRequired, setTermsApprovalRequired] = useState(true)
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
        if (!controller.signal.aborted) {
          setTerms(result.terms ?? null)
          setTermsApprovalRequired(Boolean(result.termsApprovalRequired || !result.terms?.content || !result.terms?.version))
        }
      })
      .catch(() => {
        if (!controller.signal.aborted) {
          setTerms(null)
          setTermsApprovalRequired(true)
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false)
      })
    return () => controller.abort()
  }, [identity?.userId, identity?.role, navigate])

  async function handleAcknowledge() {
    if (!identity || busy || !terms?.version || termsApprovalRequired) return
    setBusy(true)
    setError('')
    try {
      const response = await acceptTerms({ termsVersion: terms.version, contentHash: terms.contentHash })
      if (response.accepted) {
        markTermsAccepted()
        navigate(dashboardForRole(identity.role), { replace: true })
      }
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
        description="Review the official STI College Ormoc Library terms and conditions."
      />
      <SectionCard className="p-6">
        {loading ? (
          <p role="status" className="text-sm text-[var(--sl-text-secondary)]">
            Loading library terms…
          </p>
        ) : (
          <TermsAcknowledgmentCard
            terms={terms}
            termsApprovalRequired={termsApprovalRequired}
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
