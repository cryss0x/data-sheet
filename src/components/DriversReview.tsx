/**
 * components/DriversReview.tsx
 * ----------------------------
 * The drivers that were found on screenshots, to check and correct before they
 * become a "Drivers list" document. Part of the "Read screenshots" window.
 */

import { useState } from 'react'
import { DEFAULT_SETTINGS, TEMPLATES } from '../constants'
import { findPhone } from '../screenshot/readDrivers'
import type { DriverEntry } from '../screenshot/readDrivers'
import type { Column, SheetDocument } from '../types'
import { plural } from '../utils/format'
import { newId } from '../utils/id'
import { PicturePiece } from './PicturePiece'
import { Button, TextField } from './ui'

const DRIVERS = TEMPLATES.find((template) => template.key === 'drivers') ?? TEMPLATES[0]

interface ReviewDriver extends Omit<DriverEntry, 'message'> {
  id: string
  message: DriverEntry['message'] | null
}

/** "DRIVERS LIST OF KBL TRUCKS", in the words used for the expenses. */
function titleFor(documents: SheetDocument[]): string {
  const whose = [...documents]
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
    .map((document) => /^total expenses\s+(of\b.*?\btrucks)\b/i.exec(document.title)?.[1])
    .find(Boolean)
  return `DRIVERS LIST${whose ? ` ${whose.toUpperCase().replace(/\s+/g, ' ')}` : ''}`
}

export function DriversReview({
  entries,
  urls,
  documents,
  onAddPictures,
  onCreate,
  onClose,
}: {
  entries: DriverEntry[]
  /** The address of every picture, to show the piece a row came from. */
  urls: string[]
  documents: SheetDocument[]
  onAddPictures: () => void
  onCreate: (document: SheetDocument, trucks: string[]) => Promise<SheetDocument>
  onClose: () => void
}) {
  const [rows, setRows] = useState<ReviewDriver[]>(() => entries.map((entry) => ({ ...entry, id: newId('row') })))
  const [title, setTitle] = useState(() => titleFor(documents))
  const [shownId, setShownId] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)

  const change = (id: string, values: Partial<ReviewDriver>) =>
    setRows((current) => current.map((row) => (row.id === id ? { ...row, ...values } : row)))
  const filled = rows.filter((row) => row.driver.trim() !== '' || row.truck.trim() !== '')
  const toCheck = rows.filter((row) => row.checks.length > 0).length

  const create = async () => {
    setSaving(true)
    try {
      const now = new Date().toISOString()
      const columns: Column[] = DRIVERS.columns.map((column) => ({ ...column, id: newId('col') }))
      await onCreate(
        {
          id: newId('doc'),
          title: title.trim(),
          subtitle: '',
          createdAt: now,
          updatedAt: now,
          columns,
          rows: filled.map((row) => {
            // In the order of the template: truck, driver, phone.
            const cells = [row.truck.trim(), row.driver.trim(), row.phone.trim()]
            return { id: newId('row'), values: Object.fromEntries(columns.map((column, index) => [column.id, cells[index] ?? ''])) }
          }),
          settings: { ...DEFAULT_SETTINGS, ...DRIVERS.settings },
        },
        [...new Set(filled.map((row) => row.truck.trim()))].filter((truck) => /^T\s?\d{3}\s?[A-Z]{3}$/.test(truck)),
      )
    } finally {
      setSaving(false)
    }
  }

  const box = 'w-full rounded-lg border bg-white px-2 py-1.5 text-sm text-ink-900 outline-none focus:border-brand-600'
  const edge = (missing: boolean) => (missing ? 'border-red-400 bg-red-50' : 'border-slate-300')

  return (
    <>
      <p className="mb-1 text-sm font-bold">What is this document called?</p>
      <TextField value={title} onChange={setTitle} ariaLabel="Document title" />
      <div className="mt-3">
        <Button onClick={onAddPictures}>+ Add more pictures</Button>
      </div>
      <p className="mt-3 text-sm text-ink-700">
        <b>{plural(rows.length, 'driver')}</b> found. Compare the phone numbers with your messages before you make the
        document.
      </p>
      {toCheck > 0 ? (
        <p className="mt-2 rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm font-bold text-amber-900">
          {plural(toCheck, 'row')} {toCheck === 1 ? 'needs' : 'need'} a closer look. They are marked in yellow, with the
          reason.
        </p>
      ) : null}

      <ul className="mt-4 space-y-2">
        {rows.map((row, index) => {
          const label = (name: string) => `${name}, row ${index + 1}`
          const flagged = row.checks.length > 0
          return (
            <li key={row.id} className={`rounded-xl border p-2 ${flagged ? 'border-amber-300 bg-amber-50' : 'border-slate-200 bg-white'}`}>
              <div className="grid grid-cols-2 items-center gap-2 sm:grid-cols-[7rem_1fr_10rem_auto]">
                <input
                  aria-label={label('Truck')}
                  value={row.truck}
                  placeholder="Truck"
                  onChange={(event) => change(row.id, { truck: event.target.value })}
                  className={`${box} ${edge(row.truck.trim() === '')}`}
                />
                <input
                  aria-label={label('Driver')}
                  value={row.driver}
                  placeholder="Driver"
                  onChange={(event) => change(row.id, { driver: event.target.value })}
                  className={`${box} ${edge(row.driver.trim() === '')}`}
                />
                <input
                  aria-label={label('Phone')}
                  inputMode="tel"
                  value={row.phone}
                  placeholder="Phone number"
                  onChange={(event) => change(row.id, { phone: event.target.value })}
                  className={`${box} ${edge(findPhone(row.phone) === '')}`}
                />
                <div className="flex justify-end gap-1">
                  {row.message ? (
                    <button
                      type="button"
                      onClick={() => setShownId((current) => (current === row.id ? null : row.id))}
                      className="rounded border border-slate-300 bg-white px-2 py-1 text-xs font-semibold text-ink-700 hover:bg-slate-100"
                    >
                      {shownId === row.id ? 'Hide' : 'See'}
                    </button>
                  ) : null}
                  <button
                    type="button"
                    aria-label={`Leave out row ${index + 1}`}
                    title="Leave this row out"
                    onClick={() => setRows((current) => current.filter((item) => item.id !== row.id))}
                    className="rounded border border-red-300 bg-white px-2 py-1 text-xs font-semibold text-red-700 hover:bg-red-50"
                  >
                    ✕
                  </button>
                </div>
              </div>
              {flagged ? (
                <ul className="mt-2 list-disc pl-6 text-sm text-amber-900">
                  {row.checks.map((check) => (
                    <li key={check}>{check}</li>
                  ))}
                </ul>
              ) : null}
              {row.message && shownId === row.id && urls[row.message.picture] ? (
                <div className="mt-2">
                  <PicturePiece url={urls[row.message.picture]} message={row.message} />
                </div>
              ) : null}
            </li>
          )
        })}
      </ul>
      <div className="mt-2">
        <Button
          onClick={() =>
            setRows((current) => [...current, { id: newId('row'), truck: '', driver: '', phone: '', checks: [], message: null }])
          }
        >
          + Add a driver
        </Button>
      </div>

      <div className="mt-6 flex flex-col gap-3 sm:flex-row sm:justify-end">
        <Button onClick={onClose}>Cancel</Button>
        <Button kind="primary" big disabled={title.trim() === '' || filled.length === 0 || saving} onClick={() => void create()}>
          {saving ? 'Making…' : 'Make the drivers list'}
        </Button>
      </div>
    </>
  )
}
