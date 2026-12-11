import { RequiredMark, Button, NoticeBanner } from '../../components/ui'
import { useEffect, useRef, useState, type FormEvent } from 'react'
import { collapseDuplicateFacultyPrefix, isValidFacultyId } from '../../lib/campus-validation'
import { FacultyIdInput } from '../users/FacultyIdInput'
import { AuthMessage } from './AuthMessage'
import { OtpCodeInput } from './OtpCodeInput'
import { TermsAcknowledgmentCard } from './TermsAcknowledgmentCard'
import {
  acceptTerms,
  accountActivationRequest,
  rosterRegistrationRequest,
  type AccountActivationCompleteResponse,
  type ActivationTerms,
  type ConfirmationEmailResult,
} from './auth-api'

type Props = {
  role?: 'Student' | 'Faculty'
  fieldClass: string
  busy: boolean
  terms?: ActivationTerms | null
  termsApprovalRequired?: boolean
  onBusy: (busy: boolean) => void
  onComplete: (schoolId: string, options?: { retryConfirmation?: boolean }) => void
}

export function RosterRegistrationForm({
  fieldClass,
  busy,
  terms: initialTerms,
  termsApprovalRequired: initialTermsApprovalRequired = true,
  onBusy,
  onComplete,
  role,
}: Props) {
  const [schoolId, setSchoolId] = useState('')
  const [challengeId, setChallengeId] = useState('')
  const [code, setCode] = useState('')
  const [grant, setGrant] = useState('')
  const [password, setPassword] = useState('')
  const [confirmation, setConfirmation] = useState('')
  const [retryAt, setRetryAt] = useState(0)
  const [canResend, setCanResend] = useState(false)
  const [error, setError] = useState('')
  const [activated, setActivated] = useState<AccountActivationCompleteResponse | null>(null)
  const [emailStatus, setEmailStatus] = useState<ConfirmationEmailResult | null>(null)
  const [termsError, setTermsError] = useState('')
  const inFlight = useRef(false)
  const lastAutoCode = useRef('')

  const normalizedId = role === 'Faculty' ? schoolId.trim().toUpperCase() : collapseDuplicateFacultyPrefix(schoolId)
  const validId = role === 'Faculty' ? isValidFacultyId(normalizedId) : /^[A-Z0-9][A-Z0-9._-]{2,49}$/.test(normalizedId)
  const idLabel = role ? `${role} ID` : 'User ID'

  function sendStep<T>(step: string, body: object) {
    return role ? rosterRegistrationRequest<T>(step, body, undefined, role) : accountActivationRequest<T>(step, body)
  }

  useEffect(() => {
    if (!retryAt) return
    const timer = window.setTimeout(() => setCanResend(true), Math.max(0, retryAt - Date.now()))
    return () => window.clearTimeout(timer)
  }, [retryAt])

  async function requestCode() {
    const result = await sendStep<{ challengeId: string }>('/begin', { school_id: normalizedId })
    lastAutoCode.current = ''
    setChallengeId(result.challengeId)
    setCode('')
    setCanResend(false)
    setRetryAt(Date.now() + 60_000)
  }

  async function verifyEmailCode(nextCode: string) {
    const result = await sendStep<{ grant: string }>('/verify', { challenge_id: challengeId, code: nextCode })
    setGrant(result.grant)
    setCode('')
  }

  async function run(action: () => Promise<void>) {
    if (busy || inFlight.current) return
    inFlight.current = true
    onBusy(true)
    setError('')
    try {
      await action()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Try again in a moment.')
    } finally {
      inFlight.current = false
      onBusy(false)
    }
  }

  useEffect(() => {
    if (code.length < 6) {
      lastAutoCode.current = ''
      return
    }
    if (!challengeId || grant || busy || inFlight.current) return
    if (lastAutoCode.current === code) return
    lastAutoCode.current = code
    void run(() => verifyEmailCode(code))
  }, [challengeId, grant, busy, code])

  function submit(event: FormEvent) {
    event.preventDefault()
    void run(async () => {
      if (!challengeId) return requestCode()
      if (!grant) return verifyEmailCode(code)
      if (password !== confirmation) {
        setError('The passwords do not match.')
        return
      }
      const result = await sendStep<AccountActivationCompleteResponse>('/complete', {
        challenge_id: challengeId,
        grant,
        password,
        confirm_password: confirmation,
      })
      setActivated(result)
      setEmailStatus(result.confirmationEmail ?? null)
    })
  }

  async function handleAcknowledgeTerms() {
    const activeTerms = activated?.terms ?? initialTerms
    if (!activated || busy || inFlight.current || !activeTerms?.version) return
    inFlight.current = true
    onBusy(true)
    setTermsError('')
    try {
      const response = await acceptTerms({
        termsVersion: activeTerms.version,
        challengeId,
      })
      if (response.accepted) {
        onComplete(activated.schoolId, {
          retryConfirmation: emailStatus?.status === 'failed' && emailStatus.retryable !== false,
        })
      }
    } catch (err) {
      setTermsError(err instanceof Error ? err.message : 'Unable to record terms acknowledgment. Try again.')
    } finally {
      inFlight.current = false
      onBusy(false)
    }
  }

  function restart() {
    lastAutoCode.current = ''
    setChallengeId('')
    setGrant('')
    setCode('')
    setPassword('')
    setConfirmation('')
    setActivated(null)
    setEmailStatus(null)
    setTermsError('')
    setError('')
  }

  if (activated) {
    const activeTerms = activated.terms ?? initialTerms
    const isTermsPendingApproval =
      activated.termsApprovalRequired ?? (initialTermsApprovalRequired || !activeTerms?.content || !activeTerms?.version)
    const emailFailed = emailStatus?.status === 'failed'
    const canRetryAfterSignIn = emailFailed && emailStatus?.retryable !== false
    return (
      <div className="mt-5 space-y-4">
        <NoticeBanner tone="success" title={`Account activated for ${activated.schoolId}`}>
          Your library account password is set and your account is active.
        </NoticeBanner>

        {emailStatus?.status === 'accepted' ? (
          <NoticeBanner tone="info">
            {emailStatus.message ||
              'Your account is active. The email provider accepted the confirmation message; inbox delivery is not confirmed.'}
          </NoticeBanner>
        ) : emailStatus?.status === 'sent' ? (
          <NoticeBanner tone="success">
            {emailStatus.message || 'An informational activation confirmation email has been sent to your Ormoc school email.'}
          </NoticeBanner>
        ) : emailStatus?.status === 'queued' ? (
          <NoticeBanner tone="info">
            {emailStatus.message || 'Activation confirmation email is queued for delivery.'}
          </NoticeBanner>
        ) : emailFailed ? (
          <NoticeBanner tone="warning" title="Confirmation email could not be sent">
            <p>{emailStatus.message || 'Your account is active, but the informational confirmation email failed to send.'}</p>
            <p className="mt-1 text-xs">
              {canRetryAfterSignIn
                ? 'Sign in with your activated account to retry sending your confirmation email, or contact the library.'
                : 'Your account remains active. Contact the library if you need confirmation assistance.'}
            </p>
          </NoticeBanner>
        ) : emailStatus?.status === 'not_configured' ? (
          <NoticeBanner tone="info">
            {emailStatus.message || 'Confirmation email delivery is not configured on this server.'}
          </NoticeBanner>
        ) : null}

        <TermsAcknowledgmentCard
          terms={activeTerms}
          termsApprovalRequired={isTermsPendingApproval}
          busy={busy}
          error={termsError}
          submitLabel={canRetryAfterSignIn ? 'Acknowledge and sign in to retry confirmation' : 'Acknowledge and continue to sign in'}
          onAcknowledge={() => void handleAcknowledgeTerms()}
          continueAction={
            <Button
              type="button"
              disabled={busy}
              onClick={() => onComplete(activated.schoolId, { retryConfirmation: canRetryAfterSignIn })}
            >
              {canRetryAfterSignIn ? 'Sign in to retry confirmation' : 'Continue to sign in'}
            </Button>
          }
        />
      </div>
    )
  }

  return (
    <form className="mt-5 space-y-4" onSubmit={submit}>
      {error && <AuthMessage error>{error}</AuthMessage>}
      {!challengeId ? (
        <>
          <p className="text-sm">
            {role
              ? `Enter the ${role} ID on your school record. We use the school email on the enrollment roster.`
              : 'Enter your Student or Faculty ID from the school roster. We will detect your account type automatically and send a code to your school email.'}
          </p>
          {role === 'Faculty' ? (
            <FacultyIdInput
              label={idLabel}
              value={schoolId}
              disabled={busy}
              onChange={setSchoolId}
            />
          ) : (
            <label className="block space-y-2 text-sm font-bold">
              {idLabel}
              <RequiredMark />
              <input
                required
                maxLength={50}
                autoComplete="username"
                placeholder="Enter your Student or Faculty ID"
                className={fieldClass}
                value={schoolId}
                disabled={busy}
                aria-invalid={schoolId.trim().length > 0 && !validId ? true : undefined}
                onChange={event => setSchoolId(collapseDuplicateFacultyPrefix(event.target.value))}
              />
            </label>
          )}
          {role !== 'Faculty' && schoolId.trim().length > 0 && !validId && (
            <p role="alert" className="text-xs font-semibold text-red-700 dark:text-red-300">
              Enter a valid {idLabel} (at least 3 letters, numbers, dots, underscores, or hyphens).
            </p>
          )}
        </>
      ) : !grant ? (
        <>
          <p role="status" className="text-sm">
            A 6-digit verification code was sent to your school email. Check your inbox and spam folder.
          </p>
          <OtpCodeInput label="Email verification code" value={code} onChange={setCode} disabled={busy} autoFocus />
          {code.length > 0 && code.length < 6 && (
            <p className="text-xs text-slate-600 dark:text-slate-300">Enter all 6 digits from the email.</p>
          )}
        </>
      ) : (
        <>
          <p role="status" className="text-sm">
            School email verified. Set a password to finish activating your account.
          </p>
          <label className="block space-y-2 text-sm font-bold">
            Password
            <RequiredMark />
            <input
              required
              autoFocus
              type="password"
              minLength={8}
              maxLength={72}
              autoComplete="new-password"
              className={fieldClass}
              value={password}
              disabled={busy}
              onChange={event => setPassword(event.target.value)}
            />
          </label>
          {password.length > 0 && password.length < 8 && (
            <p role="alert" className="text-xs font-semibold text-red-700 dark:text-red-300">
              Use at least 8 characters.
            </p>
          )}
          <label className="block space-y-2 text-sm font-bold">
            Confirm password
            <RequiredMark />
            <input
              required
              type="password"
              minLength={8}
              maxLength={72}
              autoComplete="new-password"
              className={fieldClass}
              value={confirmation}
              disabled={busy}
              onChange={event => setConfirmation(event.target.value)}
            />
          </label>
          {confirmation.length > 0 && password !== confirmation && (
            <p role="alert" className="text-xs font-semibold text-red-700 dark:text-red-300">
              The passwords do not match.
            </p>
          )}
        </>
      )}
      <button
        className="min-h-12 w-full rounded-xl bg-[#FFF200] px-4 font-bold text-[#0b5ea2] disabled:opacity-55"
        disabled={busy || (!challengeId ? !validId : !grant && code.length !== 6)}
      >
        {busy ? 'Please wait…' : !challengeId ? 'Send email code' : !grant ? 'Verify email code' : 'Create account'}
      </button>
      {challengeId && (
        <div className="flex flex-wrap gap-3 text-sm">
          {!grant && (
            <button
              type="button"
              disabled={busy || !canResend}
              onClick={() => void run(requestCode)}
              className="min-h-11 font-bold underline disabled:opacity-55"
            >
              {canResend ? 'Resend code' : 'Resend available in one minute'}
            </button>
          )}
          <button type="button" disabled={busy} className="min-h-11 font-bold underline" onClick={restart}>
            Start over
          </button>
        </div>
      )}
    </form>
  )
}
