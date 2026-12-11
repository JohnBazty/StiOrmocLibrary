import { getCsrfToken } from '../auth/auth-storage'

export type AccountStatus = 'Active' | 'Deactivated' | 'Archived'
export type ActiveUser = { id: number; school_id: string; role: string; account_status: AccountStatus; full_name: string; email: string; program: string; year_or_unit: string; clearance_status: string; registration_status?: string | null; enrollment_status?: string | null }
export type DirectoryUser = ActiveUser | (Omit<ActiveUser, 'id' | 'account_status'> & { id: null; account_status: 'Not registered' | 'Registered (not activated)' })
export type UserSummary = { active_accounts: number; deactivated_accounts: number; archived_accounts: number; student_accounts: number; faculty_accounts: number; staff_accounts: number; unregistered_students?: number; registered_not_activated_students?: number; registration_semester_id?: number | null }
export type UserFilters = { q: string; role: string; program: string; yearLevel: string; clearance: string; status: string; registrationStatus?: string; sort: string; page: number; limit: number }
export type Pagination = { page: number; limit: number; total: number; total_pages: number }
export type ProfileEdit = { first_name: string; last_name: string; program_strand: string; year_grade_level: string }
export type UserEvent = { id: number; action: string; previous_status: string | null; new_status: string | null; changed_fields: string | null; reason: string; created_at: string; actor_school_id: string }
export type UserRecord = { id: number; status?: string; [key: string]: unknown }
export type UserDetail = { id: number; school_id: string; role: string; account_status: AccountStatus; email: string | null; user_id: number | null; first_name: string | null; last_name: string | null; program_strand: string | null; year_grade_level: string | null; full_name: string; events: UserEvent[]; records: Record<string, UserRecord[]> }
export type OwnProfile = Omit<UserDetail, 'events' | 'records'>
export type OwnAvatar = { currentUrl: string | null; pending: { id: number; submittedAt: string } | null; lastRejection?: { reviewedAt: string; reason: string } | null }

async function request<T>(url: string, init: RequestInit = {}) {
  const headers = new Headers(init.headers)
  headers.set('Accept', 'application/json')
  const token = getCsrfToken()
  if (token) headers.set('X-CSRF-Token', token)
  if (init.body) headers.set('Content-Type', 'application/json')
  const response = await fetch(url, { ...init, credentials: 'include', headers })
  const payload = await response.json() as { data?: T; message?: string; meta?: { pagination?: Pagination } }
  if (!response.ok) throw new Error(payload.message ?? 'Unable to manage users.')
  return { data: payload.data as T, meta: payload.meta }
}

export const usersApi = {
  facultyDepartment: async(id:number)=>(await request<{department:string|null}>(`/api/v1/admin/users/${id}/department`)).data,
  saveFacultyDepartment: async(id:number,department:string,expectedDepartment:string|null)=>(await request<{department:string|null}>(`/api/v1/admin/users/${id}/department`,{method:'POST',body:JSON.stringify({department,expectedDepartment})})).data,
  createStaff: async (body: { school_id: string; school_email: string; first_name: string; last_name: string }) =>
    (await request<{ accountId: number; schoolId: string }>('/api/v1/admin/users/staff', { method: 'POST', body: JSON.stringify(body) })).data,
  summary: async () => (await request<UserSummary>('/api/v1/admin/users/summary')).data,
  programs: async (status = '') => (await request<string[]>(`/api/v1/admin/users/programs?${new URLSearchParams({ status })}`)).data,
  directory: async (filters: UserFilters, signal?: AbortSignal) => {
    const query = new URLSearchParams({ page: String(filters.page), limit: String(filters.limit) })
    for (const key of ['q', 'role', 'program', 'clearance', 'status', 'sort'] as const) if (filters[key]) query.set(key, filters[key])
    if (filters.yearLevel) query.set('year_level', filters.yearLevel)
    if (filters.registrationStatus) query.set('registration_status', filters.registrationStatus)
    const result = await request<DirectoryUser[]>(`/api/v1/admin/users/directory?${query}`, { signal })
    return { rows: result.data, pagination: result.meta?.pagination ?? { page: 1, limit: filters.limit, total: 0, total_pages: 0 } }
  },
  detail: async (id: number) => (await request<UserDetail>(`/api/v1/admin/users/${id}`)).data,
  myProfile: async () => (await request<OwnProfile>('/api/v1/profile/me')).data,
  myAvatar: async () => (await request<OwnAvatar>('/api/v1/profile/avatar/me', { cache: 'no-store' })).data,
  changeStatus: async (id: number, status: AccountStatus, reason: string) => (await request(`/api/v1/admin/users/${id}/status`, { method: 'POST', body: JSON.stringify({ status, reason }) })).data,
  unlockSignIn: async (id: number, reason: string) => (await request(`/api/v1/admin/users/${id}/unlock`, { method: 'POST', body: JSON.stringify({ reason }) })).data,
  setTemporaryPassword: async (id: number, reason: string) =>
    (await request<{ id: number; temporary_password: string }>(`/api/v1/admin/users/${id}/temporary-password`, { method: 'POST', body: JSON.stringify({ reason }), cache: 'no-store' })).data,
}
