import { RequiredMark } from '../../components/ui'
import { createPortal } from 'react-dom'
import { type FormEvent, useId, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { ArrowDown, ArrowRight, X } from 'lucide-react'
import type { Category, CategoryPayload } from './types'
import { confirmLeave, UnsavedGuard } from '../../components/UnsavedChanges'
import { useConfirmSave } from '../../components/ConfirmSaveDialog'

const inputClass = 'h-11 w-full rounded-xl border border-[#0b5ea2]/20 bg-[#FFFFFF] px-3 text-sm text-[#0b5ea2] outline-none focus:border-[#0b5ea2] focus:ring-4 focus:ring-[#0b5ea2]/10'
export const addShelfFromCategoryPath = '/librarian/maintenance?tab=locations&addShelf=1'

export function CreateCategoryModal({ category, initialName, shelves, saving, errors, onSubmit, onClose }: {
  category: Category | null
  /** Pre-filled name for a new category, for example a subject from a book lookup. */
  initialName?: string
  shelves: Array<{ id: number; label: string; columnCount: number; rowCount: number }>
  saving: boolean
  errors: Record<string, string>
  onSubmit: (payload: CategoryPayload) => Promise<void>
  onClose: () => void
}) {
  const navigate = useNavigate()
  const shelfId = useId()
  const currentShelfIsManaged = !category || shelves.some((shelf) => shelf.label === category.shelfLocation)
  const [shelfLabel, setShelfLabel] = useState(currentShelfIsManaged ? category?.shelfLocation ?? '' : '')
  const selectedShelf = shelves.find((shelf) => shelf.label === shelfLabel)
  const { ask, dialog } = useConfirmSave()
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const data = new FormData(event.currentTarget)
    const payload = {
      categoryName: String(data.get('categoryName') ?? ''),
      description: String(data.get('description') ?? ''),
      shelfLocation: String(data.get('shelfLocation') ?? ''),
      shelfColumn: Number(data.get('shelfColumn') ?? 1),
      shelfRow: Number(data.get('shelfRow') ?? 1),
    }
    ask(`${category ? 'Save changes to' : 'Create'} category ${payload.categoryName}.`, () => { void onSubmit(payload) })
  }

  return createPortal(<div className="fixed inset-0 z-50 flex items-center justify-center bg-[#0b5ea2]/80 p-4">
    <div role="dialog" aria-modal="true" aria-labelledby="category-record-title" className="w-full max-w-lg rounded-2xl bg-[#FFFFFF] shadow-2xl">
      <header className="flex items-start justify-between border-b border-[#0b5ea2]/15 p-5"><div><p className="text-xs font-bold uppercase text-[#0b5ea2]">Category record</p><h2 id="category-record-title" className="text-xl font-black text-[#0b5ea2]">{category ? 'Edit category' : 'Create category'}</h2></div><button aria-label="Close" disabled={saving} onClick={() => confirmLeave(onClose)} className="p-2 text-[#0b5ea2] disabled:opacity-40"><X /></button></header>
      <UnsavedGuard className="contents" cleanOnSubmit><form onSubmit={submit} className="space-y-4 p-5">
        <p className="text-sm text-[#0b5ea2]/70">Shelf, column, and row are the default for new copies. Existing copies keep their assigned locations.</p>
        <label className="block"><span className="mb-1.5 block text-xs font-bold uppercase text-[#0b5ea2]">Category name<RequiredMark /></span><input name="categoryName" required maxLength={100} defaultValue={category?.categoryName ?? initialName ?? ''} className={inputClass} />{errors.categoryName ? <span className="mt-1 block text-xs font-semibold text-[#0b5ea2]">{errors.categoryName}</span> : null}</label>
        <label className="block"><span className="mb-1.5 block text-xs font-bold uppercase text-[#0b5ea2]">Description</span><textarea name="description" maxLength={255} rows={3} defaultValue={category?.description ?? ''} placeholder="What books belong in this category?" className={`${inputClass} min-h-20 py-2`} />{errors.description ? <span className="mt-1 block text-xs font-semibold text-[#0b5ea2]">{errors.description}</span> : null}</label>
        <div>
          <label htmlFor={shelfId} className="mb-1.5 block text-xs font-bold uppercase text-[#0b5ea2]">Shelf location<RequiredMark /></label>
          <select id={shelfId} aria-invalid={Boolean(errors.shelfLocation)} aria-describedby={errors.shelfLocation ? `${shelfId}-error ${shelfId}-help` : `${shelfId}-help`} name="shelfLocation" required value={shelfLabel} onChange={(event) => setShelfLabel(event.target.value)} className={inputClass}><option value="">{currentShelfIsManaged ? 'Select a shelf' : `Current location “${category?.shelfLocation}” is not managed — select a shelf`}</option>{shelves.map((shelf) => <option key={shelf.id} value={shelf.label}>{shelf.label}</option>)}</select>
          {errors.shelfLocation ? <p id={`${shelfId}-error`} className="mt-1 block text-xs font-semibold text-[#0b5ea2]">{errors.shelfLocation}</p> : null}
          <p id={`${shelfId}-help`} className="mt-1 text-xs text-[#0b5ea2]/65">{!shelves.length ? 'No managed shelves yet. ' : 'Need another shelf? '}<Link to={addShelfFromCategoryPath} className="font-semibold underline" onClick={(event) => { event.preventDefault(); confirmLeave(() => { onClose(); navigate(addShelfFromCategoryPath) }) }}>Add a new shelf</Link></p>
        </div>
        {selectedShelf ? <div key={selectedShelf.id} className="grid gap-3 sm:grid-cols-2"><label className="block"><span className="mb-1.5 inline-flex items-center gap-1 text-xs font-bold uppercase text-[#0b5ea2]">Column <ArrowDown size={13} aria-hidden="true" /><RequiredMark /></span><select aria-required="true" name="shelfColumn" defaultValue={category?.shelfLocation===shelfLabel?category.shelfColumn:1} className={inputClass}>{Array.from({length:selectedShelf.columnCount},(_,index)=><option key={index+1} value={index+1}>Column ↓ {index+1}</option>)}</select>{errors.shelfColumn?<span className="mt-1 block text-xs font-semibold">{errors.shelfColumn}</span>:null}</label><label className="block"><span className="mb-1.5 inline-flex items-center gap-1 text-xs font-bold uppercase text-[#0b5ea2]">Row <ArrowRight size={13} aria-hidden="true" /><RequiredMark /></span><select aria-required="true" name="shelfRow" defaultValue={category?.shelfLocation===shelfLabel?category.shelfRow:1} className={inputClass}>{Array.from({length:selectedShelf.rowCount},(_,index)=><option key={index+1} value={index+1}>Row → {index+1}</option>)}</select>{errors.shelfRow?<span className="mt-1 block text-xs font-semibold">{errors.shelfRow}</span>:null}</label></div>:null}
        <div className="flex justify-end gap-2 pt-2"><button type="button" disabled={saving} onClick={() => confirmLeave(onClose)} className="h-11 rounded-xl border border-[#0b5ea2] bg-[#FFFFFF] px-5 font-bold text-[#0b5ea2] disabled:opacity-40">Cancel</button><button disabled={saving || !selectedShelf} type="submit" className="h-11 rounded-xl bg-[#0b5ea2] px-5 font-bold text-[#FFFFFF] disabled:opacity-50">{saving ? 'Saving…' : 'Save category'}</button></div>
      </form></UnsavedGuard>{dialog}
    </div>
  </div>, document.body)
}
