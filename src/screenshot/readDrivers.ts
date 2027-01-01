/**
 * screenshot/readDrivers.ts
 * -------------------------
 * Making a drivers list out of chat messages: truck, driver and phone number.
 *
 * It reads three ways of writing:
 *   - a request: "Truck no T 111 AAA / Driver name Juma / Phone no.0700 000 001",
 *   - the list of salaries: "1. Juma Ali / phone no. 0700 000 001",
 *   - a plain list: "T 111 AAA  Juma Ali  0700 000 001".
 *
 * A phone number in a request is often of somebody else, who gets the money
 * ("Pay to Musa / Phone no..."). Such a number is never given to the driver.
 */

import type { ChatMessage } from './chatMessages'
import { findAmounts, findChatDate, findTrucks, usualTruck } from './readExpenses'
import { findSimilarWord, isSameWord } from '../utils/normalize'

export interface DriverEntry {
  truck: string
  driver: string
  /** "0700 000 001", or empty when no number of the driver was found. */
  phone: string
  /** What a person should look at. */
  checks: string[]
  /** The message that says most about this driver. */
  message: ChatMessage
}

/** One time a driver was named. */
interface Sighting {
  name: string
  truck: string
  phone: string
  message: ChatMessage
  /** A number in the message that belongs to somebody else. */
  other: string
  /** In a list of drivers the number surely belongs to the name. */
  list: boolean
}

const PHONE = /(?<!\d)(?:\+?\s?255\s?|0)([67](?:\s?\d){8})(?!\s?\d{3})(?!\d)/

/** "0700 000001" and "+255 700 000 001" are both "0700 000 001". */
export function findPhone(text: string): string {
  const digits = PHONE.exec(text)?.[1].replace(/\s/g, '')
  return digits ? `0${digits.slice(0, 3)} ${digits.slice(3, 6)} ${digits.slice(6)}` : ''
}

const LABELS = /\b(?:truck|gari|driver|dereva|phone|simu|name|nam[ae]|jina|number|numb?er|no|n0|sn|tel|mobile)\b[.:]*/gi
const CLOCK = /\s\d{1,2}[:.]?\d{2}\W*$/

/** A name of one to four words, or empty when it is something else. */
function asName(text: string): string {
  const words = text.replace(CLOCK, '').replace(/[^\p{L}' ]/gu, ' ').trim().split(/\s+/)
  if (words.length > 4 || words.some((word) => word.length < 2) || !words.some((word) => word.length > 2)) return ''
  const capitals = words.every((word) => word === word.toUpperCase())
  return words.map((word) => (capitals ? word : word[0].toUpperCase() + word.slice(1).toLowerCase())).join(' ')
}

const first = (name: string) => name.split(' ')[0]
const isSamePerson = (a: string, b: string) => {
  const [left, right] = [first(a), first(b)]
  return isSameWord(left, right) || (left.length > 4 && right.length > 4 && left[0] === right[0] && findSimilarWord(left, [right]) !== null)
}

/** The number of the driver in a request, and a number of somebody else. */
function phonesIn(lines: string[], driver: string): { phone: string; other: string } {
  let phone = ''
  let other = ''
  lines.forEach((line, index) => {
    const number = findPhone(line)
    if (number === '') return
    // Who gets the money is on the same line, the line above, or the line below.
    const near = [lines[index - 1] ?? '', line, lines[index + 1] ?? '']
    const paid = /\b(?:pay|send|lipa|tuma)\b[\w ]*?\b(?:to|kwa)\b[\s.:]*([a-z]{3,})?/i.exec(`${near[0]} ~ ${near[1]}`)
    const named = [near[1].replace(PHONE, ' ').replace(LABELS, ' ').replace(/\b(?:pay|send|lipa|tuma|money|to|kwa)\b[.:]*/gi, ' '), /^\W*name\b/i.test(near[2]) ? near[2].replace(LABELS, ' ') : '']
      .map(asName)
      .find((name) => name !== '')
    const somebodyElse =
      (paid && !(paid[1] && isSamePerson(paid[1], driver)) && !(named && isSamePerson(named, driver))) || (named && !isSamePerson(named, driver))
    if (somebodyElse) other ||= `${number}${named ? ` (${named})` : paid?.[1] ? ` (${asName(paid[1])})` : ''}`
    else phone ||= number
  })
  return { phone, other }
}

export function readDrivers(
  messages: ChatMessage[],
  options: { knownTrucks?: string[]; knownDrivers?: { driver: string; truck: string }[] } = {},
): DriverEntry[] {
  const found: Sighting[] = []

  for (const message of messages) {
    const { lines } = message
    const text = lines.join(' ')
    const trucks = findTrucks(text)
    const nameLine = lines.find((line) => /\bdriver\s+nam\w\b/i.test(line) && !/\bphone\b.*\bdriver\b/i.test(line))
    const name = nameLine ? asName(nameLine.replace(/^.*?\bdriver\s+nam\w\b[\s.:]*/i, '').replace(PHONE, ' ').replace(LABELS, ' ')) : ''

    if (name !== '') {
      found.push({ name, truck: trucks.length === 1 ? trucks[0] : '', ...phonesIn(lines, name), message, list: false })
      continue
    }

    // "Nov 29 truck no ni 222 BBB": the truck of the request above was wrong.
    const above = found[found.length - 1]
    if (above && !above.list && above.truck !== '' && trucks.length === 1 && findChatDate(text) && findAmounts(text).length === 0 && lines.length === 1) {
      above.truck = trucks[0]
      continue
    }

    // "Drivers salary / 1. Juma Ali / phone no. 0700 000 001"
    const start = lines.findIndex((line) => /\b(?:drivers|madereva)\b/i.test(line) && !/\b(?:name|phone)\b/i.test(line))
    if (start >= 0 && lines.slice(start + 1).some((line) => /^\W*\d{1,2}\s*[.)]\s*\p{L}/u.test(line))) {
      let person: Sighting | null = null
      for (const line of lines.slice(start + 1)) {
        const numbered = /^\W*\d{1,2}\s*[.)]\s*(\p{L}.*)$/u.exec(line)?.[1]
        if (numbered) {
          const own = asName(numbered.replace(/\d[\d.,]*\s*\/?\s*[=-].*$/, '').replace(PHONE, ' ').replace(/(?<![A-Z0-9])T?\s?\d{3}\s?[A-Z]{3}(?![A-Za-z])/g, ' ').replace(LABELS, ' '))
          person = own === '' ? null : { name: own, truck: findTrucks(numbered)[0] ?? '', phone: findPhone(line), message, other: '', list: true }
          if (person) found.push(person)
        } else if (person) {
          person.phone ||= findPhone(line)
          person.truck ||= findTrucks(line)[0] ?? ''
        }
      }
      continue
    }

    // A plain list has nothing but a truck, a name and a number in each part.
    const parts: string[] = []
    for (const line of lines) {
      if (findTrucks(line).length === 1 || parts.length === 0) parts.push(line)
      else parts[parts.length - 1] += ` ${line}`
    }
    for (const part of parts) {
      const [truck, ...more] = findTrucks(part)
      if (!truck || more.length > 0 || findAmounts(part).length > 0) continue
      const phone = findPhone(part)
      const rest = part
        .replace(PHONE, ' ')
        .replace(/(?<![A-Z0-9])T?\s?\d{3}\s?[A-Z]{3}(?![A-Za-z])/, ' ')
        .replace(LABELS, ' ')
      // Without a number it could be any short sentence about a truck.
      const own = phone !== '' || /^\W*\d{1,2}\s*[.)]/.test(part) ? asName(rest) : ''
      if (own !== '' && !/\b(?:need|trips?|fuel|extra|total|pay|send)\b/i.test(rest)) {
        found.push({ name: own, truck, phone, message, other: '', list: true })
      }
    }
  }

  // All the times one person was named, also when the name is spelled a little differently.
  const people: Sighting[][] = []
  for (const sighting of found) {
    const known = people.find((person) => person.some((item) => isSamePerson(item.name, sighting.name) && !areTwoPeople(item, sighting)))
    if (known) known.push(sighting)
    else people.push([sighting])
  }

  const entries = people.map((person): DriverEntry => {
    const checks: string[] = []
    const driver = fullestName(person.map((item) => item.name))

    const trucks = countWords(person.map((item) => item.truck))
    let truck = trucks[0]?.[0] ?? ''
    if (trucks.length > 1) {
      checks.push(`Also seen on ${trucks.slice(1).map(([other]) => other).join(', ')}.`)
    }
    if (truck === '') {
      truck = usualTruck(first(driver), options.knownDrivers ?? [])
      checks.push(truck === '' ? 'No truck was found for this driver.' : `No truck is written here. ${truck} comes from your documents.`)
    }
    truck = options.knownTrucks?.find((known) => isSameWord(known, truck)) ?? truck

    const phones = countWords(person.flatMap((item) => (item.list ? [item.phone, item.phone, item.phone] : [item.phone])))
    const phone = phones[0]?.[0] ?? ''
    const source =
      (phone === '' ? person.find((item) => item.other !== '') : undefined) ??
      person.find((item) => item.phone === phone && item.list) ?? person.find((item) => item.phone === phone) ?? person[0]
    if (phone === '') {
      const other = person.find((item) => item.other !== '')?.other
      checks.push(other ? `No number of the driver was found. ${other} gets money for this driver, so it was not used.` : 'No phone number was found.')
    } else if (phones.length > 1) {
      checks.push(`Another number was seen too: ${phones.slice(1).map(([number]) => number).join(', ')}.`)
    } else {
      const sure = person.filter((item) => item.phone === phone)
      if (sure.every((item) => item.message.doubtful.some((word) => phone.replace(/\s/g, '').includes(word.replace(/\D/g, '') || '-')))) {
        checks.push('The phone number was hard to read.')
      }
    }
    return { truck, driver, phone, checks, message: source.message }
  })

  for (const entry of entries) {
    const others = entries.filter((other) => other !== entry && entry.truck !== '' && isSameWord(other.truck, entry.truck))
    if (others.length > 0) entry.checks.push(`${others.map((other) => other.driver).join(' and ')} is on ${entry.truck} too.`)
  }
  return entries.sort((a, b) => Number(a.truck === '') - Number(b.truck === '') || a.truck.localeCompare(b.truck))
}

/** Two drivers can have the same first name: another last name AND another truck or number. */
function areTwoPeople(a: Sighting, b: Sighting): boolean {
  const [left, right] = [a.name.split(' ').slice(1).join(' '), b.name.split(' ').slice(1).join(' ')]
  if (left === '' || right === '' || isSameWord(left, right) || findSimilarWord(left, [right]) !== null) {
    // Without last names only a different truck and a different number tell them apart.
    return (left === '' || right === '') && a.truck !== '' && b.truck !== '' && a.truck !== b.truck && a.phone !== '' && b.phone !== '' && a.phone !== b.phone
  }
  return true
}

/** The words with how often they were seen, the most first and the newest first. */
function countWords(words: string[]): [string, number][] {
  const counts = new Map<string, number>()
  for (const word of [...words].reverse()) if (word !== '') counts.set(word, (counts.get(word) ?? 0) + 1)
  return [...counts].sort((a, b) => b[1] - a[1])
}

/** "Victor Anderson" says more than "Victor". The newest way of writing wins. */
function fullestName(names: string[]): string {
  const most = Math.max(...names.map((name) => name.split(' ').length))
  return countWords(names.filter((name) => name.split(' ').length === most))[0][0]
}
