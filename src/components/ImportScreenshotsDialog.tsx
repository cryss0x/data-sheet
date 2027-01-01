/**
 * components/ImportScreenshotsDialog.tsx
 * --------------------------------------
 * Turning screenshots of chat messages into a "Total expenses" document, or into
 * a "Drivers list" (see DriversReview.tsx). Both come from the same messages, so
 * the pictures are read once and the person picks what to make.
 *
 * The pictures are read on this computer, and every row that was found can be
 * checked and corrected here before the document is made. A row the app is not
 * sure about says why, and shows the piece of the screenshot it came from.
 */

import { useEffect, useMemo, useState } from 'react'
import { DEFAULT_SETTINGS, TEMPLATES } from '../constants'
import type { ChatMessage } from '../screenshot/chatMessages'
import { readDrivers } from '../screenshot/readDrivers'
import type { DriverEntry } from '../screenshot/readDrivers'
import { driversFromDocuments, readExpenses } from '../screenshot/readExpenses'
import type { ExpenseColumn, ExpenseEntry } from '../screenshot/readExpenses'
import { readScreenshots } from '../screenshot/readScreenshots'
import type { Column, Row, SheetDocument } from '../types'
import { cleanNumberText, dateSortNumber, formatNumber, parseNumber, plural } from '../utils/format'
import { newId } from '../utils/id'
import { DriversReview } from './DriversReview'
import { PicturePiece } from './PicturePiece'
import { Button, Modal, TextField } from './ui'

const EXPENSES = TEMPLATES.find((template) => template.key === 'expenses') ?? TEMPLATES[0]
const MONEY_COLUMNS = EXPENSES.columns.filter((column) => column.type === 'amount').map((column) => column.name)
const TRUCK = /^T\d{3}[A-Z]{3}$/

/** A row in the window: what was read, with the corrections of the person. */
interface ReviewRow extends ExpenseEntry {
  id: string
}

/** "TOTAL EXPENSES OF KBL TRUCKS DECEMBER 2026", in the words used before. */
function titleFor(month: string, documents: SheetDocument[]): string {
  const start = [...documents]
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
    .map((document) => /^total expenses\b.*?\btrucks\b/i.exec(document.title)?.[0])
    .find(Boolean)
  const [year, number] = month.split('-').map(Number)
  const name = new Date(Date.UTC(year, number - 1, 1)).toLocaleString('en-US', { month: 'long', timeZone: 'UTC' })
  return `${(start ?? 'Total expenses of trucks').toUpperCase()} ${name.toUpperCase()} ${year}`
}

export function ImportScreenshotsDialog({
  files: firstFiles,
  documents,
  knownTrucks,
  onChooseMore,
  onCreate,
  onClose,
}: {
  files: File[]
  /** The documents that are already here, to learn who drives which truck. */
  documents: SheetDocument[]
  knownTrucks: string[]
  onChooseMore: () => Promise<File[]>
  /** Makes the document. The second value is the trucks that are in it. */
  onCreate: (document: SheetDocument, trucks: string[]) => Promise<SheetDocument>
  onClose: () => void
}) {
  const [chosen, setChosen] = useState(firstFiles)
  const [done, setDone] = useState(0)
  const [problem, setProblem] = useState('')
  const [rows, setRows] = useState<ReviewRow[] | null>(null)
  const [drivers, setDrivers] = useState<DriverEntry[]>([])
  const [making, setMaking] = useState<'expenses' | 'drivers'>('expenses')
  const [hasExpenses, setHasExpenses] = useState(false)
  const [unused, setUnused] = useState<ChatMessage[]>([])
  const [month, setMonth] = useState('')
  const [title, setTitle] = useState('')
  const [shownId, setShownId] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)

  // Screenshots have the time in their name, so by name is the order of the chat.
  const files = useMemo(
    () => [...chosen].sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true })),
    [chosen],
  )

  const [urls, setUrls] = useState<string[]>([])
  useEffect(() => {
    const made = files.map((file) => URL.createObjectURL(file))
    setUrls(made)
    return () => made.forEach((url) => URL.revokeObjectURL(url))
  }, [files])

  useEffect(() => {
    let cancelled = false
    setRows(null)
    setDone(0)
    setProblem('')
    void (async () => {
      try {
        const messages = await readScreenshots(
          files,
          (count) => {
            if (!cancelled) setDone(count)
          },
          () => cancelled,
        )
        if (cancelled) return
        const found = readExpenses(messages, {
          takenAt: new Date(Math.max(...files.map((file) => file.lastModified))),
          knownTrucks,
          knownDrivers: driversFromDocuments(documents),
        })
        const people = readDrivers(messages, { knownTrucks, knownDrivers: driversFromDocuments(documents) })
        if (found.entries.length === 0 && people.length === 0) {
          setProblem(
            'No expenses and no drivers were found on these pictures. This works with screenshots of chat messages that name a truck with an amount and what it is for, or a truck with its driver.',
          )
          return
        }
        setDrivers(people)
        setHasExpenses(found.entries.length > 0)
        if (found.entries.length === 0) setMaking('drivers')
        setRows(found.entries.map((entry) => ({ ...entry, id: newId('row') })))
        setUnused(found.unused)
        setMonth(found.month)
        setTitle(titleFor(found.month, documents))
      } catch (error) {
        console.error(error)
        if (!cancelled) {
          setProblem(
            'These pictures could not be read, and nothing was changed. The first time, the app needs the internet to fetch the part that reads pictures. Check the connection, make sure they are PNG or JPG pictures, and try again.',
          )
        }
      }
    })()
    return () => {
      cancelled = true
    }
    // The documents and trucks are only looked at once, together with the pictures.
  }, [files])

  const change = (id: string, values: Partial<ReviewRow>) =>
    setRows((current) => (current ?? []).map((row) => (row.id === id ? { ...row, ...values } : row)))

  /** Another month moves every day to that month, and changes the title with it. */
  const changeMonth = (next: string) => {
    if (!/^\d{4}-\d{2}$/.test(next)) return
    setRows((current) =>
      (current ?? []).map((row) => (row.date.startsWith(month) ? { ...row, date: next + row.date.slice(7) } : row)),
    )
    if (title === titleFor(month, documents)) setTitle(titleFor(next, documents))
    setMonth(next)
  }

  const addPictures = async () => {
    const more = await onChooseMore()
    if (more.length > 0) setChosen((current) => [...current, ...more])
  }

  const total = (rows ?? []).reduce((sum, row) => sum + parseNumber(row.amount), 0)
  const toCheck = (rows ?? []).filter((row) => row.checks.length > 0).length
  const trimmed = title.trim()

  const create = async () => {
    if (!rows || rows.length === 0 || trimmed === '') return
    setSaving(true)
    try {
      const now = new Date().toISOString()
      const columns: Column[] = EXPENSES.columns.map((column) => ({ ...column, id: newId('col') }))
      const idOf = (name: string) => columns.find((column) => column.name === name)?.id ?? ''
      const made: Row[] = rows.map((row) => ({
        id: newId('row'),
        values: {
          ...Object.fromEntries(columns.map((column) => [column.id, ''])),
          [idOf('Date / Month')]: row.date,
          [idOf('Description')]: row.description,
          [idOf('Truck Number')]: row.truck,
          [idOf('Quantity (Litres)')]: row.litres,
          [idOf(row.column)]: row.amount,
        },
      }))
      await onCreate(
        {
          id: newId('doc'),
          title: trimmed,
          subtitle: '',
          createdAt: now,
          updatedAt: now,
          columns,
          rows: made,
          settings: { ...DEFAULT_SETTINGS, ...EXPENSES.settings },
        },
        [...new Set(rows.map((row) => row.truck.trim()))].filter((truck) => TRUCK.test(truck)),
      )
    } finally {
      setSaving(false)
    }
  }

  const box = 'w-full rounded-lg border bg-white px-2 py-1.5 text-sm text-ink-900 outline-none focus:border-brand-600'
  const edge = (missing: boolean) => (missing ? 'border-red-400 bg-red-50' : 'border-slate-300')

  if (problem !== '') {
    return (
      <Modal title="Read screenshots" onClose={onClose} wide>
        <p className="rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-900">{problem}</p>
        <div className="mt-6 flex justify-end">
          <Button kind="primary" onClick={onClose}>
            Close
          </Button>
        </div>
      </Modal>
    )
  }

  if (!rows) {
    return (
      <Modal title="Read screenshots" onClose={onClose} wide>
        <div className="py-6 text-center">
          <p className="text-lg font-bold text-ink-900">
            Reading {plural(files.length, 'picture')}… {done} done
          </p>
          <div className="mx-auto mt-4 h-2 max-w-sm overflow-hidden rounded-full bg-slate-200">
            <div className="h-full bg-brand-600" style={{ width: `${(done / files.length) * 100}%` }} />
          </div>
          <p className="mt-3 text-sm text-ink-500">
            This happens on your own computer. The pictures are not sent anywhere.
          </p>
          <div className="mt-6 flex justify-end">
            <Button onClick={onClose}>Cancel</Button>
          </div>
        </div>
      </Modal>
    )
  }

  const choices = [
    { value: 'expenses' as const, label: 'Expenses sheet', help: plural(rows.length, 'row') },
    { value: 'drivers' as const, label: 'Drivers list', help: plural(drivers.length, 'driver') },
  ]
  const choice =
    hasExpenses && drivers.length > 0 ? (
      <div className="mb-4">
        <p className="mb-2 text-sm font-bold">What do you want to make?</p>
        <div className="grid grid-cols-2 gap-2">
          {choices.map((item) => (
            <button
              key={item.value}
              type="button"
              aria-pressed={making === item.value}
              onClick={() => setMaking(item.value)}
              className={`rounded-xl border-2 p-3 text-left ${
                making === item.value ? 'border-brand-600 bg-brand-50' : 'border-slate-200 bg-white hover:border-slate-300'
              }`}
            >
              <span className="block font-bold text-ink-900">{item.label}</span>
              <span className="block text-sm text-ink-500">{item.help} found</span>
            </button>
          ))}
        </div>
      </div>
    ) : null

  return (
    <Modal title="Read screenshots" onClose={onClose} wide>
      {choice}
      {/* Both stay on the page, so corrections are kept when switching. */}
      <div hidden={making !== 'expenses'}>
      <p className="mb-1 text-sm font-bold">What is this document called?</p>
      <TextField value={title} onChange={setTitle} ariaLabel="Document title" />

      <div className="mt-3 flex flex-wrap items-center gap-x-5 gap-y-3">
        <label className="flex items-center gap-2 text-sm font-semibold text-ink-700">
          Month:
          <input
            type="month"
            value={month}
            onChange={(event) => changeMonth(event.target.value)}
            className="rounded-lg border border-slate-300 bg-white px-2 py-1.5 text-sm"
          />
        </label>
        <Button onClick={() => void addPictures()}>+ Add more pictures</Button>
      </div>

      <p className="mt-3 text-sm text-ink-700">
        <b>{plural(rows.length, 'row')}</b> found in {plural(files.length, 'picture')}, together{' '}
        <b>{formatNumber(total)}</b>. Compare them with your messages before you make the document.
      </p>
      {toCheck > 0 ? (
        <p className="mt-2 rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm font-bold text-amber-900">
          {plural(toCheck, 'row')} {toCheck === 1 ? 'needs' : 'need'} a closer look. They are marked in yellow, with
          the reason.
        </p>
      ) : null}

      <ul className="mt-4 space-y-2">
        {rows.map((row, index) => {
          const flagged = row.checks.length > 0
          const label = (name: string) => `${name}, row ${index + 1}`
          return (
            <li
              key={row.id}
              className={`rounded-xl border p-2 ${flagged ? 'border-amber-300 bg-amber-50' : 'border-slate-200 bg-white'}`}
            >
              <div className="grid grid-cols-2 items-center gap-2 sm:grid-cols-[7rem_1fr_6.5rem_9rem_6.5rem_4rem_auto]">
                <input
                  aria-label={label('Date')}
                  value={row.date}
                  placeholder={`${month}-__`}
                  onChange={(event) => change(row.id, { date: event.target.value })}
                  className={`${box} ${edge(dateSortNumber(row.date) === null)}`}
                />
                <input
                  aria-label={label('Description')}
                  value={row.description}
                  onChange={(event) => change(row.id, { description: event.target.value })}
                  className={`${box} ${edge(false)}`}
                />
                <input
                  aria-label={label('Truck')}
                  value={row.truck}
                  placeholder="Truck"
                  onChange={(event) => change(row.id, { truck: event.target.value })}
                  className={`${box} ${edge(row.truck.trim() === '')}`}
                />
                <select
                  aria-label={label('Column')}
                  value={row.column}
                  onChange={(event) => change(row.id, { column: event.target.value as ExpenseColumn })}
                  className={`${box} ${edge(false)}`}
                >
                  {MONEY_COLUMNS.map((name) => (
                    <option key={name} value={name}>
                      {name}
                    </option>
                  ))}
                </select>
                <input
                  aria-label={label('Amount')}
                  inputMode="decimal"
                  value={row.amount === '' ? '' : formatNumber(parseNumber(row.amount))}
                  placeholder="Amount"
                  onChange={(event) => change(row.id, { amount: cleanNumberText(event.target.value) })}
                  className={`${box} text-right font-bold ${edge(row.amount === '')}`}
                />
                <input
                  aria-label={label('Litres')}
                  inputMode="decimal"
                  value={row.litres}
                  placeholder={row.column === 'Fuel' ? 'Litres' : ''}
                  onChange={(event) => change(row.id, { litres: cleanNumberText(event.target.value) })}
                  className={`${box} text-right ${edge(row.column === 'Fuel' && row.litres === '')}`}
                />
                <div className="flex justify-end gap-1">
                  <button
                    type="button"
                    onClick={() => setShownId((current) => (current === row.id ? null : row.id))}
                    className="rounded border border-slate-300 bg-white px-2 py-1 text-xs font-semibold text-ink-700 hover:bg-slate-100"
                  >
                    {shownId === row.id ? 'Hide' : 'See'}
                  </button>
                  <button
                    type="button"
                    aria-label={`Leave out row ${index + 1}`}
                    title="Leave this row out"
                    onClick={() => setRows((current) => (current ?? []).filter((item) => item.id !== row.id))}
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
              {(flagged || shownId === row.id) && urls[row.message.picture] ? (
                <div className="mt-2">
                  <PicturePiece url={urls[row.message.picture]} message={row.message} />
                </div>
              ) : null}
            </li>
          )
        })}
      </ul>

      {unused.length > 0 ? (
        <div className="mt-4 rounded-xl border border-slate-200 bg-slate-50 p-4 text-sm text-ink-700">
          <p className="font-bold">Not used ({unused.length}). Is there an expense in one of these?</p>
          <ul className="mt-2 list-disc space-y-1 pl-5">
            {unused.map((message, index) => (
              <li key={index}>{message.lines.join(' ')}</li>
            ))}
          </ul>
        </div>
      ) : null}

      <div className="mt-6 flex flex-col gap-3 sm:flex-row sm:justify-end">
        <Button onClick={onClose}>Cancel</Button>
        <Button kind="primary" big disabled={trimmed === '' || rows.length === 0 || saving} onClick={() => void create()}>
          {saving ? 'Making…' : 'Make the document'}
        </Button>
      </div>
      </div>
      {drivers.length > 0 ? (
        <div hidden={making !== 'drivers'}>
          <DriversReview
            entries={drivers}
            urls={urls}
            documents={documents}
            onAddPictures={() => void addPictures()}
            onCreate={onCreate}
            onClose={onClose}
          />
        </div>
      ) : null}
    </Modal>
  )
}
