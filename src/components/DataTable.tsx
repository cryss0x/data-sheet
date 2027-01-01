/**
 * components/DataTable.tsx
 * -----------------------
 * The table that shows everything that has been entered.
 *
 * - A heading row, and shading that alternates so the lines are easy to follow.
 * - Every box can be edited by clicking straight into it.
 * - With "Group rows" switched on, a value that repeats on the rows below is
 *   shown once and stretched down, so a driver with three lines shows the driver
 *   name only once.
 * - Two totals lines at the bottom: one for each column, and the grand total of
 *   all the money.
 */

import { Fragment, useEffect, useRef } from 'react'
import type { CellValue, Column, DeletedRow, ListsFile, Row, SheetSettings } from '../types'
import { formatNumber, plural } from '../utils/format'
import type { GroupInfo, TotalsResult } from '../utils/totals'
import { calculateSubtotals, grandTotalLine, hasTotals, subtotalLabelSpan, totalsCellText } from '../utils/totals'
import { CellEditor } from './CellInputs'

function SelectAllCheckbox({
  checked,
  indeterminate,
  onChange,
}: {
  checked: boolean
  indeterminate: boolean
  onChange: (checked: boolean) => void
}) {
  const ref = useRef<HTMLInputElement>(null)

  useEffect(() => {
    if (ref.current) ref.current.indeterminate = indeterminate
  }, [indeterminate])

  return (
    <input
      ref={ref}
      type="checkbox"
      checked={checked}
      onChange={(event) => onChange(event.target.checked)}
      aria-label="Select all rows"
      title="Select all rows"
      className="h-5 w-5 accent-brand-700"
    />
  )
}

export function DataTable({
  columns,
  rows,
  groups,
  totals,
  settings,
  lists,
  selectedRowIds,
  onChangeCell,
  onCreateListValue,
  onToggleRow,
  onToggleAll,
  onDuplicateRow,
  onDeleteRow,
  onEditRow,
  onUndoDelete,
  deletedRows,
}: {
  columns: Column[]
  rows: Row[]
  groups: GroupInfo[]
  totals: TotalsResult
  settings: SheetSettings
  lists: ListsFile
  selectedRowIds: string[]
  onChangeCell: (rowId: string, columnId: string, value: CellValue) => void
  onCreateListValue: (listName: string, value: string) => void
  onToggleRow: (rowId: string) => void
  onToggleAll: (checked: boolean) => void
  onDuplicateRow: (rowId: string) => void
  onDeleteRow: (rowId: string) => void
  onEditRow: (rowId: string) => void
  onUndoDelete: () => void
  deletedRows: DeletedRow[]
}) {
  const rowRefs = useRef<Record<string, HTMLTableRowElement | null>>({})

  const setCell = (row: Row, columnId: string, value: CellValue) => {
    onChangeCell(row.id, columnId, value)
  }

  const focusRow = (rowId: string) => {
    const element = rowRefs.current[rowId]?.querySelector<HTMLElement>('input, select, button')
    element?.focus()
  }

  const subtotals = calculateSubtotals(columns, rows)
  const labelSpan = subtotalLabelSpan(columns)
  const lastLine = grandTotalLine(columns, settings, totals)

  const allSelected = rows.length > 0 && selectedRowIds.length === rows.length
  const someSelected = selectedRowIds.length > 0 && !allSelected

  // Which cells are covered by a cell that was stretched over them from above.
  const covered = (rowIndex: number, columnId: string) => {
    for (let back = 1; back <= rowIndex; back += 1) {
      if (groups[rowIndex - back]?.[columnId] && groups[rowIndex - back][columnId] > back) return true
    }
    return false
  }

  const leftAlign = (column: Column) =>
    column.type === 'amount' || column.type === 'quantity' ? 'text-right' : 'text-left'

  return (
    <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white shadow-sm">
      <table className="w-full border-collapse text-sm">
        <thead>
          <tr className="bg-brand-700 text-white">
            <th scope="col" className="w-10 border border-brand-800 px-2 py-2.5 text-center">
              <SelectAllCheckbox checked={allSelected} indeterminate={someSelected} onChange={onToggleAll} />
            </th>
            {columns.map((column) => (
              <th
                key={column.id}
                scope="col"
                className={`border border-brand-800 px-3 py-2.5 text-xs font-bold whitespace-nowrap ${leftAlign(column)}`}
              >
                {column.name}
              </th>
            ))}
            <th scope="col" className="border border-brand-800 px-2 py-2.5 text-xs font-bold">
              Row
            </th>
          </tr>
        </thead>

        <tbody>
          {rows.length === 0 ? (
            <tr>
              <td colSpan={columns.length + 2} className="px-4 py-10 text-center text-ink-500">
                Nothing here yet. Use the boxes above to add your first row.
              </td>
            </tr>
          ) : null}

          {rows.map((row, rowIndex) => {
            const info = groups[rowIndex] ?? {}
            const subtotal = subtotals.get(rowIndex)
            return (
              <Fragment key={row.id}>
              <tr
                ref={(element) => {
                  rowRefs.current[row.id] = element
                }}
                className={
                  selectedRowIds.includes(row.id)
                    ? 'bg-brand-50'
                    : rowIndex % 2 === 1
                      ? 'bg-slate-50'
                      : 'bg-white'
                }
              >
                <td className="border border-slate-200 px-2 py-1 text-center align-middle">
                  <input
                    type="checkbox"
                    checked={selectedRowIds.includes(row.id)}
                    onChange={() => onToggleRow(row.id)}
                    aria-label={`Select row ${rowIndex + 1}`}
                    className="h-5 w-5 accent-brand-700"
                  />
                </td>
                {columns.map((column) => {
                  if (covered(rowIndex, column.id)) return null
                  const span = settings.groupRows ? (info[column.id] ?? 1) : 1
                  return (
                    <td
                      key={column.id}
                      rowSpan={span > 1 ? span : undefined}
                      className={`border border-slate-200 px-1.5 py-1 align-middle ${
                        column.type === 'amount' || column.type === 'quantity' ? 'tabular' : ''
                      }`}
                    >
                      <CellEditor
                        column={column}
                        value={row.values[column.id]}
                        lists={lists.lists}
                        compact
                        ariaLabel={`${column.name}, row ${rowIndex + 1}`}
                        onChange={(value) => setCell(row, column.id, value)}
                        onCreateListValue={onCreateListValue}
                      />
                    </td>
                  )
                })}

                <td className="border border-slate-200 px-1 py-1 align-middle">
                  <div className="flex flex-col items-stretch gap-1">
                    <button
                      type="button"
                      onClick={() => {
                        onEditRow(row.id)
                        focusRow(row.id)
                      }}
                      className="rounded border border-slate-300 px-1.5 py-0.5 text-xs font-semibold text-ink-700 hover:bg-slate-100"
                    >
                      Edit
                    </button>
                    <button
                      type="button"
                      onClick={() => onDuplicateRow(row.id)}
                      className="rounded border border-slate-300 px-1.5 py-0.5 text-xs font-semibold text-ink-700 hover:bg-slate-100"
                    >
                      Copy
                    </button>
                    <button
                      type="button"
                      onClick={() => onDeleteRow(row.id)}
                      className="rounded border border-red-300 px-1.5 py-0.5 text-xs font-semibold text-red-700 hover:bg-red-50"
                    >
                      Delete
                    </button>
                  </div>
                </td>
              </tr>
              {subtotal ? (
                <tr className="bg-brand-50 text-sm font-bold text-brand-900">
                  <td colSpan={labelSpan + 1} className="border border-slate-300 px-3 py-2 text-right">
                    {subtotal.label}
                  </td>
                  {columns.slice(labelSpan).map((column) => (
                    <td key={column.id} className="tabular border border-slate-300 px-3 py-2 text-right">
                      {totalsCellText(column, subtotal.rows, subtotal.totals)}
                    </td>
                  ))}
                  <td className="border border-slate-300" />
                </tr>
              ) : null}
              </Fragment>
            )
          })}
        </tbody>

        {rows.length > 0 ? (
          <tfoot>
            {hasTotals(columns) ? (
              <>
                {/* The bar that names the column totals. */}
                <tr className="bg-slate-200">
                  <td colSpan={columns.length + 2} className="border border-slate-300 px-3 py-2 text-center text-xs font-black tracking-widest text-ink-900">
                    TOTALS PER COLUMN
                  </td>
                </tr>
                <tr className="bg-white">
                  <td className="border border-slate-300" />
                  {columns.map((column) => (
                    <td
                      key={column.id}
                      className={`border border-slate-300 px-3 py-2.5 text-sm font-bold ${
                        column.type === 'amount' || column.type === 'quantity' ? 'text-right tabular' : 'text-center text-ink-500'
                      }`}
                    >
                      {column.type === 'amount' || column.type === 'quantity'
                        ? totalsCellText(column, rows, totals)
                        : ''}
                    </td>
                  ))}
                  <td className="border border-slate-300" />
                </tr>

                <tr className="bg-brand-700 text-white">
                  <td colSpan={columns.length + 2} className="border border-brand-800 px-3 py-3 text-center text-sm font-black tracking-widest">
                    {lastLine.label}&nbsp;&nbsp;{formatNumber(lastLine.value)}
                  </td>
                </tr>
              </>
            ) : null}
            {settings.showRowCount ? (
              <tr className="bg-slate-100">
                <td colSpan={columns.length + 2} className="border border-slate-300 px-3 py-2 text-center text-xs font-semibold text-ink-700">
                  ROWS WITH DETAILS: {formatNumber(totals.filledRowCount)} of {formatNumber(totals.visibleRowCount)} shown
                </td>
              </tr>
            ) : null}
          </tfoot>
        ) : null}
      </table>

      {rows.length > 0 && !settings.grandTotalLabel && totals.summedColumns.some((column) => column.type === 'quantity') ? (
        <p className="border-t border-slate-200 bg-slate-50 px-4 py-2 text-xs text-ink-500">
          The grand total adds up the Amount columns only. Quantity columns (litres, trips and the like) are
          totalled above but are not part of the grand total.
        </p>
      ) : null}

      {deletedRows.length > 0 ? (
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 bg-amber-50 px-4 py-3">
          <span className="text-sm text-ink-700">
            {plural(deletedRows.length, 'row')} {deletedRows.length === 1 ? 'was' : 'were'} deleted.
          </span>
          <button
            type="button"
            onClick={onUndoDelete}
            className="rounded-lg border border-amber-400 bg-white px-4 py-2 text-sm font-bold text-amber-900 hover:bg-amber-100"
          >
            Undo the delete
          </button>
        </div>
      ) : null}
    </div>
  )
}
