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

export const COLLEGE_YEAR_LEVELS = ['1st Year', '2nd Year', '3rd Year', '4th Year'] as const
export const SHS_GRADE_LEVELS = ['Grade 11', 'Grade 12'] as const

const PROGRAM_ABBREVIATIONS: Record<string, string> = {
  bsit: 'Bachelor of Science in Information Technology',
  bstm: 'Bachelor of Science in Tourism Management',
  bshm: 'Bachelor of Science in Hospitality Management',
}

export type AcademicOptionsResult = {
  programs: string[]
  collegePrograms: string[]
  strands: string[]
  yearLevels: string[]
  departments: string[]
  facultyIdPrefix: string
  authoritative: boolean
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

function dedupePreserveOrder(values: Array<string | null | undefined>): string[] {
  const seen = new Set<string>()
  const out: string[] = []
  for (const raw of values) {
    const clean = typeof raw === 'string' ? raw.trim().replace(/\s+/g, ' ') : ''
    if (!clean) continue
    const key = clean.toLowerCase()
    if (!seen.has(key)) {
      seen.add(key)
      out.push(clean)
    }
  }
  return out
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
    data?: {
      programs?: string[]
      strands?: string[]
      yearLevels?: string[]
      departments?: string[]
      facultyIdPrefix?: string
    }
  } | null
  if (!payload?.success || !payload.data) return null
  return payload.data
}

/**
 * Loads maintained academic options from authoritative backend endpoints.
 * Falls back cleanly to maintained catalog programs/strands and active directory programs when unavailable.
 */
export function useAcademicOptions(
  role: 'Student' | 'Faculty',
  extraOptions?: { programs?: string[]; yearLevels?: string[]; departments?: string[] },
): AcademicOptionsResult {
  const [collegePrograms, setCollegePrograms] = useState<string[]>([])
  const [strands, setStrands] = useState<string[]>([])
  const [programs, setPrograms] = useState<string[]>([])
  const [departments, setDepartments] = useState<string[]>([])
  const [yearLevels, setYearLevels] = useState<string[]>([...YEAR_GRADE_LEVEL_OPTIONS])
  const [facultyIdPrefix, setFacultyIdPrefix] = useState('OMC')
  const [authoritative, setAuthoritative] = useState(false)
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
          const nextCollege = dedupePreserveOrder(direct.programs ?? [])
          const nextStrands = dedupePreserveOrder(direct.strands ?? [])
          setCollegePrograms(nextCollege)
          setStrands(nextStrands)
          setPrograms(dedupePreserveOrder([...nextCollege, ...nextStrands]))
          setDepartments(dedupeOptions(direct.departments ?? []))
          if (direct.yearLevels?.length) setYearLevels(dedupePreserveOrder(direct.yearLevels))
          if (direct.facultyIdPrefix) setFacultyIdPrefix(direct.facultyIdPrefix)
          setAuthoritative(true)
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
        setDepartments(role === 'Faculty' ? dedupeOptions(directoryPrograms) : merged)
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
    () => dedupePreserveOrder([...programs, ...(extraOptions?.programs ?? [])]),
    [programs, extraOptions?.programs],
  )
  const mergedDepartments = useMemo(
    () => dedupeOptions([...departments, ...(extraOptions?.departments ?? [])]),
    [departments, extraOptions?.departments],
  )
  const mergedYears = useMemo(
    () => (extraOptions?.yearLevels?.length ? dedupePreserveOrder([...yearLevels, ...extraOptions.yearLevels]) : yearLevels),
    [yearLevels, extraOptions?.yearLevels],
  )

  return {
    programs: mergedPrograms,
    collegePrograms,
    strands,
    departments: mergedDepartments,
    yearLevels: mergedYears,
    facultyIdPrefix,
    authoritative,
    loading,
  }
}

export function matchesMaintainedOption(value: string, options: string[]): string | null {
  const clean = value.trim().toLowerCase()
  if (!clean) return null
  const exact = options.find(opt => opt.toLowerCase() === clean)
  if (exact) return exact
  const expanded = PROGRAM_ABBREVIATIONS[clean]
  if (expanded) {
    const matchedExpanded = options.find(opt => opt.toLowerCase() === expanded.toLowerCase())
    if (matchedExpanded) return matchedExpanded
  }
  return null
}

/**
 * Filters Year/Grade Level choices to match backend college vs SHS strand rules:
 * college programs require 1st–4th Year; SHS strands require Grade 11–12.
 */
export function filterYearLevelsForProgram(
  selectedProgram: string,
  collegePrograms: string[],
  strands: string[],
  allYearLevels: string[],
): string[] {
  const clean = selectedProgram.trim().toLowerCase()
  if (!clean) return allYearLevels

  const isStrand = strands.some(s => s.toLowerCase() === clean)
  if (isStrand) {
    const shs = allYearLevels.filter(level => /^grade\s+/i.test(level))
    return shs.length ? shs : [...SHS_GRADE_LEVELS]
  }

  const isCollege =
    clean in PROGRAM_ABBREVIATIONS || collegePrograms.some(p => p.toLowerCase() === clean)
  if (isCollege) {
    const college = allYearLevels.filter(level => /year$/i.test(level))
    return college.length ? college : [...COLLEGE_YEAR_LEVELS]
  }

  return allYearLevels
}
