/**
 * utils/totals.ts
 * ---------------
 * All the maths. Everything here ignores empty boxes, so blank rows never break
 * a total.
 *
 * Rules the user asked for:
 *   - A "TOTALS PER COLUMN" line adds up every Amount and every Quantity column.
 *   - A "GRAND TOTAL" line adds up the Amount columns only.
 *     Quantity columns (litres, trips, ...) are deliberately left out of it.
 */

import type { CellValue, Column, Row, SheetDocument } from '../types'
import { cellToList, cellToText, dateSortNumber, formatNumber, parseNumber } from './format'
import { isSameWord } from './normalize'

/** What we show in the totals lines under the table. */
export interface TotalsResult {
  /** A number for every Amount and Quantity column. Null for the other columns. */
  perColumn: Record<string, number | null>
  /**
   * The grand total. It adds up the Amount columns only, which is what the user
   * means by "the total of all the money".
   */
  grandTotal: number
  /** How many rows have something typed in them. */
  filledRowCount: number
  /** How many rows are in the table (after any filter). */
  visibleRowCount: number
  /** True when the document has at least one Amount column. */
  hasAmountColumns: boolean
  /** Columns that are added up, in the order they appear in the table. */
  summedColumns: Column[]
}

/** The totals for a set of rows. Pass the filtered rows so the PDF matches the screen. */
export function calculateTotals(columns: Column[], rows: Row[]): TotalsResult {
  const perColumn: Record<string, number | null> = {}
  const summedColumns: Column[] = []
  let grandTotal = 0
  let hasAmountColumns = false
  let filledRowCount = 0

  for (const column of columns) {
    perColumn[column.id] = null
    if (column.type !== 'amount' && column.type !== 'quantity') continue
    summedColumns.push(column)

    let sum = 0
    for (const row of rows) {
      const value = row.values[column.id]
      if (cellToText(value).trim() === '') continue // an empty box adds nothing
      sum += parseNumber(value)
    }
    perColumn[column.id] = sum

    // Only Amount money columns go into the grand total.
    if (column.type === 'amount') {
      hasAmountColumns = true
      grandTotal += sum
    }
  }

  for (const row of rows) {
    const hasSomething = columns.some((column) => cellToText(row.values[column.id]).trim() !== '')
    if (hasSomething) filledRowCount += 1
  }

  return {
    perColumn,
    grandTotal,
    filledRowCount,
    visibleRowCount: rows.length,
    hasAmountColumns,
    summedColumns,
  }
}

/**
 * The text shown in a totals cell. Normally the summed number, but a quantity
 * column can be set to show "how many rows were filled in" instead of a sum,
 * which is handy for columns like "Number of Trips".
 */
export function totalsCellText(column: Column, rows: Row[], totals: TotalsResult): string {
  if (column.type === 'quantity' && column.countRows) {
    return String(countFilled(rows, column.id))
  }
  const value = totals.perColumn[column.id]
  if (value === null) return ''
  return formatNumber(value)
}

/** How many rows have something typed in a column. */
export function countFilled(rows: Row[], columnId: string): number {
  let count = 0
  for (const row of rows) {
    const value = row.values[columnId]
    if (Array.isArray(value)) {
      if (value.length > 0) count += 1
    } else if (String(value ?? '').trim() !== '') {
      count += 1
    }
  }
  return count
}

/** A total that stands between the rows, for example for one month. */
export interface Subtotal {
  label: string
  rows: Row[]
  totals: TotalsResult
}

/**
 * The totals that stand between the rows, by the number of the row they come
 * after. There is one each time the value of the "subtotal" column changes.
 */
export function calculateSubtotals(columns: Column[], rows: Row[]): Map<number, Subtotal> {
  const found = new Map<number, Subtotal>()
  const by = columns.find((column) => column.subtotal)
  if (!by) return found
  const valueAt = (index: number) => cellToText(rows[index]?.values[by.id]).trim()
  let start = 0
  for (let index = 0; index < rows.length; index += 1) {
    const last = index === rows.length - 1
    if (!last && (valueAt(index + 1) === valueAt(index) || isSameWord(valueAt(index + 1), valueAt(index)))) continue
    const part = rows.slice(start, index + 1)
    found.set(index, {
      label: `TOTAL FOR ${valueAt(index).toUpperCase() || 'THE ROWS ABOVE'}`,
      rows: part,
      totals: calculateTotals(columns, part),
    })
    start = index + 1
  }
  return found
}

/** How many columns the words of a subtotal can use: up to the first number. */
export function subtotalLabelSpan(columns: Column[]): number {
  const first = columns.findIndex((column) => column.type === 'amount' || column.type === 'quantity')
  return first < 0 ? columns.length : Math.max(1, first)
}

/** A list of drivers has nothing to add up, so it gets no lines with totals. */
export const hasTotals = (columns: Column[]) =>
  columns.some((column) => column.type === 'amount' || column.type === 'quantity')

/** The very last line: all the money, or all the trips. */
export function grandTotalLine(
  columns: Column[],
  settings: SheetDocument['settings'],
  totals: TotalsResult,
): { label: string; value: number } {
  if (!settings.grandTotalLabel) return { label: 'GRAND TOTAL', value: totals.grandTotal }
  const value = columns
    .filter((column) => column.type === 'quantity')
    .reduce((sum, column) => sum + (totals.perColumn[column.id] ?? 0), 0)
  return { label: settings.grandTotalLabel, value }
}

/** How many lines one cell covers when "Group rows" is switched on. */
export interface GroupInfo {
  [columnId: string]: number
}

/**
 * Works out which cells can be merged.
 *
 * With "Group rows" switched on, a value that is the same as the value below it
 * is shown once and stretched down, so a driver with three rows shows the driver
 * name only on the first line. Amount and quantity columns are never merged,
 * because each row has its own money or litres in it.
 */
export function calculateGroups(columns: Column[], rows: Row[]): GroupInfo[] {
  // A cell is never stretched over a total that stands between the rows.
  const subtotals = calculateSubtotals(columns, rows)
  // In a numbered list, a cell is not stretched into the next number either:
  // two drivers with the same words are still two drivers.
  const number = columns.find((column) => /^(sn|s\/n|no\.?|#)$/i.test(column.name.trim()))
  const numberAt = (index: number) => (number ? cellToText(rows[index].values[number.id]).trim() : '')
  return rows.map((row, rowIndex) => {
    const info: GroupInfo = {}
    for (const column of columns) {
      if (column.type === 'amount' || column.type === 'quantity') {
        info[column.id] = 1
        continue
      }
      const mine = cellToText(row.values[column.id]).trim()
      if (mine === '') {
        info[column.id] = 1 // an empty box is never merged
        continue
      }
      let span = 1
      // Look ahead while the rows below hold exactly the same words.
      while (rowIndex + span < rows.length && !subtotals.has(rowIndex + span - 1)) {
        if (numberAt(rowIndex + span) !== '' && numberAt(rowIndex + span) !== numberAt(rowIndex + span - 1)) break
        const next = rows[rowIndex + span].values[column.id]
        if (!isSameWord(mine, cellToText(next))) break
        span += 1
      }
      info[column.id] = span
    }
    return info
  })
}

/** Adds up every amount column of one row. Shown as a small hint, not a column. */
export function rowAmountTotal(columns: Column[], row: Row): number {
  let total = 0
  for (const column of columns) {
    if (column.type !== 'amount') continue
    total += parseNumber(row.values[column.id])
  }
  return total
}

/** A filter chosen by the user, e.g. "only rows with truck T715 EQQ". */
export interface RowFilter {
  columnId: string
  value: string
}

/** Keeps only the rows that match every filter. */
export function filterRows(rows: Row[], filters: RowFilter[]): Row[] {
  const active = filters.filter((filter) => filter.value.trim() !== '')
  if (active.length === 0) return rows
  return rows.filter((row) =>
    active.every((filter) => {
      const cell = row.values[filter.columnId] as CellValue
      const options = cellToList(cell)
      if (options.length > 0) return options.some((option) => isSameWord(option, filter.value))
      return isSameWord(cellToText(cell), filter.value)
    }),
  )
}

/**
 * The sorting number of every row, from its date. A row without a date belongs
 * with the row above it (that is how paper records are written), so it takes
 * that row's date and stays under it. Rows above the very first date take the
 * first date, and when nothing has a date everything stays where it is.
 */
export function dateKeys(dates: (CellValue | undefined)[]): number[] {
  const found = dates.map(dateSortNumber)
  let last = found.find((key) => key !== null) ?? Number.MAX_SAFE_INTEGER
  return found.map((key) => {
    if (key !== null) last = key
    return last
  })
}

/** Puts items in the order of their keys. Items with the same key keep their order. */
export function orderByKeys<T>(items: T[], keys: number[], direction: 1 | -1 = 1): T[] {
  return items
    .map((item, index) => ({ item, key: keys[index] }))
    .sort((a, b) => (a.key - b.key) * direction)
    .map(({ item }) => item)
}

/** Sorts a copy of the rows for showing or exporting - the saved order never changes. */
export function sortRows(
  rows: Row[],
  sortMode: SheetDocument['settings']['sortMode'],
  columns: Column[],
): Row[] {
  if (sortMode === 'none') return rows
  const dateColumn = columns.find((column) => column.type === 'date')
  if (!dateColumn) return rows
  const keys = dateKeys(rows.map((row) => row.values[dateColumn.id]))
  return orderByKeys(rows, keys, sortMode === 'date-asc' ? 1 : -1)
}

/**
 * Moves the chosen rows one place up or down, and hands back the new order.
 *
 * Rows next to each other move as one block, and a block that has reached the
 * end stays there. `visibleIds` are the rows on screen: when some rows are
 * hidden by "Find rows", a row moves past the next row that can be seen.
 */
export function moveRows(rows: Row[], rowIds: string[], visibleIds: string[], direction: 'up' | 'down'): Row[] {
  const chosen = new Set(rowIds)
  const shown = new Set(visibleIds)
  // Moving down is moving up in a list that was turned around.
  const turn = <T,>(list: T[]) => (direction === 'up' ? [...list] : [...list].reverse())
  const all = turn(rows)
  const visible = all.filter((row) => shown.has(row.id))
  let moved = false

  for (let index = 1; index < visible.length; index += 1) {
    const row = visible[index]
    const above = visible[index - 1]
    if (!chosen.has(row.id) || chosen.has(above.id)) continue
    all.splice(all.indexOf(row), 1)
    all.splice(all.indexOf(above), 0, row)
    visible[index - 1] = row
    visible[index] = above
    moved = true
  }
  return moved ? turn(all) : rows
}
