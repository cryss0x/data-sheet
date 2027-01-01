/**
 * constants.ts
 * ------------
 * Fixed words, file names and the "Quick start" examples used by the app.
 */

import type { ColumnType, SavedList, SheetSettings } from './types'

/** App name shown in the header and on the install button. */
export const APP_NAME = 'My Data Sheet'

/** The short privacy note shown in the footer. */
export const PRIVACY_NOTE = 'Your data stays on this computer.'

/** The file that holds all the saved lists (drop-down lists). */
export const LISTS_FILE = '_lists.json'

/** The folder (inside the chosen folder) that holds the older copies. */
export const HISTORY_FOLDER = '_history'

/** How many older copies of each document we keep. */
export const KEEP_VERSIONS = 5

/** How often we look at the folder to see if anything changed there. */
export const SYNC_INTERVAL_MS = 10_000

/** How long we wait after the last keystroke before saving (about one second). */
export const AUTOSAVE_DELAY_MS = 900

/** A quick way to describe a column type in the column designer. */
export const COLUMN_TYPES: { value: ColumnType; label: string; hint: string }[] = [
  { value: 'text', label: 'Text', hint: 'Any words you like' },
  { value: 'date', label: 'Date', hint: 'A date, or words like "July 2026"' },
  { value: 'amount', label: 'Amount', hint: 'Money - goes into the grand total' },
  { value: 'quantity', label: 'Quantity', hint: 'A number like litres or trips - not in the grand total' },
  { value: 'pick', label: 'Pick from list', hint: 'Choose one saved word from a list' },
  { value: 'multi', label: 'Pick several from list', hint: 'One box can hold several words' },
]

/** The default settings of a brand new document. */
export const DEFAULT_SETTINGS: SheetSettings = {
  groupRows: false,
  keepDate: true,
  repeatLast: true,
  showRowCount: false,
  sortMode: 'none',
  exportByDate: false,
}

/**
 * A "Quick start" example. Each one is only a starting point - every column can
 * be renamed, moved or removed afterwards.
 */
export interface Template {
  key: string
  label: string
  description: string
  columns: { name: string; type: ColumnType; listName?: string; countRows?: boolean }[]
  settings?: Partial<SheetSettings>
}

export const TEMPLATES: Template[] = [
  {
    key: 'expenses',
    label: 'Total expenses',
    description: 'Truck costs for a month, including fuel litres and spare parts.',
    columns: [
      { name: 'Date / Month', type: 'date' },
      { name: 'Description', type: 'text' },
      { name: 'Truck Number', type: 'pick', listName: 'Trucks' },
      { name: 'Mileage', type: 'amount' },
      { name: 'Salary', type: 'amount' },
      { name: 'Maintainance', type: 'amount' },
      { name: 'Road Offence', type: 'amount' },
      { name: 'Fine / Parking', type: 'amount' },
      { name: 'Other Expenses', type: 'amount' },
      { name: 'Quantity (Litres)', type: 'quantity' },
      { name: 'Fuel', type: 'amount' },
      { name: 'Spare Parts', type: 'amount' },
    ],
  },
  {
    key: 'transport',
    label: 'Transport report',
    description: 'Trips made in a month, with the driver and truck for each trip.',
    columns: [
      { name: 'SN', type: 'text' },
      { name: 'Driver Name', type: 'pick', listName: 'Drivers' },
      { name: 'Truck Number', type: 'pick', listName: 'Trucks' },
      { name: 'Description', type: 'text' },
      { name: 'Number of Trips', type: 'quantity' },
    ],
    settings: { groupRows: true, grandTotalLabel: 'TOTAL TRIPS' },
  },
  {
    key: 'drivers',
    label: 'Drivers list',
    description: 'Which driver is on which truck, with a phone number.',
    columns: [
      { name: 'Truck Number', type: 'pick', listName: 'Trucks' },
      { name: 'Driver Name', type: 'text' },
      { name: 'Phone Number', type: 'text' },
    ],
  },
  { key: 'blank', label: 'Blank', description: 'Start empty and add my own columns.', columns: [] },
]

/**
 * The lists that exist on a new installation, so the drop-downs are never empty
 * and the app can show a sensible first screen. All of these can be changed or
 * emptied on the "Manage lists" screen.
 */
export const STARTER_LISTS: SavedList[] = [
  {
    name: 'Trucks',
    items: [
      { value: 'T537 EBR', linked: {} },
      { value: 'T715 EQQ', linked: {} },
      { value: 'T123 ABC', linked: {} },
    ],
  },
  {
    name: 'Drivers',
    items: [
      { value: 'RAMADHAN HASSAN MJATA', linked: {} },
      { value: 'JOSEPH MBALAME', linked: {} },
      { value: 'SAID MWINJUMAE', linked: {} },
    ],
  },
  {
    name: 'Descriptions',
    items: [
      { value: 'Police Offence', linked: {} },
      { value: 'Labour Charge', linked: {} },
      { value: 'Transport and Accommodation', linked: {} },
    ],
  },
]

/** The default names offered when the user creates a new list. */
export const SUGGESTED_LIST_NAMES = ['Trucks', 'Drivers', 'Descriptions', 'Places', 'Phone Numbers']

/**
 * Makes the title for the next month from a finished monthly document. The
 * month in the title moves forward one month; a year after December moves too.
 * Titles without a month are left for the person to edit in the dialog.
 */
export function nextMonthTitle(title: string): string {
  const months = [
    'JANUARY', 'FEBRUARY', 'MARCH', 'APRIL', 'MAY', 'JUNE',
    'JULY', 'AUGUST', 'SEPTEMBER', 'OCTOBER', 'NOVEMBER', 'DECEMBER',
  ]
  const pattern = new RegExp(`\\b(${months.join('|')})\\b`, 'gi')
  const found = [...title.matchAll(pattern)]
  if (found.length === 0) return title

  const last = found[found.length - 1]
  const lastMonth = last[1].toUpperCase()
  const lastNext = months[(months.indexOf(lastMonth) + 1) % 12]
  const rollsYear = lastMonth === 'DECEMBER'
  const range = /\b(FROM|TO|–|-)\b/i.test(title) && found.length >= 2
  const previousMonth = found.length > 1 ? found[found.length - 2][1].toUpperCase() : ''
  const previousNext = months[(months.indexOf(previousMonth) + 1) % 12]

  let out = title.replace(pattern, (match: string, name: string, ...rest: unknown[]) => {
    const offset = Number(rest[rest.length - 2])
    const isLast = offset === last.index
    const replacement = isLast
      ? lastNext
      : range && offset === found[found.length - 2]?.index
        ? previousNext
        : range
          ? months[(months.indexOf(name.toUpperCase()) + 1) % 12]
          : match
    const caps = (value: string) =>
      match === match.toUpperCase()
        ? value.toUpperCase()
        : match[0] === match[0].toUpperCase()
          ? value.charAt(0) + value.slice(1).toLowerCase()
          : value.toLowerCase()
    if (isLast && rollsYear) {
      const after = title.slice(offset + match.length)
      const oldYear = /^\s*(20\d{2})\b/.exec(after)
      if (oldYear) return `${caps(replacement)} ${Number(oldYear[1]) + 1}`
    }
    return caps(replacement)
  })

  if (rollsYear) out = out.replace(/(\bJANUARY\b\s+20\d{2})\s+20\d{2}\b/i, '$1')
  return out
}
