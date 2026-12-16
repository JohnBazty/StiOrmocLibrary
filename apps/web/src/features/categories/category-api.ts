import type { Category, CategoryPayload, CategorySaveResult, CategoryShelfSync } from './types'
import type { ManagedShelf, ShelfPayload } from '../shelves/types'
import { getCsrfToken } from '../auth/auth-storage'

export class CategoryApiError extends Error {
  constructor(message: string, public code: string, public errors: Record<string, string> = {}) { super(message) }
}

let csrfToken: string | null = null

async function decodeResponse<T>(response: Response): Promise<T> {
  const contentType = response.headers.get('content-type') ?? ''
  if (!contentType.includes('application/json')) {
    throw new CategoryApiError(
      response.redirected ? 'Your session has expired. Sign in again to manage categories.' : 'The server returned an unexpected response.',
      'NON_JSON_RESPONSE',
    )
  }
  const payload = await response.json() as { data?: T; message?: string; code?: string; details?: { errors?: Record<string, string> } }
  if (!response.ok) throw new CategoryApiError(payload.message ?? 'The request could not be completed.', payload.code ?? 'REQUEST_FAILED', payload.details?.errors)
  return payload.data as T
}

export async function categoryRequest<T>(url: string, options: RequestInit = {}) {
  const method = options.method?.toUpperCase() ?? 'GET'
  const headers = new Headers(options.headers)
  headers.set('Accept', 'application/json')
  const accessToken = getCsrfToken()
  if (accessToken) headers.set('X-CSRF-Token', accessToken)
  if (!['GET', 'HEAD', 'OPTIONS'].includes(method)) {
    if (!accessToken && !csrfToken) {
      const tokenResponse = await fetch('/api/auth/csrf', { credentials: 'include', headers: { Accept: 'application/json' } })
      const tokenPayload = await tokenResponse.json() as { csrfToken?: string; message?: string }
      if (!tokenResponse.ok || !tokenPayload.csrfToken) throw new CategoryApiError(tokenPayload.message ?? 'Unable to start a secure request.', 'CSRF_UNAVAILABLE')
      csrfToken = tokenPayload.csrfToken
    }
    headers.set('Content-Type', 'application/json')
    if (csrfToken) headers.set('x-csrf-token', csrfToken)
  }
  return decodeResponse<T>(await fetch(url, { ...options, headers, credentials: 'include' }))
}

export type ShelfCopy = { physicalCopyId: number; accession: string; title: string; callNumber: string | null; ddcCode: string | null; category: string | null; currentShelf: string | null; shelfColumn: number; shelfRow: number }
export type ShelfSuggestions = {
  shelf: { locationId: number; name: string; ddcFrom: string | null; ddcTo: string | null }
  /** Copies that belong here (by category or DDC range) but are elsewhere or Unassigned. */
  suggestions: Array<ShelfCopy & { reason: 'category' | 'ddc' }>
  /** The shelf's own copies in call-number order. */
  onShelf: ShelfCopy[]
}

export const categoryApi = {
  shelfSuggestions: (id: number) => categoryRequest<ShelfSuggestions>(`/api/categories/shelves/${id}/suggestions`, { cache: 'no-store' }),
  saveShelfDdcRange: (id: number, range: { ddcFrom: string; ddcTo: string }) => categoryRequest<ShelfSuggestions['shelf']>(`/api/categories/shelves/${id}/ddc-range`, { method: 'PUT', body: JSON.stringify(range) }),
  list: () => categoryRequest<Category[]>('/api/categories'),
  listShelves: (includeArchived = false) => categoryRequest<ManagedShelf[]>(`/api/categories/shelves${includeArchived ? '?includeArchived=true' : ''}`, { cache: 'no-store' }),
  addShelf: (payload: ShelfPayload) => categoryRequest<ManagedShelf>('/api/categories/shelves', { method: 'POST', body: JSON.stringify(payload) }),
  updateShelf: (id: number, payload: ShelfPayload) => categoryRequest<ManagedShelf>(`/api/categories/shelves/${id}`, { method: 'PUT', body: JSON.stringify(payload) }),
  create: (payload: CategoryPayload) => categoryRequest<CategorySaveResult>('/api/categories', { method: 'POST', body: JSON.stringify(payload) }),
  update: (categoryId: number, payload: CategoryPayload) => categoryRequest<CategorySaveResult>(`/api/categories/${categoryId}`, { method: 'PUT', body: JSON.stringify(payload) }),
  remove: (categoryId: number) => categoryRequest(`/api/categories/${categoryId}`, { method: 'DELETE' }),
  reassign: (oldCategoryId: number, targetCategoryId: number) => categoryRequest<CategoryShelfSync>('/api/categories/reassign', {
    method: 'POST', body: JSON.stringify({ oldCategoryId, targetCategoryId }),
  }),
}
