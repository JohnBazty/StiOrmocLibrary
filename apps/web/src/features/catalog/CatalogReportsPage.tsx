import { useState } from 'react'
import { PageHeader, SectionCard } from '../../components/ui'
import { ExportMenu } from '../../components/ExportMenu'
import { OperationalReports } from './OperationalReports'
import { dashboardApi } from '../dashboard/dashboard-api'

export function CatalogReportsPage() {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  async function downloadDashboardSummary() {
    setBusy(true)
    setError('')
    try {
      await dashboardApi.downloadAdminSummary()
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Export failed.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="space-y-6 text-[#0b5ea2] dark:text-white">
      <PageHeader eyebrow="Library records" title="Reports" />
      {error && (
        <p role="alert" className="rounded-xl bg-[#b42318] p-3 text-white">
          {error}
        </p>
      )}

      <section aria-labelledby="reports-dashboard-summary-heading" className="space-y-3">
        <div>
          <p className="text-[11px] font-bold uppercase tracking-[0.14em] text-[#0b5ea2] dark:text-[#93c5fd]">
            Section 1
          </p>
          <h2
            id="reports-dashboard-summary-heading"
            className="text-lg font-bold text-[var(--sl-text-header)]"
          >
            Dashboard summary
          </h2>
        </div>
        <SectionCard className="space-y-3 p-5">
          <h3 className="font-bold">Current operational dashboard summary</h3>
          <p className="text-sm text-[var(--sl-text-secondary)]">
            Current library totals. Date filters in Operational reports do not apply to this summary.
          </p>
          <ExportMenu
            label="Export dashboard summary"
            disabled={busy}
            exports={[
              {
                label: 'Dashboard summary PDF',
                onSelect: () => void downloadDashboardSummary(),
              },
            ]}
          />
        </SectionCard>
      </section>

      <section aria-labelledby="reports-operational-heading" className="space-y-3">
        <div>
          <p className="text-[11px] font-bold uppercase tracking-[0.14em] text-[#0b5ea2] dark:text-[#93c5fd]">
            Section 2
          </p>
          <h2
            id="reports-operational-heading"
            className="text-lg font-bold text-[var(--sl-text-header)]"
          >
            Operational reports
          </h2>
        </div>
        <OperationalReports />
      </section>
    </div>
  )
}
