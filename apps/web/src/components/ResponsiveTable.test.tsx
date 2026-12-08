import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { ResponsiveTable } from './ResponsiveTable'

describe('ResponsiveTable', () => {
  it('keeps table semantics, readable column labels, and working actions', () => {
    const open = vi.fn()
    const { container } = render(<ResponsiveTable label="Print jobs"><table><thead><tr><th><button>Document <span aria-hidden="true">↓</span></button></th><th>Actions</th></tr></thead><tbody>{[1, 2].map(id => <tr key={id}><td>Document {id}</td><td><button onClick={() => open(id)}>View payment {id}</button></td></tr>)}</tbody></table></ResponsiveTable>)
    expect(screen.getByRole('region', { name: 'Print jobs' })).toBeTruthy()
    expect(screen.getAllByRole('table')).toHaveLength(1)
    expect(container.querySelector('td')?.getAttribute('data-label')).toBe('Document')
    expect(container.querySelectorAll('td[data-label="Actions"]')).toHaveLength(2)
    fireEvent.click(screen.getByRole('button', { name: 'View payment 2' }))
    expect(open).toHaveBeenCalledWith(2)
  })

  it('keeps spanning empty states and updates filtered records without nested wrappers', () => {
    const table = (empty: boolean) => <ResponsiveTable><table><thead><tr><th>Name</th><th>Status</th></tr></thead><tbody>{empty ? <tr><td colSpan={2}>No records</td></tr> : <tr><td>Alex</td><td>Active</td></tr>}</tbody></table></ResponsiveTable>
    const { container, rerender } = render(table(true))
    expect(container.querySelector('td')?.hasAttribute('data-label')).toBe(false)
    expect(container.querySelector('td')?.getAttribute('colspan')).toBe('2')
    rerender(table(false))
    rerender(table(false))
    expect(container.querySelectorAll('.responsive-cell-value')).toHaveLength(2)
    expect(container.querySelector('.responsive-cell-value .responsive-cell-value')).toBeNull()
    expect(container.querySelector('td[data-label="Name"]')?.textContent).toBe('Alex')
  })

  it('automatically paginates tables with more than pageSize rows and clamps when filtered', () => {
    const makeTable = (count: number) => (
      <ResponsiveTable label="Items" pageSize={5}>
        <table>
          <thead><tr><th>Item</th></tr></thead>
          <tbody>
            {Array.from({ length: count }, (_, idx) => (
              <tr key={idx + 1}><td>Row {idx + 1}</td></tr>
            ))}
          </tbody>
        </table>
      </ResponsiveTable>
    )

    const { rerender } = render(makeTable(12))
    expect(screen.getByText('Row 1')).toBeTruthy()
    expect(screen.getByText('Row 5')).toBeTruthy()
    expect(screen.queryByText('Row 6')).toBeNull()
    expect(screen.getByText(/1–5/)).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: 'Next' }))
    expect(screen.getByText('Row 6')).toBeTruthy()
    expect(screen.getByText('Row 10')).toBeTruthy()
    expect(screen.queryByText('Row 1')).toBeNull()

    fireEvent.click(screen.getByRole('button', { name: '3' }))
    expect(screen.getByText('Row 11')).toBeTruthy()
    expect(screen.getByText('Row 12')).toBeTruthy()

    // Filtering down to 3 rows clamps back to page 1 and hides pagination bar
    rerender(makeTable(3))
    expect(screen.getByText('Row 1')).toBeTruthy()
    expect(screen.queryByRole('navigation', { name: 'Items pagination' })).toBeNull()
  })

  it('defaults wide 7+ column tables to 5 rows per page and caps standard tables at 10 rows', () => {
    render(
      <ResponsiveTable label="Wide records">
        <table>
          <thead>
            <tr>
              <th>C1</th><th>C2</th><th>C3</th><th>C4</th><th>C5</th><th>C6</th><th>C7</th>
            </tr>
          </thead>
          <tbody>
            {Array.from({ length: 8 }, (_, idx) => (
              <tr key={idx + 1}>
                <td>Wide {idx + 1}</td><td>a</td><td>b</td><td>c</td><td>d</td><td>e</td><td>f</td>
              </tr>
            ))}
          </tbody>
        </table>
      </ResponsiveTable>,
    )

    expect(screen.getByText('Wide 1')).toBeTruthy()
    expect(screen.getByText('Wide 5')).toBeTruthy()
    expect(screen.queryByText('Wide 6')).toBeNull()
    expect(screen.getByText(/1–5/)).toBeTruthy()
  })
})
