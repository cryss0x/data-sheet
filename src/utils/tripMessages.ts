/**
 * utils/tripMessages.ts
 * ---------------------
 * Making a monthly transport report out of a message such as:
 *
 *   Number of trip for december
 *   1. Truck no T 111 AAA
 *   three trips
 *   2. Truck no T 222 BBB
 *   a) One trip to dodoma
 *   b) Six trips to dsm
 *   Total 7 trips
 *   Total trips 10
 *
 * When there is no such list, the requests for mileage in a chat are counted:
 * "He need mileage for trip to Njombe for Maize" is one trip.
 *
 * People count wrong, so the totals in the message are compared with the trips
 * themselves. Nothing is corrected quietly: every difference is said.
 */

import type { Column, SheetDocument } from '../types'
import { TEMPLATES, DEFAULT_SETTINGS } from '../constants'
import { findChatDate, namedMonth } from '../screenshot/readExpenses'
import { plural } from './format'
import { newId } from './id'
import { editDistance, findSimilarWord, isSameWord, matchKey } from './normalize'
import { cargoOf, companyOf, listPlaces, monthName, placesOf } from './tripReports'
import type { MonthOfTrips } from './tripReports'

export interface TripRow {
  truck: string
  driver: string
  /** Empty when the message does not say where the truck went. */
  description: string
  /** Empty when the number could not be read. */
  trips: string
  /** What a person should look at. */
  checks: string[]
}

/** The totals that are written in the message itself. */
export interface WrittenTotals {
  trucks: { truck: string; total: number }[]
  all: number | null
}

export interface TripReading {
  /** "2026-12", or empty when the message names no month. */
  month: string
  rows: TripRow[]
  written: WrittenTotals
  /** Things in the message itself that look wrong. */
  problems: string[]
  /** Was there a list, or were requests for mileage counted? */
  from: 'list' | 'requests'
}

/** What earlier transport reports tell about the trucks. */
export interface Fleet {
  trucks: { truck: string; driver: string; month: string }[]
  /** The trucks in the newest report. */
  latest: string[]
  latestMonth: string
  /** What most trips of the newest report were, e.g. "Transport of Maize From Njombe". */
  usual: string
  company: string
  places: string[]
}

/* ----------------------------------------------------------- earlier reports */

/** Learns who drives which truck. The newest report counts. */
export function learnFleet(months: MonthOfTrips[]): Fleet {
  const newestFirst = [...months].sort((a, b) => b.month.localeCompare(a.month))
  const fleet: Fleet = { trucks: [], latest: [], latestMonth: newestFirst[0]?.month ?? '', usual: '', company: '', places: [] }
  for (const { month, trips } of newestFirst) {
    for (const { truck, driver } of trips) {
      if (truck !== '' && !fleet.trucks.some((item) => isSameWord(item.truck, truck))) fleet.trucks.push({ truck, driver, month })
    }
  }
  const newest = newestFirst[0]
  if (!newest) return fleet
  fleet.latest = fleet.trucks.filter((item) => item.month === newest.month).map((item) => item.truck)
  fleet.company = companyOf([newest])
  fleet.places = listPlaces(months).map((item) => item.place)
  const counts = new Map<string, number>()
  for (const trip of newest.trips) counts.set(trip.description, (counts.get(trip.description) ?? 0) + trip.trips)
  fleet.usual = [...counts].sort((a, b) => b[1] - a[1])[0]?.[0] ?? ''
  return fleet
}

/* ------------------------------------------------------------- small readings */

const NUMBER_WORDS: Record<string, number> = {
  one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10,
  eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17,
  eighteen: 18, nineteen: 19, twenty: 20,
  moja: 1, mbili: 2, tatu: 3, nne: 4, tano: 5, sita: 6, saba: 7, nane: 8, tisa: 9, kumi: 10,
}
const NUMBER = `(\\d{1,3}|${Object.keys(NUMBER_WORDS).join('|')})`
const TRIP_WORD = '(?:trips?|safari)'
/** "three trips", "3 x trips", and "safari 3". */
const COUNT = new RegExp(`\\b${NUMBER}\\s*x?\\s*${TRIP_WORD}\\b|\\b${TRIP_WORD}\\s*[:=-]?\\s*${NUMBER}\\b`, 'gi')
const ONLY_NUMBER = new RegExp(`^\\W*${NUMBER}\\W*$`, 'i')
const TOTAL = /\b(?:total|jumla)\b/i

const numberOf = (word: string) => NUMBER_WORDS[word.toLowerCase()] ?? Number(word)

const TRUCK = /(?<![A-Za-z0-9])(T)?\s?(\d{3})\s?([A-Za-z]{3})(?![A-Za-z])/
function findTruck(line: string): { truck: string; before: string; after: string } | null {
  const match = TRUCK.exec(line)
  if (!match) return null
  // "100 bag" is no truck: small letters need a T or the word truck.
  const sure = match[1] !== undefined || /\b(?:truck|gari|lori)\b/i.test(line) || /^[A-Z]{3}$/.test(match[3])
  if (!sure || /^(?:tsh|tzs|ltr|lts|bag|kgs|day)$/i.test(match[3])) return null
  return {
    truck: `T${match[2]} ${match[3].toUpperCase()}`,
    before: line.slice(0, match.index),
    after: line.slice(match.index + match[0].length),
  }
}

/** Places that are often written in messages, to recognise "Nairob". */
const PLACES = [
  'Dar es Salaam', 'Dodoma', 'Arusha', 'Moshi', 'Mwanga', 'Mwanza', 'Shinyanga', 'Singida', 'Tabora', 'Kagera', 'Bukoba',
  'Kigoma', 'Kahama', 'Geita', 'Musoma', 'Bariadi', 'Njombe', 'Makambako', 'Mavanga', 'Iringa', 'Mafinga', 'Mbeya',
  'Tunduma', 'Songea', 'Sumbawanga', 'Mpanda', 'Morogoro', 'Tanga', 'Korogwe', 'Lindi', 'Mtwara', 'Masasi', 'Babati',
  'Kibaha', 'Zanzibar', 'Nairobi', 'Mombasa', 'Kampala', 'Kigali', 'Bujumbura', 'Lusaka', 'Lubumbashi',
]

/** Puts one missing or wrong letter right, when only one place can be meant. */
function settlePlace(name: string, known: string[], checks: string[]): string {
  const all = [...new Set([...known, ...PLACES])]
  const exact = all.find((place) => isSameWord(place, name))
  if (exact) return exact
  const near = all.filter((place) => editDistance(matchKey(place), matchKey(name)) === 1)
  if (near.length !== 1 || name.length < 5) return name
  checks.push(`“${name}” was read as ${near[0]}.`)
  return near[0]
}

/** "Transport of Spirit To Dodoma", "Trip to Dodoma", or empty. */
function describe(text: string, known: string[], checks: string[]): string {
  const named = cargoOf(text)
  const other = named === '' ? /\b(?:trips?|safari)\s+(?:of|za|ya)\s+([a-z]{3,})/i.exec(text)?.[1] : undefined
  const cargo = named || (other ? other[0].toUpperCase() + other.slice(1).toLowerCase() : '')
  const places = (words: string | undefined, before: string) =>
    words === undefined
      ? ''
      : placesOf(`${before} ${words}`)
          .filter((place) => cargoOf(place) === '') // "trip to maize" names no place
          .map((place) => settlePlace(place, known, checks))
          .join(' and ')
  let from = places(/\b(?:from|kutoka)\s+(.+?)(?=\s+(?:to|kwenda)\b|$)/i.exec(text)?.[1], 'from')
  let to = places(/\b(?:to|kwenda)\s+(.+)$/i.exec(text)?.[1], 'to')
  // "to Njombe for Maize" is going there to load.
  if (from === '' && cargo !== '' && /\b(?:to|kwenda)\s+[\w' ]+?\s+(?:for|kwa)\s/i.test(text)) [from, to] = [to, '']
  if (cargo === '') return to !== '' ? `Trip to ${to}` : from !== '' ? `Trip from ${from}` : ''
  return `Transport of ${cargo}${from === '' ? '' : ` From ${from}`}${to === '' ? '' : ` To ${to}`}`
}

/** Writes the cargo into a description that does not name one. */
export function withCargo(description: string, cargo: string): string {
  const place = /\b(?:from|to)\s.*$/i.exec(description)?.[0] ?? ''
  return `Transport of ${cargo}${place === '' ? '' : ` ${place[0].toUpperCase()}${place.slice(1)}`}`
}

/** The name and time WhatsApp puts in front of a copied message. */
const COPIED_FROM = /^\s*(?:\[[^\]]*\d{1,2}:\d{2}[^\]]*\]\s*[^:]{1,40}:|\d{1,2}[/.]\d{1,2}[/.]\d{2,4},?\s+\d{1,2}:\d{2}[^-–]{0,6}[-–]\s*[^:]{1,40}:)\s*/

/* ------------------------------------------------------------------- reading */

/** `messages` are the lines of every message; pasted words are one message. */
export function readTripMessages(messages: string[][], options: { writtenAt: Date; fleet: Fleet }): TripReading {
  const tidy = messages.map((lines) => lines.map((line) => line.replace(COPIED_FROM, '').replace(/\s+/g, ' ').trim()).filter((line) => line !== ''))
  const lines = tidy.flat()
  COUNT.lastIndex = 0
  const isList = lines.some((line) => line.search(COUNT) >= 0)
  const reading = isList ? readList(lines, options.fleet) : readRequests(tidy, options.fleet)

  const before = isList ? lines.slice(0, Math.max(1, lines.findIndex((line) => findTruck(line) !== null))) : lines
  const month = namedMonth(before, options.writtenAt)

  // The driver comes from the newest report this truck is in.
  for (const row of reading.rows) {
    const known = options.fleet.trucks.find((item) => isSameWord(item.truck, row.truck))
    if (known) {
      row.truck = known.truck
      row.driver = known.driver
      if (/\s(?:and|na)\s|[&/]/i.test(known.driver)) {
        row.checks.push(`Two drivers shared this truck in ${monthName(known.month)}. Who made these trips?`)
      }
      continue
    }
    if (options.fleet.trucks.length === 0) continue
    const near = findSimilarWord(row.truck, options.fleet.trucks.map((item) => item.truck))
    row.checks.push(`${row.truck} is not in your earlier reports.${near ? ` Is it ${near}?` : ''}`)
  }
  return { ...reading, month }
}

function readList(lines: string[], fleet: Fleet): Omit<TripReading, 'month'> {
  const problems: string[] = []
  const written: WrittenTotals = { trucks: [], all: null }
  const numbers: number[] = []
  const seen: { truck: string; rows: TripRow[]; total: number | null }[] = []
  let current: (typeof seen)[number] | null = null
  /** The total lines that do not clearly belong to one truck. */
  let lastTotal: { value: number; of: (typeof seen)[number] } | null = null

  const add = (text: string, trips: string) => {
    if (!current) return
    const checks: string[] = []
    const row: TripRow = { truck: current.truck, driver: '', description: describe(text, fleet.places, checks), trips, checks }
    if (trips === '') row.checks.push(`The number of trips could not be read: “${text.trim()}”.`)
    current.rows.push(row)
  }

  for (const whole of lines) {
    let line = whole
    const found = findTruck(line)
    // "Rescue of T 111 AAA" under another truck is about that other truck.
    if (found && !/\b(?:resc\w*|help)\b/i.test(found.before)) {
      const number = /^\W*(\d{1,2})\s*[.):-]/.exec(found.before)?.[1]
      if (number) numbers.push(Number(number))
      current = { truck: found.truck, rows: [], total: null }
      seen.push(current)
      line = found.after
      lastTotal = null
    }
    if (!current) continue

    if (TOTAL.test(line)) {
      const value = new RegExp(`\\b${NUMBER}\\b`, 'i').exec(line.replace(/^\s*\w\s*[).]/, ''))?.[1]
      if (value === undefined) continue
      // The first total under a truck is its own, unless it has one already.
      if (current.total === null && lastTotal === null) {
        current.total = numberOf(value)
        lastTotal = { value: current.total, of: current }
      } else {
        written.all = numberOf(value)
      }
      continue
    }

    const text = line.replace(/^\s*(?:[a-z]|[ivx]{1,4}|\d{1,2})\s*[).:]\s*/i, '')
    const counts = [...text.matchAll(COUNT)]
    if (counts.length > 0) {
      counts.forEach((match, index) => {
        // Words before the first number belong to it: "To Dodoma 1 trip".
        const start = index === 0 ? 0 : match.index
        add(text.slice(start, counts[index + 1]?.index).replace(/[\s,;]+$|\s+(?:and|na)\s*$/gi, ''), String(numberOf(match[1] ?? match[2])))
      })
    } else if (ONLY_NUMBER.test(text)) {
      add('', String(numberOf(ONLY_NUMBER.exec(text)?.[1] ?? '')))
    } else if (/\b(?:trips?|safari)\b/i.test(text)) {
      add(text, '')
    }
  }

  // "Total trips 30" under a last truck without a total of its own is the
  // total of the whole list, unless it is exactly what that truck made.
  const last = seen[seen.length - 1]
  const sumOf = (list: TripRow[]) => list.reduce((sum, row) => sum + Number(row.trips || 0), 0)
  if (last && last.total !== null && written.all === null && seen.length > 1 && last.total !== sumOf(last.rows)) {
    written.all = last.total
    last.total = null
  }
  for (const { truck, total } of seen) if (total !== null) written.trucks.push({ truck, total })

  for (const item of seen) {
    if (item.rows.length > 0) continue
    item.rows.push({ truck: item.truck, driver: '', description: '', trips: '', checks: ['No number of trips is written for this truck.'] })
  }
  const missing = Array.from({ length: Math.max(0, ...numbers) }, (_, at) => at + 1).filter((number) => !numbers.includes(number))
  if (numbers.length > 1 && missing.length > 0) {
    problems.push(`The list skips number ${missing.join(', ')}. Is a truck missing?`)
  }
  return { rows: seen.flatMap((item) => item.rows), written, problems, from: 'list' }
}

/** Counts the requests for mileage, when nobody wrote a list. */
function readRequests(messages: string[][], fleet: Fleet): Omit<TripReading, 'month'> {
  const rows = new Map<string, { row: TripRow; days: string[] }>()
  let waiting: string[] = [] // the requests that have no day yet
  for (const message of messages) {
    const text = message.join(' ')
    const truck = findTruck(text)?.truck
    const asked = message.find((line) => /\b(?:mil[e]?age|posho)\b.*\b(?:trip|safari)\b/i.test(line))
    if (truck && asked && !/\bextra\b/i.test(asked)) {
      const checks: string[] = []
      const words = /\b(?:trip|safari)\b.*$/i.exec(asked)?.[0].replace(/\b(?:\d+|six|five|four|three|two|seven)\s+days?\b.*$|\beach\b.*$/i, '') ?? ''
      const description = describe(`${words} `, fleet.places, checks)
      const key = `${truck}|${description}`
      // The same request twice before the next date is a message sent again.
      if (waiting.includes(key)) continue
      waiting.push(key)
      const line = rows.get(key) ?? { row: { truck, driver: '', description, trips: '0', checks }, days: [] }
      line.row.trips = String(Number(line.row.trips) + 1)
      rows.set(key, line)
      continue
    }
    const date = findChatDate(text)
    if (!date) continue
    for (const key of waiting) rows.get(key)?.days.push(String(date.day))
    waiting = []
  }
  return {
    rows: [...rows.values()].map(({ row, days }) => ({
      ...row,
      checks: [`Counted from ${plural(Number(row.trips), 'request')} for mileage${days.length > 0 ? ` (day ${days.join(' and ')})` : ''}.`, ...row.checks],
    })),
    written: { trucks: [], all: null },
    problems:
      rows.size > 0
        ? ['There is no list of trips here, so the requests for mileage were counted. A trip without such a request is missing.']
        : [],
    from: 'requests',
  }
}

/* -------------------------------------------------------------------- checks */

const sumOf = (rows: TripRow[]) => rows.reduce((sum, row) => sum + (Number(row.trips) || 0), 0)

/**
 * Compares the rows, as they are now, with the totals in the message. Each
 * line that comes back is a reason to ask or to count again.
 */
export function compareTotals(rows: TripRow[], written: WrittenTotals): string[] {
  const found: string[] = []
  for (const { truck, total } of written.trucks) {
    const sum = sumOf(rows.filter((row) => isSameWord(row.truck, truck)))
    if (sum !== total) found.push(`${truck}: the message says ${total} in total, but its trips add up to ${sum}.`)
  }
  const all = sumOf(rows)
  if (written.all !== null && written.all !== all) {
    found.push(`The message says ${written.all} trips in total, but the trucks together made ${all}.`)
  }
  return found
}

/** Trucks that are there twice. */
export function repeatedTrucks(rows: TripRow[]): string[] {
  const found: string[] = []
  rows.forEach((row, index) => {
    // Lines under each other are one truck with several destinations.
    const again = index > 0 && !isSameWord(rows[index - 1].truck, row.truck) && rows.slice(0, index).some((other) => isSameWord(other.truck, row.truck))
    if (again) found.push(`${row.truck} is in the list twice. Were its trips counted twice?`)
  })
  return [...new Set(found)]
}

/** Is this message about the trucks of the newest report, or about other trucks? */
export const isSameFleet = (rows: TripRow[], fleet: Fleet) =>
  rows.some((row) => fleet.latest.some((truck) => isSameWord(row.truck, truck)))

/** Trucks of the newest earlier report that are not in this one. */
export const missingTrucks = (rows: TripRow[], fleet: Fleet) =>
  isSameFleet(rows, fleet) ? fleet.latest.filter((truck) => !rows.some((row) => isSameWord(row.truck, truck))) : []

/* -------------------------------------------------------------- the document */

export const reportTitle = (month: string, company: string) =>
  `TRANSPORT REPORT${month === '' ? '' : ` FOR ${monthName(month).toUpperCase()}`}${company}`

/** The transport report: one number for each truck, and a line for each destination. */
export function makeTransportReport(title: string, rows: TripRow[]): SheetDocument {
  const template = TEMPLATES.find((item) => item.key === 'transport') ?? TEMPLATES[0]
  const columns: Column[] = template.columns.map((column) => ({ ...column, id: newId('col') }))
  const now = new Date().toISOString()
  const trucks: string[] = []
  return {
    id: newId('doc'),
    title,
    subtitle: '',
    createdAt: now,
    updatedAt: now,
    columns,
    rows: rows.map((row) => {
      if (!trucks.some((truck) => isSameWord(truck, row.truck))) trucks.push(row.truck)
      const number = trucks.findIndex((truck) => isSameWord(truck, row.truck)) + 1
      // In the order of the template: SN, driver, truck, description, trips.
      const cells = [String(number), row.driver.trim(), row.truck.trim(), row.description.trim(), row.trips]
      return { id: newId('row'), values: Object.fromEntries(columns.map((column, index) => [column.id, cells[index] ?? ''])) }
    }),
    settings: { ...DEFAULT_SETTINGS, ...template.settings },
  }
}
