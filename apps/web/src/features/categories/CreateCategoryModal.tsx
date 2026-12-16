import { RequiredMark } from '../../components/ui'
import { createPortal } from 'react-dom'
import { type FormEvent, useEffect, useId, useMemo, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { ArrowDown, ArrowRight, Check, X } from 'lucide-react'
import type { Category, CategoryCompartment, CategoryPayload } from './types'
import { confirmLeave, UnsavedGuard } from '../../components/UnsavedChanges'
import { useConfirmSave } from '../../components/ConfirmSaveDialog'

const inputClass = 'h-11 w-full rounded-xl border border-[#0b5ea2]/20 bg-[#FFFFFF] px-3 text-sm text-[#0b5ea2] outline-none focus:border-[#0b5ea2] focus:ring-4 focus:ring-[#0b5ea2]/10'
export const addShelfFromCategoryPath = '/librarian/maintenance?tab=locations&addShelf=1'

type ShelfOption = {
  id: number
  label: string
  columnCount: number
  rowCount: number
  compartments?: Array<{ column: number; row: number; remaining: number | null; status: string }>
}

function compartmentKey(item: CategoryCompartment) {
  return `${item.column}:${item.row}`
}

function sortCompartments(list: CategoryCompartment[]): CategoryCompartment[] {
  return [...list].sort((a, b) => (a.column - b.column) || (a.row - b.row))
}

function initialCompartmentsFor(category: Category | null, shelfLabel: string, shelf?: ShelfOption): CategoryCompartment[] {
  if (category && category.shelfLocation === shelfLabel) {
    const raw = category.shelfCompartments?.length
      ? category.shelfCompartments
      : [{ column: category.shelfColumn, row: category.shelfRow }]
    const valid = shelf
      ? raw.filter((item) => item.column >= 1 && item.column <= shelf.columnCount && item.row >= 1 && item.row <= shelf.rowCount)
      : raw
    if (valid.length) return sortCompartments(valid)
  }
  return [{ column: 1, row: 1 }]
}

export function CreateCategoryModal({ category, initialName, shelves, saving, errors, onSubmit, onClose }: {
  category: Category | null
  /** Pre-filled name for a new category, for example a subject from a book lookup. */
  initialName?: string
  shelves: ShelfOption[]
  saving: boolean
  errors: Record<string, string>
  onSubmit: (payload: CategoryPayload) => Promise<void>
  onClose: () => void
}) {
  const navigate = useNavigate()
  const shelfId = useId()
  const currentShelfIsManaged = !category || shelves.some((shelf) => shelf.label === category.shelfLocation)
  const initialShelfLabel = currentShelfIsManaged ? category?.shelfLocation ?? '' : ''
  const [shelfLabel, setShelfLabel] = useState(initialShelfLabel)
  const selectedShelf = shelves.find((shelf) => shelf.label === shelfLabel)
  const [selectedCompartments, setSelectedCompartments] = useState<CategoryCompartment[]>(() =>
    initialCompartmentsFor(category, initialShelfLabel, shelves.find((shelf) => shelf.label === initialShelfLabel)),
  )

  useEffect(() => {
    if (!selectedShelf) return
    setSelectedCompartments((current) => {
      const valid = current.filter(
        (item) => item.column >= 1 && item.column <= selectedShelf.columnCount && item.row >= 1 && item.row <= selectedShelf.rowCount,
      )
      return valid.length ? valid : [{ column: 1, row: 1 }]
    })
  }, [selectedShelf])

  const selectedKeys = useMemo(() => new Set(selectedCompartments.map(compartmentKey)), [selectedCompartments])
  const sortedSelection = useMemo(() => sortCompartments(selectedCompartments), [selectedCompartments])
  const totalGridCells = selectedShelf ? selectedShelf.columnCount * selectedShelf.rowCount : 0
  const { ask, dialog } = useConfirmSave()

  function handleShelfChange(nextLabel: string) {
    setShelfLabel(nextLabel)
    const nextShelf = shelves.find((shelf) => shelf.label === nextLabel)
    setSelectedCompartments(initialCompartmentsFor(category, nextLabel, nextShelf))
  }

  function toggleCompartment(column: number, row: number) {
    const key = `${column}:${row}`
    setSelectedCompartments((current) => {
      if (current.some((item) => compartmentKey(item) === key)) {
        return current.filter((item) => compartmentKey(item) !== key)
      }
      return sortCompartments([...current, { column, row }])
    })
  }

  function selectAllCompartments() {
    if (!selectedShelf) return
    const all: CategoryCompartment[] = []
    for (let column = 1; column <= selectedShelf.columnCount; column += 1) {
      for (let row = 1; row <= selectedShelf.rowCount; row += 1) {
        all.push({ column, row })
      }
    }
    setSelectedCompartments(all)
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!sortedSelection.length) return
    const data = new FormData(event.currentTarget)
    const primary = sortedSelection[0]
    const payload: CategoryPayload = {
      categoryName: String(data.get('categoryName') ?? ''),
      description: String(data.get('description') ?? ''),
      shelfLocation: String(data.get('shelfLocation') ?? ''),
      shelfColumn: primary.column,
      shelfRow: primary.row,
      shelfCompartments: sortedSelection,
    }
    ask(`${category ? 'Save changes to' : 'Create'} category ${payload.categoryName}.`, () => { void onSubmit(payload) })
  }

  const compartmentError = errors.shelfCompartments || errors.shelfColumn || errors.shelfRow

  return createPortal(<div className="fixed inset-0 z-50 flex items-center justify-center bg-[#0b5ea2]/80 p-4">
    <div role="dialog" aria-modal="true" aria-labelledby="category-record-title" className="max-h-[90vh] w-full max-w-xl overflow-y-auto rounded-2xl bg-[#FFFFFF] shadow-2xl">
      <header className="sticky top-0 z-10 flex items-start justify-between border-b border-[#0b5ea2]/15 bg-[#FFFFFF] p-5">
        <div>
          <p className="text-xs font-bold uppercase text-[#0b5ea2]">Category record</p>
          <h2 id="category-record-title" className="text-xl font-black text-[#0b5ea2]">{category ? 'Edit category' : 'Create category'}</h2>
        </div>
        <button aria-label="Close" disabled={saving} onClick={() => confirmLeave(onClose)} className="p-2 text-[#0b5ea2] disabled:opacity-40"><X /></button>
      </header>
      <UnsavedGuard className="contents" cleanOnSubmit><form onSubmit={submit} className="space-y-4 p-5">
        <p className="text-sm text-[#0b5ea2]/70">Choose a shelf and click one or more compartments for this category. Existing copies keep their assigned locations.</p>
        <label className="block"><span className="mb-1.5 block text-xs font-bold uppercase text-[#0b5ea2]">Category name<RequiredMark /></span><input name="categoryName" required maxLength={100} defaultValue={category?.categoryName ?? initialName ?? ''} className={inputClass} />{errors.categoryName ? <span className="mt-1 block text-xs font-semibold text-[#0b5ea2]">{errors.categoryName}</span> : null}</label>
        <label className="block"><span className="mb-1.5 block text-xs font-bold uppercase text-[#0b5ea2]">Description</span><textarea name="description" maxLength={255} rows={2} defaultValue={category?.description ?? ''} placeholder="What books belong in this category?" className={`${inputClass} min-h-16 py-2`} />{errors.description ? <span className="mt-1 block text-xs font-semibold text-[#0b5ea2]">{errors.description}</span> : null}</label>
        <div>
          <label htmlFor={shelfId} className="mb-1.5 block text-xs font-bold uppercase text-[#0b5ea2]">Shelf location<RequiredMark /></label>
          <select id={shelfId} aria-invalid={Boolean(errors.shelfLocation)} aria-describedby={errors.shelfLocation ? `${shelfId}-error ${shelfId}-help` : `${shelfId}-help`} name="shelfLocation" required value={shelfLabel} onChange={(event) => handleShelfChange(event.target.value)} className={inputClass}><option value="">{currentShelfIsManaged ? 'Select a shelf' : `Current location “${category?.shelfLocation}” is not managed — select a shelf`}</option>{shelves.map((shelf) => <option key={shelf.id} value={shelf.label}>{shelf.label} ({shelf.columnCount} {shelf.columnCount === 1 ? 'col' : 'cols'} × {shelf.rowCount} {shelf.rowCount === 1 ? 'row' : 'rows'})</option>)}</select>
          {errors.shelfLocation ? <p id={`${shelfId}-error`} className="mt-1 block text-xs font-semibold text-[#0b5ea2]">{errors.shelfLocation}</p> : null}
          <p id={`${shelfId}-help`} className="mt-1 text-xs text-[#0b5ea2]/65">{!shelves.length ? 'No managed shelves yet. ' : 'Need another shelf? '}<Link to={addShelfFromCategoryPath} className="font-semibold underline" onClick={(event) => { event.preventDefault(); confirmLeave(() => { onClose(); navigate(addShelfFromCategoryPath) }) }}>Add a new shelf</Link></p>
        </div>

        {selectedShelf ? (
          <div className="space-y-2.5 rounded-xl border border-[#0b5ea2]/15 bg-[#0b5ea2]/[0.03] p-3.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <p className="text-xs font-bold uppercase text-[#0b5ea2]">
                  Compartments on {selectedShelf.label}<RequiredMark />
                </p>
                <p className="text-xs text-[#0b5ea2]/70">
                  Click one or more compartments. Columns go down (<ArrowDown className="inline" size={11} aria-hidden="true" />), rows go across (<ArrowRight className="inline" size={11} aria-hidden="true" />).
                </p>
              </div>
              {totalGridCells > 1 ? (
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={selectAllCompartments}
                    disabled={sortedSelection.length === totalGridCells}
                    className="rounded-lg border border-[#0b5ea2]/25 bg-white px-2.5 py-1 text-xs font-semibold text-[#0b5ea2] hover:bg-[#0b5ea2]/10 disabled:opacity-40"
                  >
                    Select all
                  </button>
                  {sortedSelection.length > 1 ? (
                    <button
                      type="button"
                      onClick={() => setSelectedCompartments([sortedSelection[0]])}
                      className="rounded-lg border border-[#0b5ea2]/25 bg-white px-2.5 py-1 text-xs font-semibold text-[#0b5ea2] hover:bg-[#0b5ea2]/10"
                    >
                      Keep 1
                    </button>
                  ) : null}
                </div>
              ) : null}
            </div>

            <div className="overflow-x-auto pb-1">
              <div
                role="group"
                aria-label={`Compartments on ${selectedShelf.label}`}
                className="grid gap-1.5"
                style={{ gridTemplateColumns: `auto repeat(${selectedShelf.columnCount}, minmax(68px, 1fr))` }}
              >
                <div />
                {Array.from({ length: selectedShelf.columnCount }, (_, colIndex) => (
                  <div key={`col-h-${colIndex + 1}`} className="text-center text-[11px] font-bold text-[#0b5ea2]/75">
                    Col ↓ {colIndex + 1}
                  </div>
                ))}
                {Array.from({ length: selectedShelf.rowCount }, (_, rowIndex) => {
                  const row = rowIndex + 1
                  return [
                    <div key={`row-h-${row}`} className="flex items-center pr-1.5 text-[11px] font-bold text-[#0b5ea2]/75 whitespace-nowrap">
                      Row → {row}
                    </div>,
                    ...Array.from({ length: selectedShelf.columnCount }, (_, colIndex) => {
                      const column = colIndex + 1
                      const key = `${column}:${row}`
                      const isSelected = selectedKeys.has(key)
                      const cellInfo = selectedShelf.compartments?.find((c) => c.column === column && c.row === row)
                      return (
                        <button
                          key={key}
                          type="button"
                          aria-pressed={isSelected}
                          aria-label={`Column ${column}, Row ${row}${isSelected ? ', selected' : ''}`}
                          onClick={() => toggleCompartment(column, row)}
                          className={`flex min-h-11 flex-col items-center justify-center rounded-lg border px-2 py-1.5 text-xs font-bold transition ${
                            isSelected
                              ? 'border-[#0b5ea2] bg-[#0b5ea2] text-white shadow-xs'
                              : 'border-[#0b5ea2]/20 bg-white text-[#0b5ea2] hover:border-[#0b5ea2] hover:bg-[#0b5ea2]/10'
                          }`}
                        >
                          <span className="inline-flex items-center gap-1">
                            {isSelected ? <Check size={12} aria-hidden="true" /> : null}
                            C{column}·R{row}
                          </span>
                          {cellInfo && cellInfo.remaining !== null ? (
                            <span className={`text-[10px] font-medium ${isSelected ? 'text-white/85' : 'text-[#0b5ea2]/65'}`}>
                              {cellInfo.remaining} free
                            </span>
                          ) : null}
                        </button>
                      )
                    }),
                  ]
                })}
              </div>
            </div>

            {sortedSelection.length ? (
              <p className="text-xs text-[#0b5ea2]/80">
                <strong>{sortedSelection.length} {sortedSelection.length === 1 ? 'compartment' : 'compartments'} selected:</strong>{' '}
                {sortedSelection.slice(0, 8).map((item) => `C${item.column}·R${item.row}`).join(', ')}
                {sortedSelection.length > 8 ? ` +${sortedSelection.length - 8} more` : ''}
              </p>
            ) : (
              <p role="alert" className="text-xs font-semibold text-[#b42318]">
                Select at least one compartment to save this category.
              </p>
            )}

            {compartmentError ? (
              <p role="alert" className="text-xs font-semibold text-[#b42318]">{compartmentError}</p>
            ) : null}
          </div>
        ) : null}

        <div className="flex justify-end gap-2 pt-2">
          <button type="button" disabled={saving} onClick={() => confirmLeave(onClose)} className="h-11 rounded-xl border border-[#0b5ea2] bg-[#FFFFFF] px-5 font-bold text-[#0b5ea2] disabled:opacity-40">Cancel</button>
          <button disabled={saving || !selectedShelf || sortedSelection.length === 0} type="submit" className="h-11 rounded-xl bg-[#0b5ea2] px-5 font-bold text-[#FFFFFF] disabled:opacity-50">{saving ? 'Saving…' : 'Save category'}</button>
        </div>
      </form></UnsavedGuard>{dialog}
    </div>
  </div>, document.body)
}
