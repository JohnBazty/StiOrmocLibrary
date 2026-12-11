import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react'
import { Camera, CheckCircle2, GraduationCap, ImagePlus, LockKeyhole, Save, ShieldCheck, UserRound } from 'lucide-react'
import { useSearchParams } from 'react-router-dom'
import { SelectedFilePreview } from '../../components/SelectedFilePreview'
import { RequiredMark, PageHeader, Button, NoticeBanner } from '../../components/ui'
import { getCsrfToken } from '../auth/auth-storage'
import { resendActivationConfirmation, type ConfirmationEmailResult } from '../auth/auth-api'
import { idLabel } from '../../lib/id-label'
import { usersApi, type OwnProfile } from './users-api'
import { notifyProfileUpdated } from './profile-events'
import { useConfirmSave } from '../../components/ConfirmSaveDialog'

type AvatarState = { currentUrl: string | null; pending: { id: number; submittedAt: string } | null; lastRejection?: { reviewedAt: string; reason: string } | null }

export function ProfileAvatarPage() {
  const [params] = useSearchParams()
  const section = params.get('section')
  const showAll = !['personal', 'school', 'photo'].includes(section ?? '')
  const [data, setData] = useState<AvatarState | null>(null)
  const [profile, setProfile] = useState<OwnProfile | null>(null)
  const [file, setFile] = useState<File | null>(null)
  const [preview, setPreview] = useState<string | null>(null)
  const fileInput = useRef<HTMLInputElement>(null)
  const [operation, setOperation] = useState<'photo' | null>(null)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const [messageError, setMessageError] = useState(true)
  const [retryBusy, setRetryBusy] = useState(false)
  const [retryPending, setRetryPending] = useState(() => {
    try { return sessionStorage.getItem('smartlib_activation_confirmation_retry') === '1' } catch { return false }
  })
  const [confirmationResult, setConfirmationResult] = useState<ConfirmationEmailResult | null>(null)
  const [confirmationError, setConfirmationError] = useState('')
  const { ask, dialog: confirmSave } = useConfirmSave()

  async function handleResendConfirmation() {
    if (retryBusy) return
    setRetryBusy(true)
    setConfirmationError('')
    try {
      const result = await resendActivationConfirmation()
      const outcome = result.confirmationEmail ?? {
        status: 'accepted',
        message: 'The email provider accepted the confirmation message; inbox delivery is not confirmed.',
        retryable: false,
      }
      setConfirmationResult(outcome)
      if (outcome.status === 'accepted' || outcome.status === 'sent') {
        setRetryPending(false)
        try { sessionStorage.removeItem('smartlib_activation_confirmation_retry') } catch { /* ignore */ }
      }
    } catch (cause) {
      setConfirmationError(cause instanceof Error ? cause.message : 'Unable to resend activation confirmation email.')
    } finally {
      setRetryBusy(false)
    }
  }
  useEffect(() => {
    if (!file) { setPreview(null); return }
    const url = URL.createObjectURL(file)
    setPreview(url)
    return () => URL.revokeObjectURL(url)
  }, [file])
  function clearPicture() {
    setFile(null)
    setPreview(null)
    if (fileInput.current) fileInput.current.value = ''
  }
  function selectPicture(selected: File | null) {
    if (selected && (!['image/png', 'image/jpeg', 'image/webp'].includes(selected.type) || selected.size > 2 * 1024 * 1024)) {
      clearPicture(); setMessageError(true); setMessage('Choose a PNG, JPEG, or WebP image up to 2 MB.'); return
    }
    setFile(selected); setMessage('')
  }
  const load = useCallback(async () => {
    const response = await fetch('/api/v1/profile/avatar/me', { headers: { 'X-CSRF-Token': getCsrfToken() ?? '' } })
    const payload = await response.json() as { data?: AvatarState; message?: string }
    if (!response.ok || !payload.data) throw new Error(payload.message ?? 'Unable to load your picture.')
    setData(payload.data)
  }, [])
  useEffect(() => { void load().catch(cause => setMessage(cause instanceof Error ? cause.message : 'Unable to load your picture.')) }, [load])
  useEffect(() => { void usersApi.myProfile().then(value => {
    setProfile(value)
  }).catch(cause => setMessage(cause instanceof Error ? cause.message : 'Unable to load your profile.')) }, [])
  function submit(event: FormEvent) {
    event.preventDefault()
    if (!file || busy) return
    ask('Save this profile picture.', () => { void persistPicture() }, {
      title: 'Save new profile picture?',
      confirmLabel: 'Confirm & save picture',
    })
  }
  async function persistPicture() {
    if (!file) return
    setBusy(true); setOperation('photo'); setMessage(''); setMessageError(true)
    try {
      const form = new FormData(); form.set('image', file)
      const response = await fetch('/api/v1/profile/avatar/me', {
        method: 'POST', headers: { 'X-CSRF-Token': getCsrfToken() ?? '' }, body: form,
      })
      const payload = await response.json() as { message?: string }
      if (!response.ok) throw new Error(payload.message ?? 'Unable to upload your picture.')
      clearPicture()
      await load()
      notifyProfileUpdated()
      setMessageError(false)
      setMessage('Your profile picture has been updated.')
    } catch (cause) { setMessageError(true); setMessage(cause instanceof Error ? cause.message : 'Unable to upload your picture.') }
    finally { setBusy(false); setOperation(null) }
  }
  const name = profile ? [profile.first_name, profile.last_name].filter(Boolean).join(' ') || profile.full_name || 'Your account' : 'Your account'
  const initials = profile ? `${profile.first_name?.[0] ?? ''}${profile.last_name?.[0] ?? ''}`.toUpperCase() : ''
  return <div className="my-profile-page">{confirmSave}<PageHeader eyebrow="My account" title={showAll ? 'My profile' : section === 'personal' ? 'Personal details' : section === 'school' ? 'School details' : 'Profile photo'} description="Review your registered school identity and update your profile picture." />
    <section className="profile-summary" aria-label="Account summary">
      <div className="profile-summary-icon"><UserRound size={26} /></div>
      <div className="min-w-0 flex-1"><p className="profile-summary-eyebrow">Your library identity</p><h2>{name}</h2><p className="profile-summary-description">Your personal and school details, as recorded by the library.</p></div>
      {profile ? <div className="profile-summary-tags"><span><ShieldCheck size={14} />{profile.role}</span><span><CheckCircle2 size={14} />{profile.account_status}</span></div> : null}
    </section>
    {message ? <p role={messageError ? 'alert' : 'status'} data-tone={messageError ? 'error' : 'success'} className="profile-message">{message}</p> : null}
    <div className="profile-layout" style={!showAll ? { gridTemplateColumns: 'minmax(0, 1fr)' } : undefined}>
      {showAll || section === 'photo' ? <section className="profile-panel profile-photo-panel" aria-labelledby="profile-photo-heading">
        <div className="profile-photo-banner"><Camera size={19} /><span>Make it yours</span></div>
        <div className="profile-photo-body">
          <div className="profile-avatar">{preview || data?.currentUrl ? <img src={preview ?? data!.currentUrl!} alt={preview ? 'New picture preview' : 'Your profile picture'} /> : <span aria-label="No profile picture">{initials || <UserRound size={40} />}</span>}<span className="profile-avatar-camera"><Camera size={15} /></span></div>
          <h2 id="profile-photo-heading">Profile picture</h2><p className="profile-muted">A familiar face for your library account.</p>
          <p className="profile-photo-status">{preview ? <><ImagePlus size={14} />New picture preview</> : data?.currentUrl ? <><CheckCircle2 size={14} />Current picture</> : <><Camera size={14} />No picture yet</>}</p>
          {data?.pending ? <p role="status" className="profile-photo-note">To use a picture submitted under the old review process, select it again and save it here.</p> : null}
          <form onSubmit={submit} className="profile-upload-form">
            <label className="profile-upload"><ImagePlus size={24} /><span>{file ? 'Choose a different picture' : 'Choose a picture'}<RequiredMark /></span><span className="profile-upload-hint">PNG, JPEG or WebP · up to 2 MB</span><input aria-required="true" ref={fileInput} aria-label="New picture" type="file" accept="image/png,image/jpeg,image/webp" disabled={busy} onChange={event => selectPicture(event.target.files?.[0] ?? null)} /></label>
            <SelectedFilePreview file={file} onRemove={clearPicture} removeLabel="Remove selected picture" disabled={busy} />
            <button disabled={busy || !file} className="profile-primary-button"><Save size={16} />{operation === 'photo' ? 'Uploading…' : 'Save picture'}</button>
          </form>
        </div>
      </section> : null}
      {showAll || section !== 'photo' ? <section className="profile-panel profile-details-panel" aria-labelledby="profile-details-heading">
        <header className="profile-panel-heading"><span className="profile-section-icon"><UserRound size={20} /></span><div><h2 id="profile-details-heading">Profile details</h2><p className="profile-muted">Profile details are view-only. Contact library staff for corrections.</p></div></header>
        {profile ? <div>
          <fieldset style={!showAll && section !== 'personal' ? { display: 'none' } : undefined} className="profile-field-section" disabled={busy}><legend>Personal information</legend><div className="profile-field-grid">
            {([['first_name', 'First name'], ['last_name', 'Last name']] as const).map(([key, label]) => <label key={key}>{label}<input readOnly value={profile[key] ?? ''} /></label>)}
          </div></fieldset>
          {profile.role === 'Student' && (showAll || section === 'school') ? <fieldset className="profile-field-section" disabled={busy}><legend><GraduationCap size={16} />Academic details</legend><div className="profile-field-grid">
            {([['program_strand', 'Program / strand'], ['year_grade_level', 'Year / grade level']] as const).map(([key, label]) => <label key={key}>{label}<input readOnly value={profile[key] ?? ''} /></label>)}
          </div></fieldset> : null}
          <div style={!showAll && section !== 'school' ? { display: 'none' } : undefined} className="profile-identity"><div className="profile-identity-heading"><LockKeyhole size={16} /><h3>School identity</h3><span>Read-only</span></div><p className="profile-muted">Your {idLabel(profile.role)} and email are linked to your account.</p><div className="profile-field-grid"><label>{idLabel(profile.role)}<input value={profile.school_id} readOnly /></label><label>School email<input value={profile.email ?? ''} readOnly /></label></div>
            {['Student', 'Faculty'].includes(profile.role) && (retryPending || confirmationResult || confirmationError || showAll || section === 'school') ? (
              <div className="mt-4 space-y-2 border-t border-current/10 pt-3">
                {retryPending && !confirmationResult ? (
                  <NoticeBanner tone="warning" className="mb-2">
                    Your account is active. You can retry sending your informational activation confirmation email to your saved school email.
                  </NoticeBanner>
                ) : null}
                {confirmationResult ? (
                  <NoticeBanner
                    tone={confirmationResult.status === 'failed' ? 'warning' : confirmationResult.status === 'sent' ? 'success' : 'info'}
                    className="mb-2"
                  >
                    {confirmationResult.message ||
                      (confirmationResult.status === 'accepted'
                        ? 'The email provider accepted the confirmation message; inbox delivery is not confirmed.'
                        : confirmationResult.status === 'not_configured'
                          ? 'Confirmation email delivery is not configured on this server.'
                          : 'Confirmation email could not be sent right now.')}
                  </NoticeBanner>
                ) : null}
                {confirmationError ? <NoticeBanner tone="error" className="mb-2">{confirmationError}</NoticeBanner> : null}
                <Button type="button" size="sm" variant="secondary" disabled={retryBusy} onClick={() => void handleResendConfirmation()}>
                  {retryBusy ? 'Sending confirmation…' : 'Resend activation confirmation email'}
                </Button>
              </div>
            ) : null}
          </div>
          <footer className="profile-save-bar"><p><ShieldCheck size={15} />Personal and academic details are read-only.</p></footer>
        </div> : <p className="p-6 profile-muted">Loading profile…</p>}
      </section> : null}
    </div>
  </div>
}
