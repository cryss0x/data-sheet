/**
 * utils/combineTables.ts
 * ----------------------
 * Putting several imported files of the same style into one table, for example
 * the fuel ledgers of October, November and December.
 *
 * - Columns are matched by their heading, not by their place, so it does not
 *   matter if one file has them in another order or writes "TRUCK NUMBER".
 * - A column only one file has is added at the end, so nothing is lost.
 * - A file with quite different headings is left out, and the person is told.
 * - Rows that are in more than one file are counted, because two ledgers that
 *   overlap would otherwise count the same money twice.
 */

import type { ParsedTable } from '../pdf/importTable'
import { detectColumnType, settleUnitPrices } from '../pdf/importTable'
import { findSimilarWord, matchKey } from './normalize'
import { dateKeys, orderByKeys } from './totals'

/** One file that was read, with every way it can be read (the best one first). */
export interface TableSource {
  fileName: string
  readings: ParsedTable[]
}

export interface CombinedTable {
  table: ParsedTable
  /** The files that are in the table, and how many rows each one gave. */
  used: { fileName: string; rowCount: number }[]
  /** The files whose headings are too different to belong in this table. */
  leftOut: string[]
  /** Good-to-know lines about headings that were not quite the same. */
  notes: string[]
  /** How many rows were already in an earlier file. */
  repeatedRows: number
}

/** How much of the headings must be shared before two files are "the same style". */
const SAME_STYLE = 0.5

/** "Number of Trips" and "NUMBER OF TRIP" are the same heading. */
function headingKey(name: string): string {
  return matchKey(name).replace(/S$/, '') || name.trim().toLowerCase()
}

const digitsOf = (name: string) => name.replace(/\D/g, '')

/**
 * For every column of `other`, the place of the same column in `base`, or -1.
 * A small spelling difference ("Maintainance") is allowed, but never a
 * different number ("Truck 1" and "Truck 2").
 */
function matchColumns(base: ParsedTable['columns'], other: ParsedTable['columns']): number[] {
  const taken = new Set<number>()
  const take = (index: number) => {
    if (index >= 0) taken.add(index)
    return index
  }
  const places = other.map((column) =>
    take(base.findIndex((item, index) => !taken.has(index) && headingKey(item.name) === headingKey(column.name))),
  )
  return places.map((place, position) => {
    if (place >= 0) return place
    const name = other[position].name
    const free = base.filter((item, index) => !taken.has(index) && digitsOf(item.name) === digitsOf(name))
    const similar = findSimilarWord(
      name,
      free.map((item) => item.name),
    )
    return similar === null ? -1 : take(base.findIndex((item, index) => !taken.has(index) && item.name === similar))
  })
}

function isSameStyle(base: ParsedTable, other: ParsedTable): boolean {
  const shared = matchColumns(base.columns, other.columns).filter((place) => place >= 0).length
  return shared / Math.max(base.columns.length, other.columns.length, 1) >= SAME_STYLE
}

/** Puts the tables of all the files together. There must be at least one file. */
export function combineTables(
  sources: TableSource[],
  options: { leaveOutRepeats?: boolean; byDate?: boolean } = {},
): CombinedTable {
  // The style most files share is the one that is kept, so one wrong file
  // picked first does not push all the good ones out.
  const agreeing = (base: ParsedTable) =>
    sources.filter((source) => source.readings.some((reading) => isSameStyle(base, reading))).length
  let base = sources[0].readings[0]
  for (const source of sources) {
    if (agreeing(source.readings[0]) > agreeing(base)) base = source.readings[0]
  }

  const columns = base.columns.map((column) => ({ ...column }))
  const leftOut: string[] = []
  const notes: string[] = []
  const parts: { fileName: string; table: ParsedTable; places: number[] }[] = []

  for (const { fileName, readings } of sources) {
    const table = readings.find((reading) => isSameStyle(base, reading))
    if (!table) {
      leftOut.push(fileName)
      continue
    }
    const places = matchColumns(columns, table.columns).map((place, index) => {
      const { name, type } = table.columns[index]
      if (place < 0) {
        notes.push(`The column “${name}” is only in some of the files (first seen in “${fileName}”).`)
        columns.push({ name, type })
        return columns.length - 1
      }
      if (headingKey(columns[place].name) !== headingKey(name)) {
        notes.push(`“${name}” in “${fileName}” was put in the column “${columns[place].name}”.`)
      }
      return place
    })
    parts.push({ fileName, table, places })
  }

  // Every row gets the same boxes in the same order, whichever file it is from.
  const rowsOf = parts.map(({ table, places }) =>
    table.rows.map((cells) => {
      const row = columns.map(() => '')
      places.forEach((place, index) => {
        row[place] = cells[index] ?? ''
      })
      return row
    }),
  )

  // An empty column looks like words in one file and like money in another, so
  // only the files that have something in the column have a say.
  const typed = columns.map((column, place) => {
    const types = new Set(
      parts.flatMap(({ table, places }, part) => {
        const index = places.indexOf(place)
        return index >= 0 && rowsOf[part].some((row) => row[place].trim() !== '') ? [table.columns[index].type] : []
      }),
    )
    if (types.size === 0) return column
    if (types.size === 1) return { ...column, type: [...types][0] }
    return { ...column, type: detectColumnType(column.name, rowsOf.flat().map((row) => row[place])) }
  })

  const dateColumn = typed.findIndex((column) => column.type === 'date')
  const keysOf = rowsOf.map((rows) => dateKeys(rows.map((row) => (dateColumn < 0 ? '' : row[dateColumn]))))

  // The same row written in a PDF and in Excel ("1,500" and "1500.00", or
  // "5/10/2026" and "2026-10-05") is still the same row. A row without a date
  // is compared with the date it falls under, so a salary that is the same
  // every month is not mistaken for a repeat.
  const rowKey = (row: string[], dateKey: number) =>
    row
      .map((text, place) => {
        if (place === dateColumn) return dateKey
        const number = text.replace(/,/g, '').trim()
        return /^-?\d+(\.\d+)?$/.test(number) ? Number(number) : matchKey(text)
      })
      .join('|')

  // A row may honestly be there twice inside one file (two equal trips on one
  // day), so only what an earlier file already had counts as repeated.
  const seen = new Map<string, number>()
  let repeatedRows = 0
  const used: CombinedTable['used'] = []
  const rows: string[][] = []
  const keys: number[] = []

  parts.forEach(({ fileName }, part) => {
    const here = new Map<string, number>()
    let repeated = rowsOf[part].map((row, index) => {
      const key = rowKey(row, keysOf[part][index])
      const count = (here.get(key) ?? 0) + 1
      here.set(key, count)
      return count <= (seen.get(key) ?? 0)
    })
    // Without dates, two months can easily have equal rows. Then it is only a
    // repeat when the whole file is, which means it was picked twice.
    if (dateColumn < 0 && repeated.includes(false)) repeated = repeated.map(() => false)
    repeatedRows += repeated.filter(Boolean).length
    for (const [key, count] of here) seen.set(key, Math.max(count, seen.get(key) ?? 0))

    const kept = rowsOf[part].map((_, index) => index).filter((index) => !(options.leaveOutRepeats && repeated[index]))
    for (const index of kept) {
      rows.push(rowsOf[part][index])
      keys.push(keysOf[part][index])
    }
    used.push({ fileName, rowCount: kept.length })
  })

  return {
    table: { columns: settleUnitPrices(typed), rows: options.byDate && dateColumn >= 0 ? orderByKeys(rows, keys) : rows },
    used,
    leftOut,
    notes,
    repeatedRows,
  }
}
