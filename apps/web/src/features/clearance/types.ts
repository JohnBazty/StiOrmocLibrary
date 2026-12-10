export type ClearanceGroup = 'All' | 'BSIT' | 'BSHM' | 'BSTM' | 'Grade 11' | 'Grade 12'
export type ClearanceWindow = { id: number; group: ClearanceGroup; startsAt: string; endsAt: string; version: number; status: 'Upcoming' | 'Open' | 'Closed' }
export type ClearanceSchedule = {
  termId: number | null; academicYear?: string; termName?: string; deadlineAt: string | null; version: number
  windows?: ClearanceWindow[]; group?: ClearanceGroup | null; selected?: ClearanceWindow | null
}
export type ClearanceScheduleInput = { termId: number; id?: number | null; version: number; group: ClearanceGroup; startsAt: string; endsAt: string; requestKey?: string }
export type ClearanceRecord = {
  schedule?: ClearanceSchedule | null
  student: { userId: number; schoolId: string; name: string; program: string | null; section: string | null; accountStatus: string }
  status: 'Cleared' | 'Not Cleared'; computedStatus: 'Cleared' | 'Not Cleared'; reason: string; checkedAt: string
  summary: { activeLoans: number; unpaidOverdueFines: number; unpaidReplacementCharges: number; totalOutstanding: number; blockCount: number }
  loans: Array<{ transactionId: number; title: string; accessionNumber: string | null; status: string; borrowedAt: string | null; dueAt: string | null; overdueHours: number; currentFine: number }>
  fines: Array<{ fineId: number; transactionId: number | null; title: string; amount: number; basis: string; overdueUnits: number; rate: number; appliedAt: string; notes: string | null }>
  lostBooks: Array<{ lostBookReportId: number; transactionId: number; titleId: number | null; title: string; status: string; chargeResolution: string; resolutionReason: string | null; quotationId: number | null; quotedAmount: number | null; titlePrice?: number | null; replacementCharge: number; paymentStatus: string; reportedAt: string; verifiedAt: string | null; replacementDeadlineDays?: number | null; replacementDueAt?: string | null }>
  activeOverride: null | { overrideId: number; status: string; reason: string; appliedAt: string; expiresAt: string | null; appliedBy: string }
  overrideHistory: Array<{ overrideId: number; status: string; reason: string; appliedAt: string; expiresAt: string | null; revokedAt: string | null; revocationReason: string | null; appliedBy: string; revokedBy: string | null }>
}
export type PendingLostReport = { lostBookReportId: number; userId: number; schoolId: string; borrowerName: string; role: string; title: string; reportedAt: string }
export type ClearanceList = { summary: { totalStudents: number; cleared: number; pending: number; activeOverrides: number }; pendingLostReports: PendingLostReport[]; items: ClearanceRecord[]; pagination: { page: number; limit: number; total: number; totalPages: number } }

export type CustomSettlementOption = {
  id: string
  label: string
  description: string | null
  enabled: boolean
}

export type LostBookPolicySnapshot = {
  allowReplaceCopy: boolean
  allowPayBookPrice: boolean
  requireSameTitleEdition: boolean
  replacementDeadlineDays: number | null
  allowSupplierQuotationFallback: boolean
  borrowerInstructions: string | null
  customSettlementOptions?: CustomSettlementOption[]
}
export type LostBookSettings = LostBookPolicySnapshot & {
  version: number
  updatedAt: string | null
  updatedByName: string | null
}
export type LostBookPolicy = LostBookPolicySnapshot & {
  updatedAt: string | null
}
export type LostBookSettingEvent = {
  eventId: number
  version: number
  snapshot: LostBookPolicySnapshot
  reason: string
  actorName: string | null
  createdAt: string
}
export type AdminLostBookSettingsPayload = {
  settings: LostBookSettings
  history: LostBookSettingEvent[]
}
export type UpdateLostBookSettingsInput = LostBookPolicySnapshot & {
  version: number
  reason: string
}
