import { useCallback, useEffect, useRef, useState } from 'react'
import { SelectedFilePreview } from '../../components/SelectedFilePreview'
import { Link, useSearchParams } from 'react-router-dom'
import { ArrowLeft, ImageUp, MapPin } from 'lucide-react'
import { RequiredMark, Button, PageHeader, SectionCard } from '../../components/ui'
import { getCsrfToken, getCurrentIdentity } from '../auth/auth-storage'
import { RefreshButton } from '../../components/RefreshButton'

type FloorImage = { imageUrl: string | null; originalName: string; uploadedAt: string; uploadedBy: string } | null
type Location = { title: string; shelfLabel: string; accession: string; callNumber: string | null } | null

async function api<T>(url: string, options: RequestInit = {}): Promise<T> {
  const headers = new Headers(options.headers)
  const token = getCsrfToken()
  if (token) headers.set('X-CSRF-Token', token)
  const response = await fetch(url, { ...options, headers, credentials: 'include' })
  const payload = await response.json().catch(() => null) as { success?: boolean; data?: T; message?: string } | null
  if (!response.ok || !payload?.success) throw new Error(payload?.message ?? 'The library service is unavailable. Please try again.')
  return payload.data as T
}

export function FloorPlanImagePage() {
  const [params] = useSearchParams()
  const identity = getCurrentIdentity()
  const canUpload = identity?.role === 'Librarian'
  const catalogPath = identity?.role === 'Faculty' ? '/faculty/library' : identity?.role === 'Student' ? '/student/library' : null
  const [image, setImage] = useState<FloorImage>(null)
  const [location, setLocation] = useState<Location>(null)
  const [loading, setLoading] = useState(true)
  const [loadFailed, setLoadFailed] = useState(false)
  const [uploading, setUploading] = useState(false)
  const [file, setFile] = useState<File | null>(null)
  const fileInput = useRef<HTMLInputElement>(null)
  const clearFile = () => { setFile(null); if (fileInput.current) fileInput.current.value = '' }
  const [message, setMessage] = useState<{ error: boolean; text: string } | null>(null)
  const titleId = params.get('titleId')
  const copyId = params.get('copyId')
  const barcode = params.get('barcode')

  const load = useCallback(async () => {
    setLoading(true)
    try {
      const query = new URLSearchParams()
      if (titleId) query.set('titleId', titleId)
      if (copyId) query.set('copyId', copyId)
      if (barcode) query.set('barcode', barcode)
      const [nextImage, nextLocation] = await Promise.all([
        api<FloorImage>('/api/v1/floor-plan/image'),
        titleId ? api<Location>(`/api/v1/floor-plan/location?${query}`) : Promise.resolve(null),
      ])
      setImage(nextImage); setLocation(nextLocation); setMessage(null); setLoadFailed(false)
    } catch (error) { setLoadFailed(true); setMessage({ error: true, text: error instanceof Error ? error.message : 'Floor plan unavailable.' }) }
    finally { setLoading(false) }
  }, [titleId, copyId, barcode])

  useEffect(() => { void load() }, [load])

  function selectFile(chosen: File | null) {
    clearFile(); setMessage(null)
    if (!chosen) return
    if (!['image/png', 'image/jpeg', 'image/webp'].includes(chosen.type) || chosen.size > 4 * 1024 * 1024) {
      setMessage({ error: true, text: 'Choose a PNG, JPEG, or WebP image up to 4 MB.' }); return
    }
    setFile(chosen)
  }
  async function upload() {
    if (!file || uploading) return
    if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type) || file.size > 4 * 1024 * 1024) {
      setMessage({ error: true, text: 'Choose a PNG, JPEG, or WebP image up to 4 MB.' }); return
    }
    setUploading(true)
    try {
      const body = new FormData(); body.set('image', file)
      const next = await api<FloorImage>('/api/v1/floor-plan/image', { method: 'POST', body })
      setImage(next); clearFile(); setMessage({ error: false, text: 'Floor plan image published. Everyone can now view it.' })
    } catch (error) { setMessage({ error: true, text: error instanceof Error ? error.message : 'Image upload failed.' }) }
    finally { setUploading(false) }
  }

  return <>
    <PageHeader eyebrow="Library guide" title="Library floor plan" description="View the library image and use the shelf label to find a book." action={<div className="flex flex-wrap items-center gap-2">{titleId && catalogPath ? <Link to={catalogPath} className="inline-flex min-h-[38px] items-center gap-1.5 rounded-[6px] border border-[var(--sl-border-strong)] bg-[var(--sl-bg-elevated)] px-3.5 text-sm font-semibold text-[var(--sl-text-header)] hover:bg-[var(--sl-bg-subtle)]"><ArrowLeft size={15} aria-hidden="true" /> Back to catalog</Link> : null}<RefreshButton onRefresh={() => load()} variant="secondary" disabled={loading || uploading} /></div>} />
    {message ? <p role={message.error ? 'alert' : 'status'} data-tone={message.error ? 'error' : 'success'} className="mb-4 rounded-[8px] px-4 py-3 text-sm font-semibold">{message.text}</p> : null}
    {titleId ? <SectionCard className="mb-5 border-l-4 border-l-[#0f766e] p-5"><div className="flex items-start gap-3"><MapPin className="mt-0.5 shrink-0 text-[#0f766e] dark:text-[#5eead4]" aria-hidden="true" /><div><h2 className="font-display font-semibold text-[var(--sl-text-header)]">{location?.title ?? 'Book location'}</h2><p className="mt-1 text-lg font-bold text-[var(--sl-text-header)]">Shelf: {loading ? 'Loading…' : location?.shelfLabel || 'Location not recorded'}</p>{location?.accession ? <p className="mt-0.5 text-sm text-[var(--sl-text-secondary)]">Accession {location.accession}{location.callNumber ? ` · Call number ${location.callNumber}` : ''}</p> : null}</div></div></SectionCard> : null}
    {canUpload ? <SectionCard className="mb-5 space-y-4 p-5"><h2 className="font-display font-semibold text-[var(--sl-text-header)]">Publish a floor plan image</h2><p className="mt-1 text-sm text-[var(--sl-text-secondary)]">Choose a PNG, JPEG, or WebP image up to 4 MB. Check the preview, then publish. The previous image remains in storage history.</p><label className="inline-flex cursor-pointer items-center gap-2 rounded-[6px] bg-[#0b5ea2] px-4 py-2.5 text-sm font-semibold text-white hover:bg-[#094e87]"><ImageUp size={18} aria-hidden="true" />{uploading ? 'Uploading…' : 'Choose image'}<RequiredMark /><input aria-required="true" ref={fileInput} type="file" accept="image/png,image/jpeg,image/webp" className="sr-only" disabled={uploading} onChange={event => selectFile(event.target.files?.[0] ?? null)} /></label><SelectedFilePreview file={file} onRemove={clearFile} disabled={uploading} />{file ? <Button disabled={uploading} onClick={() => void upload()}>{uploading ? 'Publishing…' : 'Publish image'}</Button> : null}</SectionCard> : null}
    <SectionCard className="overflow-hidden p-5">{loading ? <p className="text-sm text-[var(--sl-text-secondary)]">Loading floor plan…</p> : image?.imageUrl ? <><img src={image.imageUrl} alt="Current library floor plan" className="mx-auto max-h-[75vh] w-auto max-w-full rounded-[8px] border border-[var(--sl-border)] object-contain" width={800} height={600} /><p className="mt-4 text-center text-xs text-[var(--sl-text-muted)]">Uploaded {new Date(image.uploadedAt).toLocaleString()} by {image.uploadedBy}</p></> : <p className="py-12 text-center text-sm font-medium text-[var(--sl-text-muted)]">{loadFailed ? 'Unable to load the floor plan. Use Refresh to try again.' : 'Floor plan image not available yet.'}</p>}</SectionCard>
  </>
}
