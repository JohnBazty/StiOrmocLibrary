/**
 * Formats a borrower-visible label for an available copy without exposing
 * accession numbers or internal barcodes.
 * When multiple copies share the same condition, distinguishes them by ordinal.
 */
export function formatBorrowerCopyLabel<T extends { copyId: number; condition?: string | null }>(
  copy: T,
  allCopies: readonly T[],
): { primary: string; conditionLabel: string; ordinalLabel: string | null } {
  const condition = copy.condition?.trim() || 'Condition not recorded'
  const sameCondition = allCopies.filter(
    (entry) => (entry.condition?.trim() || 'Condition not recorded') === condition,
  )
  if (sameCondition.length > 1) {
    const position = sameCondition.findIndex((entry) => entry.copyId === copy.copyId) + 1
    const ordinal = position > 0 ? position : 1
    return {
      primary: `${condition} (Copy ${ordinal} of ${sameCondition.length})`,
      conditionLabel: condition,
      ordinalLabel: `Copy ${ordinal} of ${sameCondition.length}`,
    }
  }
  return {
    primary: condition,
    conditionLabel: condition,
    ordinalLabel: null,
  }
}
