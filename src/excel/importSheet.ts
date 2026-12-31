/**
 * excel/importSheet.ts
 * --------------------
 * Turning the boxes of an Excel sheet into columns and rows.
 *
 * Two kinds of sheet are understood:
 *
 *   1. A fuel supplier's LEDGER ACCOUNT (the statement a fuel company such as
 *      Mount Meru sends every month). In it one fuel sale is spread over
 *      several lines:
 *
 *        1-Nov-26  To  Moshi 1 Fuel Sales -Sango   Retail Sales  1021  1,624,144
 *                      Diesel          391.36 Ltr  4,150         1,624,144
 *                      Moshi 1 -Sango  1,624,144 Cr
 *                      T682EBU/0175
 *
 *      Each sale becomes ONE row: Date, Truck Number, Fuel Station, Litre,
 *      Price, Amount. Lines that are not fuel - the opening balance, payments
 *      to the bank, the closing balance - are left out, and are used to check
 *      that no sale was missed.
 *
 *   2. Any other sheet with a row of headings and rows under it. That one is
 *      copied as it is.
 *
 * This file never touches an Excel file itself, only a grid of words, so the
 * checks in scripts/check.mjs can test it directly.
 */

import { NoTableError, detectColumnType, isFooterLine, settleUnitPrices } from '../pdf/importTable'
import type { ParsedTable } from '../pdf/importTable'
import { formatNumber } from '../utils/format'
import { excelSerialToIso } from './readXlsx'
import type { XlsxSheet } from './readXlsx'

/** What was found in one sheet. */
export interface SheetImport {
  table: ParsedTable
  /** A title worked out from the sheet. Empty when there is nothing to go on. */
  title: string
  /** Good-to-know lines shown before importing, e.g. what was left out. */
  notes: string[]
  /** Things a person should look at, e.g. a truck number that looks mistyped. */
  warnings: string[]
  /** Other ways to read the same sheet, when more than one is useful. */
  options?: { key: string; label: string; help: string; table: ParsedTable }[]
}

/** A table made of every nonempty row, used when a ledger has no fuel sales. */
export function buildTableFromRawSheet(sheet: XlsxSheet): SheetImport {
  const rows = sheet.rows.filter((row) => row.some((text) => text.trim() !== ''))
  if (rows.length === 0) {
    throw new NoTableError('This Excel file is empty, so there is nothing to import.')
  }
  const width = Math.max(...rows.map((row) => row.length))
  const columns = Array.from({ length: width }, (_, index) => `Column ${index + 1}`)
  const table: ParsedTable = {
    columns: columns.map((name) => ({ name, type: 'text' as const })),
    rows: rows.map((row) => Array.from({ length: width }, (_, index) => cell(row, index))),
  }
  const titleRow = rows[0].filter((text) => text.trim() !== '')
  return {
    table,
    title: titleRow.length === 1 ? titleRow[0].trim() : '',
    notes: ['No heading row was found, so the file was copied column by column. You can change the headings after importing.'],
    warnings: [],
  }
}

const MONTHS = [
  'JANUARY',
  'FEBRUARY',
  'MARCH',
  'APRIL',
  'MAY',
  'JUNE',
  'JULY',
  'AUGUST',
  'SEPTEMBER',
  'OCTOBER',
  'NOVEMBER',
  'DECEMBER',
]

const cell = (row: string[] | undefined, index: number): string => (index < 0 ? '' : (row?.[index] ?? '').trim())

const isNumber = (text: string): boolean => /^-?\d+(\.\d+)?$/.test(text.replace(/,/g, ''))

const toNumber = (text: string): number => {
  const parsed = Number.parseFloat(text.replace(/,/g, ''))
  return Number.isFinite(parsed) ? parsed : 0
}

/** A number as it is saved in a document: plain digits, no commas. */
const plainNumber = (value: number): string => String(Math.round(value * 100) / 100)

/** A date box as "2026-11-01", whether Excel kept it as a date or as words. */
export function sheetDateToIso(text: string): string {
  const value = text.trim()
  if (value === '') return ''
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return value
  if (isNumber(value)) {
    const serial = toNumber(value)
    return serial > 20_000 && serial < 80_000 ? excelSerialToIso(serial) : value
  }
  // "1-Nov-26" or "01 Nov 2026"
  const words = /^(\d{1,2})[-\s/]([A-Za-z]{3,9})[-\s/,]+(\d{2,4})$/.exec(value)
  if (words) {
    const month = MONTHS.findIndex((name) => name.startsWith(words[2].slice(0, 3).toUpperCase()))
    if (month >= 0) {
      const year = words[3].length === 2 ? `20${words[3]}` : words[3]
      return `${year}-${String(month + 1).padStart(2, '0')}-${words[1].padStart(2, '0')}`
    }
  }
  return value
}

/**
 * A truck number the way it is written everywhere else: "T680 EBU/0175",
 * "T 537 EBR/204" and "t659egl" all become "T680EBU", "T537EBR", "T659EGL".
 * The part after the slash is the supplier's own slip number, so it is dropped.
 */
export function cleanTruckNumber(text: string): string {
  const upper = text.toUpperCase()
  const withLetters = upper.split('/')[0].replace(/\s+/g, '').replace(/[^A-Z0-9]/g, '')
  // A slip number may follow the truck ("T717EGL 650BD2766499/650..."):
  // take the first truck number in it, and add T when it was left out.
  const match = /T?\d{3}[A-Z]{3}/.exec(withLetters)
  if (!match) return withLetters
  return match[0].startsWith('T') ? match[0] : `T${match[0]}`
}

const looksLikeTruck = (truck: string): boolean => /^T\d{3}[A-Z]{3}$/.test(truck)

/**
 * Finds truck numbers that were probably mistyped: a number that is used on
 * one row only, and is one letter or digit away from a truck that is used
 * more often (or that is in the saved Trucks list). Nothing is changed - the
 * pairs are only pointed out, because two real trucks can also be one letter
 * apart.
 */
export function findLookalikeTrucks(
  trucks: string[],
  knownTrucks: string[] = [],
): { truck: string; looksLike: string }[] {
  const counts = new Map<string, number>()
  for (const truck of trucks) {
    if (truck !== '') counts.set(truck, (counts.get(truck) ?? 0) + 1)
  }
  const known = new Set(knownTrucks.map(cleanTruckNumber).filter((truck) => truck !== ''))
  const oneApart = (left: string, right: string): boolean => {
    if (left.length !== right.length) return false
    let different = 0
    for (let i = 0; i < left.length; i += 1) {
      if (left[i] !== right[i]) different += 1
    }
    return different === 1
  }

  const found: { truck: string; looksLike: string }[] = []
  for (const [truck, count] of counts) {
    if (count !== 1 || known.has(truck)) continue
    let best = ''
    let bestScore = 0
    const consider = (other: string, score: number) => {
      if (other !== truck && score > bestScore && oneApart(truck, other)) {
        best = other
        bestScore = score
      }
    }
    for (const [other, otherCount] of counts) {
      if (otherCount >= 2) consider(other, otherCount)
    }
    // A truck from the saved list always wins over one that is only in this file.
    for (const other of known) consider(other, 1_000_000 + (counts.get(other) ?? 0))
    if (best !== '') found.push({ truck, looksLike: best })
  }
  return found
}

/* ---------------------------------------------------------------- the ledger */

interface LedgerColumns {
  headerRow: number
  date: number
  side: number
  name: number
  quantity: number
  rate: number
  voucherType: number
  debit: number
  credit: number
}

/** Finds the heading row of a ledger account: Date, Particulars, ... Debit, Credit. */
function findLedgerColumns(rows: string[][]): LedgerColumns | null {
  for (let index = 0; index < Math.min(rows.length, 60); index += 1) {
    const heads = (rows[index] ?? []).map((text) => text.trim().toLowerCase())
    const side = heads.indexOf('particulars')
    const debit = heads.indexOf('debit')
    if (side < 0 || debit < 0) continue
    return {
      headerRow: index,
      date: Math.max(heads.indexOf('date'), 0),
      side,
      name: side + 1,
      quantity: side + 2,
      rate: side + 3,
      voucherType: heads.findIndex((head) => /^vch\.? type$|^voucher type$/.test(head)),
      debit,
      credit: heads.indexOf('credit'),
    }
  }
  return null
}

interface LedgerEntry {
  date: string
  side: string
  name: string
  debit: number
  credit: number
  items: { litres: number; price: number; amount: number }[]
  truckText: string
}

/** The title made from the top of the ledger: who it is for and which month. */
function ledgerTitle(rows: string[][], headerRow: number, dates: string[]): string {
  let company = ''
  for (let index = 1; index < headerRow; index += 1) {
    if (/^ledger account$/i.test(cell(rows[index], 0))) company = cell(rows[index - 1], 0)
  }
  const monthOf = (iso: string): string => {
    const match = /^\d{4}-(\d{2})-\d{2}$/.exec(iso)
    return match ? (MONTHS[Number(match[1]) - 1] ?? '') : ''
  }
  const real = dates.filter((date) => monthOf(date) !== '')
  const first = real.length > 0 ? monthOf(real[0]) : ''
  const last = real.length > 0 ? monthOf(real[real.length - 1]) : ''
  const period = first === '' ? '' : first === last ? first : `${first} TO ${last}`

  let title = period === '' ? 'TOTAL FUEL EXPENSES' : `TOTAL FUEL EXPENSES FOR ${period}`
  if (company !== '') title += ` - ${company.toUpperCase().replace(/\bLIMITED\b/, 'LTD')}`
  return title
}

/** Reads a fuel supplier's ledger account. Gives null when the sheet is not one. */
export function buildTableFromLedger(sheet: XlsxSheet, knownTrucks: string[] = []): SheetImport | null {
  const rows = sheet.rows
  const at = findLedgerColumns(rows)
  if (!at) return null

  // 1. Gather the lines of every entry together.
  const entries: LedgerEntry[] = []
  let current: LedgerEntry | null = null
  for (let index = at.headerRow + 1; index < rows.length; index += 1) {
    const row = rows[index]
    const side = cell(row, at.side)
    const name = cell(row, at.name)

    if (/^(to|by|cr|dr)$/i.test(side)) {
      // A new entry: "To" something bought, or "By" something paid. Some
      // suppliers write "Cr"/"Dr" in the same box instead.
      current = {
        date: sheetDateToIso(cell(row, at.date)),
        side,
        name,
        debit: toNumber(cell(row, at.debit)),
        credit: toNumber(cell(row, at.credit)),
        items: [],
        truckText: '',
      }
      entries.push(current)
      continue
    }
    if (!current || side !== '' || name === '') continue

    const quantity = cell(row, at.quantity)
    const rate = cell(row, at.rate)
    if (isNumber(quantity) && isNumber(rate)) {
      // "Diesel  391.36  4150  1624144": what was bought.
      const amountText = cell(row, at.rate + 1)
      const litres = toNumber(quantity)
      const price = toNumber(rate)
      current.items.push({ litres, price, amount: isNumber(amountText) ? toNumber(amountText) : litres * price })
    } else if (quantity === '' && rate === '' && !isNumber(name) && current.truckText === '') {
      // A line with words only, under the sale: the truck that was filled.
      current.truckText = name
    }
    // Anything else ("Moshi 1 -Sango  1624144  Cr", the totals) is bookkeeping.
  }

  // 2. Every fuel sale becomes a row; everything else is counted and left out.
  const tableRows: string[][] = []
  const notes: string[] = []
  const warnings: string[] = []
  const skipped: string[] = []
  let fuelTotal = 0
  let fuelDebits = 0
  let opening: number | null = null
  let closing: number | null = null
  let paid = 0

  for (const entry of entries) {
    const isSale = entry.items.length > 0
    if (!isSale) {
      const amount = entry.debit !== 0 ? entry.debit : entry.credit
      // A "Cr Opening Balance" is written in the credit column by some
      // suppliers, while a "To Opening Balance" is written in the debit one.
      if (/opening balance/i.test(entry.name)) {
        opening = /^(cr|by)$/i.test(entry.side) ? entry.credit - entry.debit : entry.debit - entry.credit
      }
      else if (/closing balance/i.test(entry.name)) closing = entry.credit - entry.debit
      else if (/^(by|dr)$/i.test(entry.side)) paid += entry.credit - entry.debit
      else paid -= entry.debit
      skipped.push(`${entry.name} (${formatNumber(amount)})`)
      continue
    }

    const truck = cleanTruckNumber(entry.truckText)
    const where = `Row ${tableRows.length + 1} (${entry.date}, ${entry.name})`
    if (truck === '') warnings.push(`${where}: no truck number is written in the ledger.`)
    else if (!looksLikeTruck(truck)) {
      warnings.push(`${where}: "${entry.truckText}" does not look like a truck number. Please check it.`)
    }

    let itemsTotal = 0
    for (const item of entry.items) {
      itemsTotal += item.amount
      if (Math.abs(item.litres * item.price - item.amount) > 1) {
        warnings.push(
          `${where}: ${formatNumber(item.litres)} litres at ${formatNumber(item.price)} is ${formatNumber(item.litres * item.price)}, but the ledger says ${formatNumber(item.amount)}.`,
        )
      }
      tableRows.push([
        entry.date,
        truck,
        entry.name,
        plainNumber(item.litres),
        plainNumber(item.price),
        plainNumber(item.amount),
      ])
    }
    if (entry.debit !== 0 && Math.abs(itemsTotal - entry.debit) > 1) {
      warnings.push(
        `${where}: the fuel lines add up to ${formatNumber(itemsTotal)}, but the ledger charged ${formatNumber(entry.debit)}.`,
      )
    }
    fuelTotal += itemsTotal
    fuelDebits += entry.debit !== 0 || /^(to|cr)$/i.test(entry.side) ? (entry.debit !== 0 ? entry.debit : itemsTotal) : 0
  }

  if (tableRows.length === 0) {
    // The sheet is laid out like a ledger, but has no fuel lines. Do not fail:
    // offer the columns that really are in the file, so a person can still
    // import whatever this ledger does contain.
    let fallback: SheetImport
    try {
      fallback = buildTableFromPlainSheet(sheet)
    } catch {
      fallback = buildTableFromRawSheet(sheet)
    }
    fallback.notes.unshift('No fuel sales were found in this ledger. Showing the columns that are in the file instead.')
    return fallback
  }

  for (const pair of findLookalikeTrucks(
    tableRows.map((row) => row[1]),
    knownTrucks,
  )) {
    const index = tableRows.findIndex((row) => row[1] === pair.truck)
    warnings.push(
      `Row ${index + 1} (${tableRows[index][0]}, ${tableRows[index][2]}): truck ${pair.truck} is used only once and looks like ${pair.looksLike}. It was imported as written - please check it.`,
    )
  }

  notes.push(`Fuel total: ${formatNumber(fuelTotal)}.`)
  if (skipped.length > 0) {
    notes.push(`Left out because they are not fuel: ${skipped.join(', ')}.`)
  }
  if (opening !== null && closing !== null) {
    const expected = opening + fuelDebits - paid
    if (Math.abs(expected - closing) <= 1) {
      notes.push(
        `Checked against the ledger: opening balance + fuel − payments = closing balance (${formatNumber(closing)}). No sale is missing.`,
      )
    } else {
      warnings.push(
        `The ledger does not add up: opening balance + fuel − payments is ${formatNumber(expected)}, but its closing balance is ${formatNumber(closing)}. A line may have been missed - please compare with the ledger.`,
      )
    }
  }

  return {
    table: {
      columns: [
        { name: 'Date', type: 'date' },
        { name: 'Truck Number', type: 'text' },
        { name: 'Fuel Station', type: 'text' },
        { name: 'Litre', type: 'quantity' },
        // The price of one litre: shown on every row, never added up.
        { name: 'Price', type: 'text' },
        { name: 'Amount', type: 'amount' },
      ],
      rows: tableRows,
    },
    title: ledgerTitle(
      rows,
      at.headerRow,
      tableRows.map((row) => row[0]),
    ),
    notes,
    warnings,
  }
}

/* ----------------------------------------------------------- any other sheet */

/** Reads a plain sheet: one row of headings and the rows under it. */
export function buildTableFromPlainSheet(sheet: XlsxSheet): SheetImport {
  const filled = (row: string[] | undefined): number => (row ?? []).filter((text) => text.trim() !== '').length
  const rows = sheet.rows
  // The heading row: the first row with several boxes filled in that also has
  // a row with several boxes right under it (so a title line is not taken).
  let headerRow = rows.findIndex((row, index) => filled(row) >= 2 && filled(rows[index + 1]) >= 2)
  if (headerRow < 0) headerRow = rows.findIndex((row) => filled(row) >= 2)
  if (headerRow < 0 || headerRow === rows.length - 1) {
    throw new NoTableError('No table was found in this Excel file. It needs a row of headings with rows under it.')
  }

  const header = rows[headerRow]
  const body = rows.slice(headerRow + 1)
  // A column is kept when it has a heading, or has something written under it.
  const kept: number[] = []
  const width = Math.max(header.length, ...body.map((row) => row.length))
  for (let column = 0; column < width; column += 1) {
    if (cell(header, column) !== '' || body.some((row) => cell(row, column) !== '')) kept.push(column)
  }

  const names: string[] = []
  kept.forEach((column, index) => {
    const base = cell(header, column) || `Column ${index + 1}`
    let name = base
    let counter = 2
    while (names.some((taken) => taken.toLowerCase() === name.toLowerCase())) {
      name = `${base} ${counter}`
      counter += 1
    }
    names.push(name)
  })

  const tableRows = body
    .map((row) => kept.map((column) => cell(row, column)))
    .filter((row) => row.some((text) => text !== ''))
  if (tableRows.length === 0) {
    throw new NoTableError('Nothing was found under the headings in this Excel file, so there are no rows to import.')
  }

  const columns = names.map((name, index) => ({
    name,
    type: detectColumnType(
      name,
      tableRows.map((row) => row[index]),
    ),
  }))
  // Totals written under the table are not rows: this app adds up by itself,
  // and keeping them would count all the money twice. They are only left out
  // after the types are known, because they help to recognise money columns.
  const leftOut: string[] = []
  const realRows = tableRows.filter((row, index) => {
    const words = row.filter((text) => text !== '')
    const underTotals = index > 0 && /^totals per column$/i.test(tableRows[index - 1].join(' ').trim())
    if (!isFooterLine(words.join(' ')) && !(underTotals && words.every(isNumber))) return true
    if (!isNumber(words[0])) leftOut.push(words[0])
    return false
  })
  const keepAll = realRows.length === 0
  // A title written alone on a line above the headings, if there is one.
  const titleRow = rows.slice(0, headerRow).find((row) => filled(row) === 1)
  return {
    table: { columns: settleUnitPrices(columns), rows: keepAll ? tableRows : realRows },
    title: titleRow ? (titleRow.find((text) => text.trim() !== '') ?? '').trim() : '',
    notes:
      leftOut.length > 0 && !keepAll
        ? [`Left out because the app adds up by itself: ${leftOut.map((label) => `“${label}”`).join(', ')}.`]
        : [],
    warnings: [],
  }
}

/** Turns one sheet into a table: as a fuel ledger if it is one, otherwise as it is. */
export function buildTableFromSheet(sheet: XlsxSheet, knownTrucks: string[] = []): SheetImport {
  return buildTableFromLedger(sheet, knownTrucks) ?? buildTableFromPlainSheet(sheet)
}
