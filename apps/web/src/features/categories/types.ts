export type CategoryCompartment = { column: number; row: number }

export type Category = {
  categoryId: number
  categoryName: string
  description: string
  shelfLocation: string
  shelfColumn: number
  shelfRow: number
  shelfCompartments?: CategoryCompartment[]
  totalBooksCount: number
  totalThesisCount: number
  createdAt: string
  updatedAt: string | null
}

export type CategoryPayload = {
  categoryName: string
  description: string
  shelfLocation: string
  shelfColumn: number
  shelfRow: number
  shelfCompartments?: CategoryCompartment[]
}

export type CategoryShelfSync = {
  bookCopies: number
  movedBookCopies: number
  researchCopies: number
  movedResearchCopies: number
}

export type CategorySaveResult = Category & Partial<CategoryShelfSync>
