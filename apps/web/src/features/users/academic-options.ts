import { useEffect, useMemo, useState } from 'react'
import { enhancedCatalog } from '../catalog/enhanced-catalog-api'
import { usersApi } from './users-api'
import { getCsrfToken } from '../auth/auth-storage'

export const YEAR_GRADE_LEVEL_OPTIONS = [
  'Grade 11',
  'Grade 12',
  '1st Year',
  '2nd Year',
  '3rd Year',
  '4th Year',
] as const

export type AcademicOptionsResult = {
  programs: string[]
  strands: string[]
  yearLevels: string[]
  departments: string[]
  loading: boolean
}

function dedupeOptions(values: Array<string | null | undefined>): string[] {
  const seen = new Map<string, string>()
  for (const raw of values) {
    const clean = typeof raw === 'string' ? raw.trim().replace(/\s+/g, ' ') : ''
    if (!clean) continue
    const key = clean.toLowerCase()
    if (!seen.has(key)) seen.set(key, clean)
  }
  return [...seen.values()].sort((a, b) => a.localeCompare(b, 'en', { sensitivity: 'base' }))
}

async function fetchBackendAcademicOptions(role: 'Student' | 'Faculty', signal?: AbortSignal) {
  const endpoint =
    role === 'Faculty'
      ? '/api/v1/admin/faculty-enrollment/academic-options'
      : '/api/v1/admin/enrollment/academic-options'
  const token = getCsrfToken()
  const response = await fetch(endpoint, {
    credentials: 'include',
    headers: { Accept: 'application/json', ...(token ? { 'X-CSRF-Token': token } : {}) },
    signal,
  })
  if (!response.ok) return null
  const payload = (await response.json().catch(() => null)) as {
    success?: boolean
    data?: { programs?: string[]; strands?: string[]; yearLevels?: string[]; departments?: string[] }
  } | null
  if (!payload?.success || !payload.data) return null
  return payload.data
}

/**
 * Loads maintained academic options from backend endpoints without duplicating hardcoded lists.
 * Falls back cleanly to maintained catalog programs/strands and active directory programs.
 */
export function useAcademicOptions(
  role: 'Student' | 'Faculty',
  extraOptions?: { programs?: string[]; yearLevels?: string[]; departments?: string[] },
): AcademicOptionsResult {
  const [programs, setPrograms] = useState<string[]>([])
  const [strands, setStrands] = useState<string[]>([])
  const [departments, setDepartments] = useState<string[]>([])
  const [yearLevels, setYearLevels] = useState<string[]>([...YEAR_GRADE_LEVEL_OPTIONS])
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    const controller = new AbortController()
    let active = true
    setLoading(true)

    void (async () => {
      try {
        const direct = await fetchBackendAcademicOptions(role, controller.signal).catch(() => null)
        if (!active) return
        if (direct) {
          setStrands(dedupeOptions(direct.strands ?? []))
          setPrograms(dedupeOptions([...(direct.programs ?? []), ...(direct.strands ?? [])]))
          setDepartments(dedupeOptions(direct.departments ?? direct.programs ?? []))
          if (direct.yearLevels?.length) setYearLevels(dedupeOptions(direct.yearLevels))
          setLoading(false)
          return
        }

        const [catalogResult, directoryPrograms] = await Promise.all([
          typeof enhancedCatalog?.options === 'function'
            ? enhancedCatalog.options(false).catch(() => null)
            : Promise.resolve(null),
          typeof usersApi?.programs === 'function'
            ? usersApi.programs('').catch(() => [] as string[])
            : Promise.resolve([] as string[]),
        ])
        if (!active) return

        const catalogPrograms = [
          ...(catalogResult?.programs ?? []).filter(p => p.status === 'Active').map(p => p.code || p.name),
          ...(catalogResult?.courses ?? []).filter(c => c.status === 'Active').map(c => c.code || c.name),
        ]
        const merged = dedupeOptions([...catalogPrograms, ...directoryPrograms])
        setPrograms(merged)
        setDepartments(merged)
      } finally {
        if (active) setLoading(false)
      }
    })()

    return () => {
      active = false
      controller.abort()
    }
  }, [role])

  const mergedPrograms = useMemo(
    () => dedupeOptions([...programs, ...(extraOptions?.programs ?? [])]),
    [programs, extraOptions?.programs],
  )
  const mergedDepartments = useMemo(
    () => dedupeOptions([...departments, ...(extraOptions?.departments ?? [])]),
    [departments, extraOptions?.departments],
  )
  const mergedYears = useMemo(
    () => (extraOptions?.yearLevels?.length ? dedupeOptions([...YEAR_GRADE_LEVEL_OPTIONS, ...extraOptions.yearLevels]) : yearLevels),
    [yearLevels, extraOptions?.yearLevels],
  )

  return {
    programs: mergedPrograms,
    strands,
    departments: mergedDepartments,
    yearLevels: mergedYears,
    loading,
  }
}

export function matchesMaintainedOption(value: string, options: string[]): string | null {
  const clean = value.trim().toLowerCase()
  if (!clean) return null
  return options.find(opt => opt.toLowerCase() === clean) ?? null
}
