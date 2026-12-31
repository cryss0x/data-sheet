/**
 * utils/tripReports.ts
 * --------------------
 * Making new documents out of the monthly TRANSPORT REPORTs:
 *
 *   - the trips of each cargo (maize, molasses, spirit...) per driver, month by
 *     month, and
 *   - all the trips of one driver.
 *
 * A transport report has no date in its rows; the month is in its title. A name
 * is often written once for several trips under each other, so an empty name
 * means "the same driver as above".
 */

import type { Column, SheetDocument } from '../types'
import { cellToText, parseNumber } from './format'
import { newId } from './id'
import { findSimilarWord, isSameWord, matchKey } from './normalize'

/** A table that may be a transport report: a saved document, or a file. */
export interface ReportTable {
  title: string
  columns: string[]
  rows: string[][]
}

export interface Trip {
  driver: string
  truck: string
  description: string
  /** "Maize", or empty when the description does not name a cargo. */
  cargo: string
  trips: number
}

export type TransportReading = { trips: Trip[] } | { problem: string }

/* ------------------------------------------------------------------ reading */

/** The cargoes that are written in many ways. */
const CARGO_WORDS: [RegExp, string][] = [
  [/\bmai[zs]e?\b|\bmahindi\b/i, 'Maize'],
  [/\bmol+as+[ei]s\b|\bmolas+[ae]s\b/i, 'Molasses'],
  [/\bspirits?\b/i, 'Spirit'],
]

/** "Tranport of Maize From Njombe" is Maize; "Trip to Nairobi" does not say. */
export function cargoOf(description: string): string {
  if (/^\s*resc/i.test(description)) return '' // going to help another truck
  const known = CARGO_WORDS.find(([pattern]) => pattern.test(description))
  if (known) return known[1]
  const other = /^\s*tran\w*port\w*\s+(?:of\s+)?(.+?)\s+(?:from|to)\b/i.exec(description)?.[1]
  return other ? other[0].toUpperCase() + other.slice(1).toLowerCase() : ''
}

const findColumn = (columns: string[], pattern: RegExp) => columns.findIndex((name) => pattern.test(name))

function findColumns(columns: string[]) {
  return {
    driver: findColumn(columns, /driver|dereva/i),
    truck: findColumn(columns, /truck|\bgari\b/i),
    description: findColumn(columns, /description|maelezo|cargo/i),
    trips: findColumn(columns, /\btrips?\b|safari/i),
  }
}

/** Does this table have the headings of a transport report? */
export function isTransportReport(columns: string[]): boolean {
  const at = findColumns(columns)
  return at.driver >= 0 && at.description >= 0 && at.trips >= 0 && at.driver !== at.trips
}

/** Reads the trips of one transport report. */
export function readTrips(table: ReportTable): TransportReading {
  if (!isTransportReport(table.columns)) {
    return { problem: 'This is not a transport report: it needs a driver, a description and a number of trips.' }
  }
  const at = findColumns(table.columns)
  const trips: Trip[] = []
  let driver = ''
  let truck = ''

  for (const row of table.rows) {
    const cell = (column: number) => (column < 0 ? '' : (row[column] ?? '').replace(/\s+/g, ' ').trim())
    if (row.some((text) => /^(grand )?total$/i.test(text.trim()))) continue
    const description = cell(at.description).replace(/[\s,;.]+$/, '')
    const count = cell(at.trips)
    if (cell(at.driver) !== '') {
      driver = cell(at.driver)
      truck = cell(at.truck)
      if (description === '' && count === '') {
        // Older versions of the app put a name that belongs to several rows on
        // a row of its own, and then it is not certain which rows are his.
        return {
          problem: `The trips of ${driver} are not beside the name. Import the PDF of this report again, or add the file here.`,
        }
      }
    } else if (cell(at.truck) !== '') {
      truck = cell(at.truck)
    }
    if (description === '' && count === '') continue
    if (driver === '') return { problem: `No driver is written for “${description}”.` }
    // A trip without a number is still one trip.
    trips.push({ driver, truck, description, cargo: cargoOf(description), trips: count === '' ? 1 : parseNumber(count) })
  }
  return trips.length > 0 ? { trips } : { problem: 'There are no trips in this document.' }
}

/* ------------------------------------------------------------------- months */

const MONTHS = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
]

/** The month in a title, as "2026-08". `savedAt` helps when no year is written. */
export function monthOfTitle(title: string, savedAt: Date): string {
  const found = MONTHS.findIndex((name) => new RegExp(`\\b${name}\\b`, 'i').test(title))
  if (found < 0) return ''
  const written = /\b(20\d{2})\b/.exec(title)?.[1]
  // "December" in a file saved in January is about the year before.
  const year = written ? Number(written) : savedAt.getFullYear() - (found > savedAt.getMonth() ? 1 : 0)
  return `${year}-${String(found + 1).padStart(2, '0')}`
}

/** "2026-08" becomes "August 2026". */
export function monthName(month: string): string {
  const [year, number] = month.split('-').map(Number)
  return `${MONTHS[number - 1] ?? ''} ${year}`
}

/** "AUGUST TO DECEMBER 2026" */
function periodName(months: string[]): string {
  const sorted = [...new Set(months)].sort()
  const [first, last] = [sorted[0], sorted[sorted.length - 1]].map((month) => monthName(month).toUpperCase())
  if (first === last) return first
  return first.slice(-4) === last.slice(-4) ? `${first.slice(0, -5)} TO ${last}` : `${first} TO ${last}`
}

/* ------------------------------------------------- two versions of one month */

/** What is different between two versions of the same report, in words. */
export function differences(one: Trip[], other: Trip[]): string[] {
  const count = (trips: Trip[]) => {
    const all = new Map<string, { label: string; trips: number }>()
    for (const trip of trips) {
      const key = `${matchKey(trip.driver)}|${matchKey(trip.description)}`
      all.set(key, { label: `${trip.driver}, ${trip.description}`, trips: (all.get(key)?.trips ?? 0) + trip.trips })
    }
    return all
  }
  const [left, right] = [count(one), count(other)]
  return [...new Set([...left.keys(), ...right.keys()])].flatMap((key) => {
    const [a, b] = [left.get(key)?.trips ?? 0, right.get(key)?.trips ?? 0]
    return a === b ? [] : [`${(left.get(key) ?? right.get(key))?.label}: ${a} or ${b}`]
  })
}

/* ------------------------------------------------------------------ reports */

export interface MonthOfTrips {
  /** "2026-08" */
  month: string
  /** The title of the report, used to find the name of the company. */
  title: string
  trips: Trip[]
}

/** Trips that do not say what was carried, and what the person says it was. */
export const unnamedKey = (trip: Trip) => `${matchKey(trip.driver)}|${matchKey(trip.description)}`

/** Fills in the cargo the person chose for trips that do not name one. */
export function withChosenCargo(months: MonthOfTrips[], chosen: Record<string, string>): MonthOfTrips[] {
  return months.map((month) => ({
    ...month,
    trips: month.trips.map((trip) => (trip.cargo === '' ? { ...trip, cargo: chosen[unnamedKey(trip)] ?? '' } : trip)),
  }))
}

/** Every cargo that was carried, with the number of trips, the most first. */
export function listCargo(months: MonthOfTrips[]): { cargo: string; trips: number }[] {
  const all = new Map<string, number>()
  for (const { trips } of months) {
    for (const trip of trips) if (trip.cargo !== '') all.set(trip.cargo, (all.get(trip.cargo) ?? 0) + trip.trips)
  }
  return [...all].map(([cargo, trips]) => ({ cargo, trips })).sort((a, b) => b.trips - a.trips)
}

/** "KELVIN AND ABUBAKAR" shared a truck, so the row belongs to both. */
const namesIn = (driver: string) => driver.split(/\s+(?:and|na)\s+|\s*[&/]\s*/i).map((name) => name.trim())

export function listDrivers(months: MonthOfTrips[]): string[] {
  const names: string[] = []
  for (const { trips } of months) {
    for (const name of trips.flatMap((trip) => namesIn(trip.driver))) {
      const known = names.some((item) => isSameWord(item, name)) || (name.length > 8 && findSimilarWord(name, names) !== null)
      if (name !== '' && !known) names.push(name)
    }
  }
  return names.sort()
}

const isDriver = (trip: Trip, name: string) =>
  namesIn(trip.driver).some((item) => isSameWord(item, name) || (item.length > 8 && findSimilarWord(item, [name]) !== null))

/** " – KALPTEJ INVESTMENT LTD.", when every report is of the same company. */
function companyOf(months: MonthOfTrips[]): string {
  const names = months.map(({ title }) => /\s[–—-]\s*(.+)$/.exec(title)?.[1].replace(/\s+-\s+Sheet\s*\d+.*$/i, '').trim() ?? '')
  return names[0] && names.every((name) => isSameWord(name, names[0])) ? ` – ${names[0]}` : ''
}

const byMonth = (months: MonthOfTrips[]) => [...months].sort((a, b) => a.month.localeCompare(b.month))

function makeDocument(title: string, columns: Column[], rows: string[][]): SheetDocument {
  const now = new Date().toISOString()
  return {
    id: newId('doc'),
    title,
    subtitle: '',
    createdAt: now,
    updatedAt: now,
    columns,
    rows: rows.map((cells) => ({
      id: newId('row'),
      values: Object.fromEntries(columns.map((column, index) => [column.id, cells[index] ?? ''])),
    })),
    settings: {
      groupRows: false,
      keepDate: true,
      repeatLast: true,
      showRowCount: false,
      sortMode: 'none',
      exportByDate: false,
      grandTotalLabel: 'TOTAL TRIPS',
    },
  }
}

const column = (name: string, type: Column['type'], extra: Partial<Column> = {}): Column => ({
  id: newId('col'),
  name,
  type,
  ...extra,
})

/** How many trips of each cargo every driver made, month by month. */
export function makeCargoReport(months: MonthOfTrips[], cargoes: string[]): SheetDocument {
  const rows: string[][] = []
  for (const { month, trips } of byMonth(months)) {
    const drivers = new Map<string, { name: string; trucks: string[]; counts: number[] }>()
    for (const trip of trips) {
      const place = cargoes.indexOf(trip.cargo)
      if (place < 0 || trip.trips === 0) continue
      const key = matchKey(trip.driver)
      const line = drivers.get(key) ?? { name: trip.driver, trucks: [], counts: cargoes.map(() => 0) }
      if (trip.truck !== '' && !line.trucks.some((truck) => isSameWord(truck, trip.truck))) line.trucks.push(trip.truck)
      line.counts[place] += trip.trips
      drivers.set(key, line)
    }
    let number = 0
    for (const line of drivers.values()) {
      number += 1
      rows.push([
        monthName(month),
        String(number),
        line.name,
        line.trucks.join(', '),
        ...line.counts.map((count) => (count === 0 ? '' : String(count))),
      ])
    }
  }
  const names = cargoes.map((cargo) => cargo.toUpperCase())
  const list = names.length > 1 ? `${names.slice(0, -1).join(', ')} AND ${names[names.length - 1]}` : (names[0] ?? '')
  return makeDocument(
    `${list} TRIPS FROM ${periodName(months.map((item) => item.month))}${companyOf(months)}`.replace(
      / FROM (?!.* TO )/,
      ' IN ',
    ),
    [
      column('Month', 'date', { subtotal: true }),
      column('SN', 'text'),
      column('Driver Name', 'text'),
      column('Truck Number', 'text'),
      ...cargoes.map((cargo) => column(`${cargo} Trips`, 'quantity')),
    ],
    rows,
  )
}

/** Everything one driver did, month by month. */
export function makeDriverReport(months: MonthOfTrips[], driver: string): SheetDocument {
  const rows = byMonth(months).flatMap(({ month, trips }) =>
    trips
      .filter((trip) => isDriver(trip, driver))
      .map((trip) => [
        monthName(month),
        trip.truck,
        // Shared trips say so, because they are in the report of both drivers.
        namesIn(trip.driver).length > 1 ? `${trip.description} (${trip.driver})` : trip.description,
        String(trip.trips),
      ]),
  )
  return makeDocument(
    `TRANSPORT REPORT FOR ${driver.toUpperCase()}, ${periodName(months.map((item) => item.month))}${companyOf(months)}`,
    [
      column('Month', 'date', { subtotal: true }),
      column('Truck Number', 'text'),
      column('Description', 'text'),
      column('Number of Trips', 'quantity'),
    ],
    rows,
  )
}

/** A saved document in the shape the reading needs. */
export function tableOfDocument(document: SheetDocument): ReportTable {
  return {
    title: document.title,
    columns: document.columns.map((item) => item.name),
    rows: document.rows.map((row) => document.columns.map((item) => cellToText(row.values[item.id]))),
  }
}
