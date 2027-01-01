/**
 * screenshot/readExpenses.ts
 * --------------------------
 * Turning chat messages about trucks into rows of the expenses sheet.
 *
 * The messages are written by people, in English and Swahili, and follow a few
 * habits that this file knows about:
 *
 *   - The request comes first and its day comes in a message after it:
 *     "Truck no T 712 EQQ ... tsh 90,000/=" and then "Tarehe 11". One day can
 *     belong to several requests above it.
 *   - "Pay him 60,000/=" and "andika 90,000/= na co 110,000/=" (write 90,000,
 *     not 110,000) say what the real amount is.
 *   - The amount of a fuel request can be on a picture of a calculator, or in
 *     the message of the bank, next to it.
 *
 * Anything that is not certain is still made into a row, with a line in
 * `checks` that says what a person should look at. Nothing is made up: an
 * amount or a date that cannot be read stays empty.
 */

import type { SheetDocument } from '../types'
import { cellToText, dateSortNumber } from '../utils/format'
import { findSimilarWord, isSameWord, matchKey } from '../utils/normalize'
import { dateKeys, orderByKeys } from '../utils/totals'
import { messageKey } from './chatMessages'
import type { ChatMessage } from './chatMessages'

/** The money columns of the "Total expenses" template that a message can go to. */
export type ExpenseColumn =
  | 'Mileage'
  | 'Salary'
  | 'Maintainance'
  | 'Road Offence'
  | 'Fine / Parking'
  | 'Other Expenses'
  | 'Fuel'
  | 'Spare Parts'

export interface ExpenseEntry {
  /** "2026-12-07", or empty when no date was found. */
  date: string
  description: string
  truck: string
  column: ExpenseColumn
  /** Plain digits, or empty when the amount could not be read. */
  amount: string
  litres: string
  /** What a person should look at. Empty when everything was clear. */
  checks: string[]
  /** The message it came from. */
  message: ChatMessage
}

export interface ExpenseReading {
  entries: ExpenseEntry[]
  /** Messages with an amount or a truck in them that did not become a row. */
  unused: ChatMessage[]
  /** The month the days belong to, e.g. "2026-12". */
  month: string
}

/* --------------------------------------------------------------------- dates */

interface ChatDate {
  day: number
  month?: number
  year?: number
}

/** English and Swahili month names, by their first three letters. */
const MONTHS: Record<string, number> = {
  jan: 1, feb: 2, mar: 3, mac: 3, apr: 4, may: 5, mei: 5, jun: 6, jul: 7,
  aug: 8, ago: 8, sep: 9, oct: 10, okt: 10, nov: 11, dec: 12, des: 12,
}
const MONTH_WORD =
  '(jan(?:uary|uari)?|feb(?:ruary|ruari)?|mar(?:ch)?|machi|apr(?:il|ili)?|may|mei|june?|juni|july?|julai|aug(?:ust)?|ago(?:sti)?|sept?(?:ember|emba)?|o[ck]t(?:ober|oba)?|nov(?:ember|emba)?|de[cs](?:ember|emba)?)'

const DATE_WITH_YEAR = /\b(\d{1,2})[/.-](\d{1,2})[/.-](20\d{2}|\d{2})\b/
const DAY_THEN_MONTH = new RegExp(`\\b(\\d{1,2})(?:st|nd|rd|th)?\\s*${MONTH_WORD}\\b\\.?,?\\s*(20\\d{2})?`, 'i')
const MONTH_THEN_DAY = new RegExp(`\\b${MONTH_WORD}\\.?\\s*(\\d{1,2})(?![\\d,.:/])(?:st|nd|rd|th)?\\b(?:,?\\s*(20\\d{2}))?`, 'i')
/** "16/11" and "30//11", only at the start: elsewhere it can be anything. */
const DAY_SLASH_MONTH = /^\W*(?:kuna\s+)?(?:tar[ea]h[ea]\s*)?(\d{1,2})\s*\/+\s*(\d{1,2})(?![\d,.=])/i
/** "Tarehe 7", and "31 leo" (the 31st, today). */
const SWAHILI_DAY = /\btar[ea]h[ea]\.?\s*(\d{1,2})\b|\b(\d{1,2})\s*leo\b|\bleo\s*(\d{1,2})\b/i

export function findChatDate(text: string): ChatDate | null {
  const valid = (date: ChatDate) =>
    date.day >= 1 && date.day <= 31 && (date.month === undefined || (date.month >= 1 && date.month <= 12)) ? date : null
  const monthOf = (word: string) => MONTHS[word.slice(0, 3).toLowerCase()]
  const yearOf = (word: string | undefined) => (word ? (word.length === 2 ? 2000 : 0) + Number(word) : undefined)

  const full = DATE_WITH_YEAR.exec(text)
  if (full) return valid({ day: Number(full[1]), month: Number(full[2]), year: yearOf(full[3]) })
  const dayFirst = DAY_THEN_MONTH.exec(text)
  if (dayFirst) return valid({ day: Number(dayFirst[1]), month: monthOf(dayFirst[2]), year: yearOf(dayFirst[3]) })
  const monthFirst = MONTH_THEN_DAY.exec(text)
  if (monthFirst) return valid({ day: Number(monthFirst[2]), month: monthOf(monthFirst[1]), year: yearOf(monthFirst[3]) })
  const slash = DAY_SLASH_MONTH.exec(text)
  if (slash) return valid({ day: Number(slash[1]), month: Number(slash[2]) })
  const swahili = SWAHILI_DAY.exec(text)
  if (swahili) return valid({ day: Number(swahili[1] ?? swahili[2] ?? swahili[3]) })
  return null
}

/**
 * The month the bare days ("Tarehe 7") belong to: the one named most in the
 * chat, or else the month in which the screenshots were taken.
 */
function findMonth(texts: string[], takenAt: Date): string {
  const months = new Map<number, number>()
  const years = new Map<number, number>()
  let latestDay = 0
  for (const text of texts) {
    const iso = /\b(20\d{2})-(\d{2})-\d{2}\b/.exec(text)
    const date = iso ? { day: 0, month: Number(iso[2]), year: Number(iso[1]) } : findChatDate(text)
    if (!date) continue
    if (date.month) months.set(date.month, (months.get(date.month) ?? 0) + 1)
    else latestDay = Math.max(latestDay, date.day)
    if (date.year) years.set(date.year, (years.get(date.year) ?? 0) + 1)
  }
  const most = (counts: Map<number, number>) => [...counts].sort((a, b) => b[1] - a[1])[0]?.[0]

  let month = most(months)
  let year = most(years)
  if (month === undefined) {
    // "Tarehe 28" on a screenshot taken on the 3rd is about last month.
    const guess = new Date(takenAt.getFullYear(), takenAt.getMonth() - (latestDay > takenAt.getDate() ? 1 : 0), 1)
    month = guess.getMonth() + 1
    year ??= guess.getFullYear()
  }
  // December read in January belongs to the year before.
  year ??= takenAt.getFullYear() - (month > takenAt.getMonth() + 1 ? 1 : 0)
  return `${year}-${String(month).padStart(2, '0')}`
}

/** The month that is named in the texts, as "2026-12", or empty when none is. */
export function namedMonth(texts: string[], takenAt: Date): string {
  const word = new RegExp(`\\b${MONTH_WORD}\\b`, 'i')
  return texts.some((text) => word.test(text) || DATE_WITH_YEAR.test(text)) ? findMonth(texts.map(addDay), takenAt) : ''
}

/** "for December" has no day; with one, it is read like every other date. */
const addDay = (text: string) =>
  findChatDate(text)?.month ? text : text.replace(new RegExp(`\\b${MONTH_WORD}\\b(?:\\W{0,3}(20\\d{2}))?`, 'i'), ' 1 $1 $2 ')

/* ------------------------------------------------------------------- amounts */

interface FoundAmount {
  value: number
  /** How it was written, when that was not a proper number ("120,00"). */
  odd?: string
}

/** Reads "190,000", "5.000" and "68918". "120,00" lost a zero, and says so. */
export function parseAmount(raw: string): FoundAmount | null {
  const text = raw.replace(/[.,]+$/, '')
  if (/^\d+$/.test(text)) return { value: Number(text) }
  if (/^\d{1,3}([.,]\d{3})+$/.test(text)) return { value: Number(text.replace(/[.,]/g, '')) }
  const short = /^(\d{1,3}(?:,\d{3})*),(\d{1,2})$/.exec(text)
  if (short) return { value: Number(short[1].replace(/,/g, '') + short[2].padEnd(3, '0')), odd: text }
  const value = Number(text.replace(/,/g, ''))
  return Number.isFinite(value) ? { value, odd: text } : null
}

/** "tsh 90,000", "90,000/=" and "90,000". A phone number is none of these. */
const AMOUNT = /\b(?:tshs?|tzs|sh)\.?\s*(\d[\d.,]*)|(\d[\d.,]*)\s*\/\s*[=-]|(?<![\d,])(\d{1,3}(?:,\d{3})+)(?![\d,])/gi

export function findAmounts(text: string): FoundAmount[] {
  return [...text.matchAll(AMOUNT)].flatMap((match) => parseAmount(match[1] ?? match[2] ?? match[3]) ?? [])
}

/** "andika 90,000/= na co 110,000/=": write the first one, not the second. */
const CORRECTION = /\b(?:andika|write|weka)\b(.*)/i
const FUEL_SUM = /(\d+(?:\.\d+)?)\s*[*x×]\s*(\d[\d,]*(?:\.\d+)?)\s*=\s*(\d[\d,]*)/i

function chooseAmount(lines: string[], checks: string[]): number | null {
  const take = (found: FoundAmount) => {
    if (found.odd) checks.push(`The amount is written as “${found.odd}”. Is it ${found.value.toLocaleString('en-US')}?`)
    return found.value
  }
  const last = (test: RegExp) => lines.filter((line) => test.test(line)).flatMap(findAmounts).pop()

  // What is really paid counts most, then the total, then the sum. It can be in
  // the middle of a line: "3 days 90,000/= pay him 2 days 60,000/=".
  const less = [...lines.join(' ').matchAll(/\bpay\s+(?:him|her|them|only)\b(.*?)(?=\bpay\s+(?:him|her|them|only)\b|$)/gi)]
    .flatMap((match) => findAmounts(match[1])[0] ?? [])
    .pop()
  if (less) return take(less)
  const paid = last(/^\W*(?:pay|send|mlipe|mpe|mtumie)\b/i) ?? last(/\b(?:total|jumla)\b/i)
  if (paid) return take(paid)
  const sum = FUEL_SUM.exec(lines.join(' '))
  if (sum) return parseAmount(sum[3])?.value ?? null

  const all = lines.flatMap(findAmounts)
  if (all.length === 0) return null
  if (all.length === 1) return take(all[0])
  checks.push(`There is no total in the message, so ${all.map((item) => item.value.toLocaleString('en-US')).join(' + ')} were added up.`)
  return all.reduce((total, item) => total + item.value, 0)
}

/* ---------------------------------------------------------- trucks and drivers */

export function findTrucks(text: string): string[] {
  const found = [...text.matchAll(/(?<![A-Z0-9])T?\s?(\d{3})\s?([A-Z]{3})(?![A-Za-z])/g)]
    .filter((match) => !/^(TSH|TZS|KSH|USD|LTR)$/.test(match[2]))
    .map((match) => `T${match[1]}${match[2]}`)
  return [...new Set(found)]
}

function findDriver(text: string): string {
  const match = /\bdriver\s+(?:nam\w\b\s*)?[:.]?\s*([a-z]{3,})/i.exec(text)
  return match && /^[A-Z]/.test(match[1]) ? properName(match[1]) : ''
}

const properName = (name: string) => name[0].toUpperCase() + name.slice(1).toLowerCase()

/** Which truck each driver is on, learned from rows like "Extra Mileage (Edga)". */
export function driversFromDocuments(documents: SheetDocument[]): { driver: string; truck: string }[] {
  const pairs: { driver: string; truck: string }[] = []
  for (const document of documents) {
    // A drivers list says it directly.
    const idOf = (pattern: RegExp) => document.columns?.find((column) => pattern.test(column.name))?.id
    const [driverId, truckId] = [idOf(/driver/i), idOf(/truck/i)]
    if (driverId && truckId && idOf(/phone/i)) {
      for (const row of document.rows) {
        const [driver, truck] = [driverId, truckId].map((id) => cellToText(row.values[id]).trim())
        if (driver !== '' && truck !== '') pairs.push({ driver: properName(driver.split(/\s+/)[0]), truck })
      }
      continue
    }
    for (const row of document.rows) {
      const cells = Object.values(row.values).map(cellToText)
      const truck = cells.find((text) => /^T?\s?\d{3}\s?[A-Z]{3}$/i.test(text.trim()))
      const driver = cells.map((text) => /\(\s*([A-Za-z]{3,})\s*\)/.exec(text)?.[1]).find(Boolean)
      if (truck && driver) pairs.push({ driver: properName(driver), truck: truck.trim() })
    }
  }
  return pairs
}

/** The truck a driver was seen on most. */
export function usualTruck(driver: string, pairs: { driver: string; truck: string }[]): string {
  const counts = new Map<string, number>()
  for (const pair of pairs) {
    if (isSameWord(pair.driver, driver)) counts.set(pair.truck, (counts.get(pair.truck) ?? 0) + 1)
  }
  return [...counts].sort((a, b) => b[1] - a[1])[0]?.[0] ?? ''
}

/* -------------------------------------------------------------- what it is for */

interface Kind {
  column: ExpenseColumn
  description: string
  /** Is the driver's name written behind the description? */
  named: boolean
  unsure?: boolean
}

/** The words without the day, so "tarehe 19 L 17" is 17 litres and not 19. */
function withoutDate(text: string): string {
  return [DATE_WITH_YEAR, DAY_THEN_MONTH, MONTH_THEN_DAY, SWAHILI_DAY].reduce((rest, pattern) => rest.replace(pattern, ' '), text)
}

const LITRES = /(\d+(?:\.\d+)?)\s*(?:l|lt|ltrs?|lita|lit(?:re|er)s?)\b|\b(?:l|lita|lit(?:re|er)s?)\.?\s+(\d+(?:\.\d+)?)\b/i
const FUEL = /\b(?:fuel|mafuta|diesel|petrol)\b/i
const MAINTENANCE_WORD = /\bmai\w*nce\b|repair|matengenezo/i

function findLitres(text: string): number | null {
  const match = LITRES.exec(withoutDate(text))
  if (match) return Number(match[1] ?? match[2])
  const sum = FUEL.test(text) ? FUEL_SUM.exec(text) : null
  return sum ? Math.min(Number(sum[1]), Number(sum[2].replace(/,/g, ''))) : null
}

/** What the message is about. The order matters: a sick driver is paid "3 days of mileage". */
function findKind(text: string): Kind | null {
  const has = (pattern: RegExp) => pattern.test(text)

  if (has(/salary|salaries|mshahara|mishahara/i)) {
    return has(/supervisor|manager|meneja|msimamizi/i)
      ? { column: 'Salary', description: 'Supervisor/Manager Salary', named: false }
      : { column: 'Salary', description: 'Driver Salary', named: true }
  }
  if (has(/\bsick\b|hospital|treatment|matibabu|mgonjwa/i)) {
    return { column: 'Other Expenses', description: 'Payment for Treatment', named: true }
  }
  if (has(/police|polisi|traffic|trafiki|road offen[cs]e/i)) {
    return { column: 'Road Offence', description: 'Police Offence', named: false }
  }
  if (has(/parking|\bfine\b|\bfaini\b/i)) {
    return { column: 'Fine / Parking', description: 'Parking Fine', named: false }
  }
  // "Fuel tank" and "fuel pump" are repairs, unless litres are asked for too.
  const wantsFuel = FUEL.test(text) && (findLitres(text) !== null || !has(/fuel\s+(tank|pump|filter)/i))
  if (wantsFuel) {
    return { column: 'Fuel', description: has(/extra|zaidi|ongeza/i) ? 'Extra Fuel' : 'Fuel', named: true }
  }
  if (has(/rescue|equipment/i)) {
    return { column: 'Other Expenses', description: 'Payment of Equipment for Rescue', named: false }
  }
  if (has(/mil[e]?age|\bposho\b/i)) {
    const description = has(/weigh\w*\s+bri/i) ? 'Mileage and Weight Bridge' : has(/extra/i) ? 'Extra Mileage' : 'Mileage'
    return { column: 'Mileage', description, named: true }
  }
  if (has(/labou?r|\bfundi\b|weld|breakdown|\bbelt\b|co?u?pp?ling|spare|\bty?i?res?\b|\bbuy\b|offload|\bpipe\b/i) || MAINTENANCE_WORD.test(text)) {
    return { column: has(/\bspares?\b/i) ? 'Spare Parts' : 'Maintainance', description: describeRepair(text), named: false }
  }
  // Last, because security is often only the reason for mileage or labour.
  if (has(/\bsecurity\b|\bulinzi\b|\bmlinzi\b/i)) {
    return { column: 'Other Expenses', description: 'Payment for Security', named: false }
  }
  return null
}

function describeRepair(text: string): string {
  const has = (pattern: RegExp) => pattern.test(text)
  const bought = /\b(?:buy|purchase|kununua)\s+(?:a\s+|an\s+|the\s+)?([a-z][a-z ]*?)(?=\s+(?:at|in|for|from|price|cost|tsh|tzs)\b|\s*[\d.,]|\s*$)/i.exec(text)
  if (bought) return `Purchase of ${bought[1].toLowerCase()}`
  if (has(/fuel\s+tank/i)) return 'Fuel Tank Maintenance'
  const labour = has(/labou?r|\bfundi\b/i)
  if (labour && has(/\bwir(?:e|ing)\b/i)) return 'Labour Charge for Wire Maintenance'
  if (has(/offload|\bbags\b/i)) return 'Labour Charge'
  if (labour && (MAINTENANCE_WORD.test(text) || has(/breakdown|weld|co?u?pp?ling|\bpipe\b/i))) return 'Labour Charge and Maintenance'
  return labour ? 'Labour Charge' : 'Maintenance'
}

/* ---------------------------------------------------------------- the reading */

/** A row that is still being put together. */
interface Draft {
  index: number
  key: string
  message: ChatMessage
  kind: Kind
  driver: string
  truck: string
  amount: number | null
  litres: number | null
  date: ChatDate | null
  checks: string[]
  /** How many rows share an amount found outside the message. */
  sharedBy: number
}

/** An amount written somewhere near a request instead of in it. */
interface Hint {
  index: number
  value: number
  /** The readings of a receipt that do not agree. None of them is used then. */
  unsure?: string
  from: string
  message: ChatMessage
}

/** The words in front of the lines of a payment receipt. */
const RECEIPT_LINE = /^\W*(?:forwarded|date|sender|destination|recipient|amount|charges|total amount|selcom receipt|tips status)\b/i

/**
 * Makes the messages ready: the lines of one receipt are put together, and a
 * message with two dates in it ("16/11 manager salary ... 30/11 drivers
 * salary") becomes two messages.
 */
function prepareMessages(found: ChatMessage[]): ChatMessage[] {
  const ready: ChatMessage[] = []
  let receipt: ChatMessage | null = null
  for (const message of found) {
    const inside: boolean = receipt !== null && message.lines.some((line) => RECEIPT_LINE.test(line))
    if (inside || RECEIPT_LINE.test(message.lines[0])) {
      if (receipt && receipt.picture === message.picture) {
        receipt.lines.push(...message.lines)
        receipt.doubtful.push(...message.doubtful)
        receipt.bottom = message.bottom
      } else {
        receipt = { ...message, lines: [...message.lines], doubtful: [...message.doubtful] }
        ready.push(receipt)
      }
      continue
    }
    receipt = null
    let lines: string[] = []
    for (const line of message.lines) {
      const isDate = /^\W*(?:tar[ea]h[ea]\s*)?\d{1,2}\s*\/+\s*\d{1,2}(?:\/+\d*)?\W*$/i.test(line)
      if (isDate && lines.some((above) => findAmounts(above).length > 0)) {
        ready.push({ ...message, lines })
        lines = []
      }
      lines.push(line)
    }
    ready.push({ ...message, lines })
  }
  return ready
}

const BANK_MESSAGE = /\bmuamala\b|umefanikiwa|\brisiti\b|simbanking|m-?pesa|tigo\s?pesa|airtel money|\bselcom\b|\btotal amount\b/i

export function readExpenses(
  found: ChatMessage[],
  options: { takenAt: Date; knownTrucks?: string[]; knownDrivers?: { driver: string; truck: string }[] },
): ExpenseReading {
  const messages = prepareMessages(found)
  const texts = messages.map((message) => message.lines.join(' '))
  const month = findMonth(texts, options.takenAt)
  const drafts: Draft[] = []
  const hints: Hint[] = []
  const unused: ChatMessage[] = []
  let waiting: Draft[] = [] // the requests that have no day yet
  let lastDate: ChatDate | null = null

  /** Requests whose own day never came belong to the day above them. */
  const closeWaiting = () => {
    for (const draft of waiting) {
      draft.date = lastDate
      draft.checks.push(
        lastDate ? 'No date was written after this message, so the last date above it was used.' : 'No date was found.',
      )
    }
    waiting = []
  }

  messages.forEach((message, index) => {
    const text = texts[index]
    const date = findChatDate(text)
    const key = messageKey(message)

    // The bank and a calculator only know the amount, not what it is for.
    if (BANK_MESSAGE.test(text)) {
      // A receipt says the amount twice, which shows when a digit was misread.
      const receipt = [...text.matchAll(/\bamount\s*(.*?)(?=\b(?:charges|total|selcom|tips)\b|$)/gi)].flatMap((match) => findAmounts(match[1]))
      const differs = receipt.some((item) => item.odd || item.value !== receipt[0].value)
      const unsure = differs ? receipt.map((item) => item.odd ?? item.value.toLocaleString('en-US')).join(' and ') : undefined
      const amount = receipt[0] ?? findAmounts(text)[0]
      if (amount) hints.push({ index, value: amount.value, unsure, from: 'the message of the bank', message })
      return
    }
    const calculated = message.lines.find((line) => /^\D{0,3}\d{1,3}(,\d{3})+\D{0,3}$/.test(line))
    if (calculated && !/[a-z]{3,}/i.test(text)) {
      hints.push({ index, value: findAmounts(calculated)[0].value, from: 'the picture of a calculator', message })
      return
    }

    const setWaitingDate = (found: ChatDate) => {
      // Half a number is not a number: "25" that was cut through can look like
      // "28", so the date is left empty instead of being wrong.
      for (const draft of waiting) {
        if (message.cut) draft.checks.push('The date is cut off at the edge of the picture. Please type it in.')
        else draft.date = found
      }
      waiting = []
      if (!message.cut) lastDate = found
    }

    const correction = CORRECTION.exec(text)
    const corrected = correction ? findAmounts(correction[1])[0] : undefined
    const target = waiting[waiting.length - 1]
    if (corrected && target) {
      target.checks.push(`A later message says to write ${corrected.value.toLocaleString('en-US')}.`)
      target.amount = corrected.value
      if (date) setWaitingDate(date)
      return
    }

    const trucks = findTrucks(text)
    const kind = findKind(text)

    // "Nov 29 truck no ni 711 EQQ": the truck of the message above was wrong.
    if (target && target.truck !== '' && !kind && trucks.length === 1 && findAmounts(text).length === 0) {
      if (target.truck !== trucks[0]) {
        target.checks.push(`The message says ${target.truck}, but a later message says the truck is ${trucks[0]}.`)
        target.truck = trucks[0]
      }
      if (date) setWaitingDate(date)
      return
    }

    const checks: string[] = []
    const amount = chooseAmount(message.lines, checks)
    const litres = kind?.column === 'Fuel' ? findLitres(text) : null
    const isRequest = kind ? trucks.length > 0 || amount !== null || litres !== null : trucks.length > 0 && amount !== null

    if (!isRequest) {
      if (date) setWaitingDate(date)
      else if (amount !== null || trucks.length > 0) unused.push(message)
      return
    }

    // A reply shows the message it answers once more. That is not a new request.
    const above = waiting[waiting.length - 1]
    if (above && (key.includes(above.key) || above.key.includes(key))) {
      if (date) setWaitingDate(date)
      return
    }

    if (kind?.column === 'Mileage' && MAINTENANCE_WORD.test(text)) {
      checks.push('This message asks for mileage and for maintenance. The amount is for both together.')
    }
    const doubtful = message.doubtful.filter((word) => findAmounts(word).some((item) => item.value === amount))
    if (doubtful.length > 0) checks.push('The amount was hard to read.')

    const base = {
      index,
      key,
      message,
      kind: kind ?? { column: 'Other Expenses' as const, description: 'Other Expenses', named: true, unsure: true },
      litres,
      date: null,
    }
    const made: Draft[] = []
    const people =
      base.kind.column === 'Salary'
        ? message.lines.flatMap((line) => {
            const name = /^\W*\d{1,2}\s*[.)]\s*([A-Z][a-z]{2,})/.exec(line)?.[1]
            return name ? [{ name, own: findAmounts(line)[0]?.value }] : []
          })
        : []
    if (people.length > 0) {
      for (const person of people) {
        // An amount behind the name is the salary of that person.
        made.push({
          ...base,
          driver: properName(person.name),
          truck: '',
          amount: person.own ?? amount,
          checks: person.own === undefined ? [...checks] : [],
          sharedBy: 1,
        })
      }
    } else if (trucks.length > 1) {
      // "Each truck 20L", or one amount for all of them together.
      const each = /\beach\b|\bkila\b/i.test(text)
      const share = (value: number | null) => (value === null || each ? value : value / trucks.length)
      for (const truck of trucks) {
        const own = [...checks]
        if (amount !== null || (litres !== null && !each)) {
          own.push(
            `This message is about ${trucks.length} trucks. Please check that ${each ? 'the amount is for each of them' : 'it was shared correctly'}.`,
          )
        }
        made.push({ ...base, driver: '', truck, amount: share(amount), litres: share(litres), checks: own, sharedBy: trucks.length })
      }
    } else {
      made.push({ ...base, driver: findDriver(text), truck: trucks[0] ?? '', amount, checks, sharedBy: 1 })
    }

    drafts.push(...made)
    if (date) {
      // A request with its own day says nothing about the ones above it.
      closeWaiting()
      for (const draft of made) draft.date = date
      lastDate = date
    } else {
      waiting.push(...made)
    }
  })
  closeWaiting()

  useHints(drafts, hints, unused)
  settleTrucks(drafts, options.knownTrucks ?? [])
  settleDrivers(drafts, options.knownDrivers ?? [])
  checkFuelPrices(drafts)

  const entries = drafts.map((draft): ExpenseEntry => {
    const checks = [...draft.checks]
    if (draft.amount === null) checks.push('No amount could be read. Please type it in.')
    if (draft.truck === '') checks.push('No truck number was found.')
    if (draft.kind.unsure) checks.push('It is not clear what this is for. Please choose the column and the description.')
    const saved = options.knownTrucks?.find((truck) => isSameWord(truck, draft.truck))
    return {
      date: draft.date ? toIso(draft.date, month) : '',
      description: draft.kind.named && draft.driver !== '' ? `${draft.kind.description} (${draft.driver})` : draft.kind.description,
      truck: saved ?? draft.truck,
      column: draft.kind.column,
      amount: draft.amount === null ? '' : plain(draft.amount),
      litres: draft.litres === null ? '' : plain(draft.litres),
      checks,
      message: draft.message,
    }
  })

  // The chat is not always in the order of the days, but the sheet is.
  return { entries: orderByKeys(entries, dateKeys(entries.map((entry) => entry.date))), unused, month }
}

const plain = (value: number) => String(Math.round(value * 100) / 100)

function toIso(date: ChatDate, month: string): string {
  const [year, usual] = month.split('-').map(Number)
  const iso = [date.year ?? year, date.month ?? usual, date.day].map((part) => String(part).padStart(2, '0')).join('-')
  // 31 November does not exist, so it is not a date.
  const key = dateSortNumber(iso)
  return key !== null && new Date(key).getUTCDate() === date.day ? iso : ''
}

/** Gives every amount found beside a request to the nearest request without one. */
function useHints(drafts: Draft[], hints: Hint[], unused: ChatMessage[]): void {
  for (const hint of hints) {
    const fits = (draft: Draft) => {
      if (draft.amount !== null || Math.abs(draft.index - hint.index) > 3) return false
      if (draft.litres === null) return true
      const price = hint.value / (draft.litres * draft.sharedBy)
      return price > 500 && price < 20_000 // shillings for one litre
    }
    const nearest = drafts
      .filter(fits)
      .sort((a, b) => Math.abs(a.index - hint.index) - Math.abs(b.index - hint.index))[0]
    if (!nearest) {
      unused.push(hint.message)
      continue
    }
    for (const draft of drafts.filter((item) => item.index === nearest.index)) {
      if (hint.unsure) {
        draft.checks.push(`The amount is on the receipt next to it, but it was hard to read (${hint.unsure}).`)
        continue
      }
      draft.amount = hint.value / draft.sharedBy
      draft.checks.push(
        `The amount comes from ${hint.from} next to it${draft.sharedBy > 1 ? `, shared by ${draft.sharedBy} trucks` : ''}.`,
      )
    }
  }
}

/**
 * "T706EEQ" is T706EQQ when that truck is known. Only the letters may differ:
 * T711EQQ and T712EQQ are two real trucks.
 */
function settleTrucks(drafts: Draft[], known: string[]): void {
  const seen = new Map<string, number>(known.map((truck) => [matchKey(truck), 100]))
  for (const { truck } of drafts) if (truck !== '') seen.set(truck, (seen.get(truck) ?? 0) + 1)
  for (const draft of drafts) {
    const count = seen.get(draft.truck) ?? 0
    if (draft.truck === '' || count > 1) continue
    const better = [...seen].filter(
      ([truck, times]) => times > count && truck.slice(0, 4) === draft.truck.slice(0, 4) && findSimilarWord(draft.truck, [truck]) !== null,
    )
    if (better.length !== 1) continue
    draft.checks.push(`The message says ${draft.truck}. ${better[0][0]} was used, because that is a truck you have.`)
    draft.truck = better[0][0]
  }
}

/** Makes one name out of "Ladric" and "Lodric", and finds the truck of a driver. */
function settleDrivers(drafts: Draft[], known: { driver: string; truck: string }[]): void {
  const counts = new Map<string, number>()
  for (const { driver } of drafts) if (driver !== '') counts.set(driver, (counts.get(driver) ?? 0) + 1)
  for (const draft of drafts) {
    if (draft.driver === '') continue
    const more = [...counts].filter(([, count]) => count > (counts.get(draft.driver) ?? 0)).map(([name]) => name)
    draft.driver = findSimilarWord(draft.driver, more) ?? draft.driver
  }

  const here = drafts.filter((draft) => draft.driver !== '' && draft.truck !== '')
  for (const draft of drafts) {
    if (draft.truck !== '') continue
    if (draft.kind.column === 'Salary' && draft.driver === '') {
      draft.truck = 'Nil' // the supervisor has no truck
      continue
    }
    const truck = usualTruck(draft.driver, here) || usualTruck(draft.driver, known)
    if (truck === '') continue
    draft.truck = truck
    draft.checks.push(`No truck is written here. ${truck} is the usual truck of ${draft.driver}.`)
  }
}

/** Points out a fuel row whose price per litre is far from the others. */
function checkFuelPrices(drafts: Draft[]): void {
  const priced = drafts.flatMap((draft) =>
    draft.amount && draft.litres ? [{ draft, price: draft.amount / draft.litres }] : [],
  )
  if (priced.length < 3) return
  const usual = priced.map((item) => item.price).sort((a, b) => a - b)[Math.floor(priced.length / 2)]
  for (const { draft, price } of priced) {
    if (Math.abs(price - usual) > usual * 0.08) {
      draft.checks.push(
        `One litre would cost ${Math.round(price).toLocaleString('en-US')} here, but about ${Math.round(usual).toLocaleString('en-US')} in the other rows.`,
      )
    }
  }
}
