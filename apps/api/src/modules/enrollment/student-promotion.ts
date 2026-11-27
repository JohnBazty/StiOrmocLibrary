export interface PromotionOutcome {
  previousYearLevel: string
  nextYearLevel: string
  promoted: boolean
  graduating: boolean
}

const YEAR_SEQUENCE: ReadonlyArray<{ match: RegExp; next: string; graduating?: boolean }> = [
  { match: /^(?:grade\s*)?11$/i, next: 'Grade 12' },
  { match: /^(?:grade\s*)?12$/i, next: 'Graduating (Grade 12)', graduating: true },
  { match: /^(?:1|1st(?:\s*year)?|first\s*year)$/i, next: '2nd Year' },
  { match: /^(?:2|2nd(?:\s*year)?|second\s*year)$/i, next: '3rd Year' },
  { match: /^(?:3|3rd(?:\s*year)?|third\s*year)$/i, next: '4th Year' },
  { match: /^(?:4|4th(?:\s*year)?|fourth\s*year)$/i, next: 'Graduating (4th Year)', graduating: true },
]

/**
 * Student Import Option 1: compute the promoted year level for a returning student
 * entering a new academic year (Option 2 auto-deactivation is intentionally excluded).
 */
export function promoteYearLevel(previousYearLevel: string | null | undefined, sameAcademicYear = false): PromotionOutcome | null {
  const cleaned = String(previousYearLevel ?? '').trim().replace(/\s+/g, ' ')
  if (!cleaned) return null
  if (sameAcademicYear) {
    return { previousYearLevel: cleaned, nextYearLevel: cleaned, promoted: false, graduating: false }
  }
  const rule = YEAR_SEQUENCE.find((entry) => entry.match.test(cleaned))
  if (!rule) {
    return { previousYearLevel: cleaned, nextYearLevel: cleaned, promoted: false, graduating: false }
  }
  return {
    previousYearLevel: cleaned,
    nextYearLevel: rule.next,
    promoted: true,
    graduating: Boolean(rule.graduating),
  }
}
