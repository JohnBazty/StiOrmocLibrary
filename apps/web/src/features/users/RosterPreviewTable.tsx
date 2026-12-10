import { Fragment, useState } from 'react'
import { Button } from '../../components/ui'
import type { RosterPreview, RosterRowOverride } from './enrollment-api'

const pageSize = 50
const inlineInput =
  'min-h-9 w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-sm text-slate-900 outline-none focus:border-[#0b5ea2] focus:ring-2 focus:ring-[#0b5ea2]/15 dark:border-slate-600 dark:bg-slate-900 dark:text-slate-100'

export function rosterRowKey(sheetName: string, rowNumber: number) {
  return `${sheetName}:${rowNumber}`
}

export function RosterPreviewTable({
  preview,
  role = 'Student',
  excludedRows,
  onToggleExcludeRow,
  rowOverrides,
  onSaveRowOverride,
}: {
  preview: RosterPreview
  role?: 'Student' | 'Faculty'
  excludedRows?: ReadonlySet<string>
  onToggleExcludeRow?: (key: string) => void
  rowOverrides?: Record<string, RosterRowOverride>
  onSaveRowOverride?: (key: string, next: RosterRowOverride | null) => void
}) {
  const [sheetIndex, setSheetIndex] = useState(0)
  const [issuesOnly, setIssuesOnly] = useState(false)
  const [page, setPage] = useState(0)
  const [editingKey, setEditingKey] = useState<string | null>(null)
  const [draft, setDraft] = useState<Required<RosterRowOverride>>({
    schoolId: '',
    name: '',
    program: '',
    yearLevel: '',
    email: '',
  })

  const sheet = preview.sheets[sheetIndex]
  const rows = issuesOnly ? sheet.rows.filter(row => row.errors.length || row.warnings.length) : sheet.rows
  const offset = page * pageSize
  const number = new Intl.NumberFormat('en-PH')

  const excludedCount = excludedRows ? excludedRows.size : 0
  const activeErrorCount = excludedRows
    ? preview.sheets.reduce(
        (sum, s) =>
          sum + s.rows.filter(r => r.errors.length > 0 && !excludedRows.has(rosterRowKey(s.name, r.row))).length,
        0,
      )
    : preview.errorCount
  const activeCount = Math.max(0, preview.studentCount - excludedCount)
  const hasActions = Boolean(onToggleExcludeRow || onSaveRowOverride)
  const totalCols = sheet.headings.length + 2 + (hasActions ? 1 : 0)

  function startEdit(key: string, row: RosterPreview['sheets'][number]['rows'][number]) {
    const existing = rowOverrides?.[key]
    setDraft({
      schoolId: existing?.schoolId ?? row.data?.schoolId ?? '',
      name: existing?.name ?? row.data?.name ?? '',
      program: existing?.program ?? row.data?.program ?? '',
      yearLevel: existing?.yearLevel ?? row.data?.yearLevel ?? '',
      email: existing?.email ?? row.data?.email ?? '',
    })
    setEditingKey(key)
  }

  function saveEdit(key: string) {
    onSaveRowOverride?.(key, {
      schoolId: draft.schoolId.trim(),
      name: draft.name.trim(),
      program: draft.program.trim(),
      yearLevel: draft.yearLevel.trim(),
      email: draft.email.trim(),
    })
    setEditingKey(null)
  }

  return (
    <section aria-label="Roster preview" className="min-w-0 space-y-3 rounded-xl border border-current/20 p-3 sm:p-4">
      <h3 className="font-bold">Roster preview</h3>
      <p role="status" className="text-sm">
        <strong>
          {number.format(activeCount)} {role === 'Faculty' ? 'Faculty members' : 'students'}{' '}
          {excludedCount > 0 ? 'to import.' : 'in the file.'}
        </strong>{' '}
        The count uses unique {role === 'Faculty' ? 'Faculty' : 'Student'} IDs.
        {excludedCount > 0 ? ` (${number.format(excludedCount)} row${excludedCount === 1 ? '' : 's'} removed.)` : ''}
      </p>
      {activeErrorCount > 0 && (
        <p className="text-sm font-semibold text-red-700 dark:text-red-300">
          Fix or remove {number.format(activeErrorCount)} rows with errors before importing.
        </p>
      )}
      {preview.warningCount > 0 && (
        <div
          role="status"
          className="space-y-1 rounded-xl border border-red-300 bg-red-50 p-3 text-sm text-red-950 dark:border-red-800 dark:bg-red-950/50 dark:text-red-100"
        >
          <p className="font-bold">
            {number.format(preview.warningCount)}{' '}
            {role === 'Faculty'
              ? preview.warningCount === 1
                ? 'Faculty member needs'
                : 'Faculty members need'
              : preview.warningCount === 1
                ? 'student needs'
                : 'students need'}{' '}
            an Ormoc school email
          </p>
          <p>They can register once their Ormoc email is added.</p>
          {activeErrorCount === 0 && (
            <p>
              {activeCount === 1
                ? role === 'Faculty'
                  ? 'This Faculty member can still be imported.'
                  : 'This student can still be imported.'
                : `All ${number.format(activeCount)} ${role === 'Faculty' ? 'Faculty members' : 'students'} can still be imported.`}
            </p>
          )}
        </div>
      )}
      <div className="flex flex-wrap items-center gap-3 text-sm">
        {preview.sheets.length > 1 && (
          <label className="flex items-center gap-2">
            Sheet
            <select
              className="max-w-full rounded-lg border border-current/30 bg-white p-2 dark:bg-slate-900"
              value={sheetIndex}
              onChange={event => {
                setSheetIndex(Number(event.target.value))
                setPage(0)
                setEditingKey(null)
              }}
            >
              {preview.sheets.map((item, index) => (
                <option key={item.name} value={index}>
                  {item.name}
                </option>
              ))}
            </select>
          </label>
        )}
        <label className="flex min-h-11 items-center gap-2">
          <input
            type="checkbox"
            checked={issuesOnly}
            onChange={event => {
              setIssuesOnly(event.target.checked)
              setPage(0)
            }}
          />
          Show rows that need attention
        </label>
      </div>
      {rows.length > 0 ? (
        <>
          <div
            className="max-h-[28rem] max-w-full overflow-auto rounded-lg border border-current/15"
            tabIndex={0}
            role="region"
            aria-label="Scrollable roster data"
          >
            <table className="w-full text-left text-sm">
              <caption className="sr-only">{sheet.name} roster data</caption>
              <thead className="sticky top-0 bg-slate-100 dark:bg-slate-800">
                <tr>
                  <th scope="col" className="p-2">
                    Row
                  </th>
                  {sheet.headings.map((heading, index) => (
                    <th scope="col" key={index} className="whitespace-nowrap p-2">
                      {heading}
                    </th>
                  ))}
                  <th scope="col" className="p-2">
                    Review
                  </th>
                  {hasActions ? (
                    <th scope="col" className="p-2">
                      Action
                    </th>
                  ) : null}
                </tr>
              </thead>
              <tbody>
                {rows.slice(offset, offset + pageSize).map(row => {
                  const key = rosterRowKey(sheet.name, row.row)
                  const removed = Boolean(excludedRows?.has(key))
                  const isEditing = editingKey === key
                  const isEdited = Boolean(rowOverrides?.[key])
                  return (
                    <Fragment key={row.row}>
                      <tr className={`border-t border-current/10 ${removed ? 'opacity-50 line-through' : ''}`}>
                        <th scope="row" className="p-2 tabular-nums">
                          {row.row}
                        </th>
                        {row.cells.map((cell, index) => (
                          <td key={index} className="min-w-24 break-words p-2">
                            {cell || '—'}
                          </td>
                        ))}
                        <td className="min-w-36 p-2">
                          {removed ? (
                            <p className="text-xs font-semibold text-slate-600 dark:text-slate-300">Removed from import</p>
                          ) : (
                            <>
                              {row.errors.length > 0 && (
                                <p className="text-red-700 dark:text-red-300">{row.errors.join(' ')}</p>
                              )}
                              {row.warnings.length > 0 && (
                                <p className="text-amber-800 dark:text-amber-300">{row.warnings.join(' ')}</p>
                              )}
                              {row.status && <p>{row.status}</p>}
                              {!row.status && !row.errors.length && !row.warnings.length && (
                                <span>{isEdited ? 'Ready (edited)' : 'Ready'}</span>
                              )}
                            </>
                          )}
                        </td>
                        {hasActions ? (
                          <td className="whitespace-nowrap p-2">
                            <div className="flex items-center gap-1.5">
                              {onSaveRowOverride && !removed ? (
                                <Button
                                  type="button"
                                  size="sm"
                                  variant={isEditing ? 'primary' : 'secondary'}
                                  onClick={() => (isEditing ? setEditingKey(null) : startEdit(key, row))}
                                >
                                  {isEditing ? 'Close' : 'Edit'}
                                </Button>
                              ) : null}
                              {onSaveRowOverride && isEdited && !removed ? (
                                <Button
                                  type="button"
                                  size="sm"
                                  variant="ghost"
                                  onClick={() => {
                                    onSaveRowOverride(key, null)
                                    if (isEditing) setEditingKey(null)
                                  }}
                                >
                                  Reset
                                </Button>
                              ) : null}
                              {onToggleExcludeRow ? (
                                <Button
                                  type="button"
                                  size="sm"
                                  variant={removed ? 'secondary' : 'ghost'}
                                  onClick={() => {
                                    if (isEditing) setEditingKey(null)
                                    onToggleExcludeRow(key)
                                  }}
                                >
                                  {removed ? 'Undo' : 'Remove'}
                                </Button>
                              ) : null}
                            </div>
                          </td>
                        ) : null}
                      </tr>
                      {isEditing ? (
                        <tr className="border-t border-[#0b5ea2]/20 bg-[#f0f7ff]/70 dark:bg-slate-800/70">
                          <td colSpan={totalCols} className="p-3">
                            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
                              <label className="text-xs font-semibold">
                                {role === 'Faculty' ? 'Faculty ID' : 'Student ID'}
                                <input
                                  aria-label={`Edit row ${row.row} ${role === 'Faculty' ? 'Faculty ID' : 'Student ID'}`}
                                  className={`${inlineInput} mt-1`}
                                  value={draft.schoolId}
                                  onChange={event => setDraft(prev => ({ ...prev, schoolId: event.target.value }))}
                                />
                              </label>
                              <label className="text-xs font-semibold">
                                Full name
                                <input
                                  aria-label={`Edit row ${row.row} Full name`}
                                  className={`${inlineInput} mt-1`}
                                  value={draft.name}
                                  onChange={event => setDraft(prev => ({ ...prev, name: event.target.value }))}
                                />
                              </label>
                              <label className="text-xs font-semibold">
                                {role === 'Faculty' ? 'Department' : 'Program / strand'}
                                <input
                                  aria-label={`Edit row ${row.row} ${role === 'Faculty' ? 'Department' : 'Program / strand'}`}
                                  className={`${inlineInput} mt-1`}
                                  value={draft.program}
                                  onChange={event => setDraft(prev => ({ ...prev, program: event.target.value }))}
                                />
                              </label>
                              <label className="text-xs font-semibold">
                                Level {role === 'Faculty' ? '(optional)' : ''}
                                <input
                                  aria-label={`Edit row ${row.row} Level`}
                                  className={`${inlineInput} mt-1`}
                                  value={draft.yearLevel}
                                  onChange={event => setDraft(prev => ({ ...prev, yearLevel: event.target.value }))}
                                />
                              </label>
                              <label className="text-xs font-semibold">
                                Campus email
                                <input
                                  aria-label={`Edit row ${row.row} Campus email`}
                                  className={`${inlineInput} mt-1`}
                                  value={draft.email}
                                  onChange={event => setDraft(prev => ({ ...prev, email: event.target.value }))}
                                />
                              </label>
                            </div>
                            <div className="mt-3 flex flex-wrap justify-end gap-2">
                              <Button type="button" size="sm" variant="secondary" onClick={() => setEditingKey(null)}>
                                Cancel
                              </Button>
                              <Button type="button" size="sm" onClick={() => saveEdit(key)}>
                                Save row
                              </Button>
                            </div>
                          </td>
                        </tr>
                      ) : null}
                    </Fragment>
                  )
                })}
              </tbody>
            </table>
          </div>
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <span aria-live="polite">
              {number.format(offset + 1)}–{number.format(Math.min(offset + pageSize, rows.length))} of{' '}
              {number.format(rows.length)} rows
            </span>
            <Button type="button" variant="secondary" disabled={page === 0} onClick={() => setPage(page - 1)}>
              Previous
            </Button>
            <Button
              type="button"
              variant="secondary"
              disabled={offset + pageSize >= rows.length}
              onClick={() => setPage(page + 1)}
            >
              Next
            </Button>
          </div>
        </>
      ) : (
        <p className="text-sm">No rows need attention on this sheet.</p>
      )}
    </section>
  )
}
