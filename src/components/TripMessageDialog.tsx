/**
 * components/TripMessageDialog.tsx
 * --------------------------------
 * Making the transport report of a month from the message with the number of
 * trips. See utils/tripMessages.ts for how the message is read.
 *
 * The point of this window is that the numbers are right: the totals in the
 * message are compared with the trips, and a difference has to be looked at
 * before the report can be made.
 */

import { useMemo, useState } from 'react'
import type { SheetDocument } from '../types'
import { cleanNumberText, plural, titleFromFileName } from '../utils/format'
import { newId } from '../utils/id'
import { isSameWord, matchKey } from '../utils/normalize'
import { tryReadFile } from '../utils/readFile'
import {
  compareTotals,
  isSameFleet,
  learnFleet,
  makeTransportReport,
  missingTrucks,
  readTripMessages,
  repeatedTrucks,
  reportTitle,
  withCargo,
} from '../utils/tripMessages'
import type { TripReading, TripRow } from '../utils/tripMessages'
import { cargoOf, differences, monthName, monthOfTitle, readTrips, tableOfDocument } from '../utils/tripReports'
import type { MonthOfTrips, ReportTable, Trip } from '../utils/tripReports'
import { Button, Checkbox, Modal, TextArea, TextField } from './ui'

const CARGO = ['Maize', 'Molasses', 'Spirit']

/** A row in the window, with the corrections of the person. */
interface ReviewRow extends TripRow {
  id: string
}

/** One earlier report, or null when it cannot be used. */
function asMonth(table: ReportTable, savedAt: Date): MonthOfTrips | null {
  const reading = readTrips(table)
  const month = monthOfTitle(table.title, savedAt)
  return 'trips' in reading && month !== '' ? { month, title: table.title, trips: reading.trips } : null
}

export function TripMessageDialog({
  documents,
  onChoosePictures,
  onChooseReports,
  onCreate,
  onClose,
}: {
  documents: SheetDocument[]
  onChoosePictures: () => Promise<File[]>
  onChooseReports: () => Promise<File[]>
  onCreate: (document: SheetDocument, trucks: string[], drivers: string[]) => Promise<void>
  onClose: () => void
}) {
  const [text, setText] = useState('')
  const [busy, setBusy] = useState('')
  const [problem, setProblem] = useState('')
  /** Reports that were only opened to learn the drivers. */
  const [added, setAdded] = useState<MonthOfTrips[]>([])
  const [messages, setMessages] = useState<string[][]>([])
  const [reading, setReading] = useState<TripReading | null>(null)
  const [rows, setRows] = useState<ReviewRow[]>([])
  const [month, setMonth] = useState('')
  const [usual, setUsual] = useState('')
  const [typedTitle, setTypedTitle] = useState<string | null>(null)
  /** The problems the person has looked at. A new problem has to be looked at again. */
  const [accepted, setAccepted] = useState('')
  const [saving, setSaving] = useState(false)

  const saved = useMemo(
    () =>
      documents.flatMap((document) => asMonth(tableOfDocument(document), new Date(document.createdAt)) ?? []),
    [documents],
  )
  const earlier = [...saved, ...added]

  const read = (found: string[][], reports: MonthOfTrips[]) => {
    // The report of the same month must not teach itself, so the month is read first.
    const first = readTripMessages(found, { writtenAt: new Date(), fleet: learnFleet([]) })
    const fleet = learnFleet(reports.filter((item) => first.month === '' || item.month < first.month))
    const next = readTripMessages(found, { writtenAt: new Date(), fleet })
    if (next.rows.length === 0) {
      setProblem('No trips were found. The message needs the number of each truck, and under it how many trips it made.')
      return
    }
    setProblem('')
    setMessages(found)
    setReading(next)
    setRows(next.rows.map((row) => ({ ...row, id: newId('row') })))
    setMonth(next.month)
    setUsual(next.from === 'list' && isSameFleet(next.rows, fleet) ? fleet.usual : '')
    setTypedTitle(null)
    setAccepted('')
  }

  const choosePictures = async () => {
    const files = await onChoosePictures()
    if (files.length === 0) return
    setBusy(`Reading ${plural(files.length, 'picture')}…`)
    try {
      const { readScreenshots } = await import('../screenshot/readScreenshots')
      const inOrder = [...files].sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }))
      const found = await readScreenshots(inOrder, () => undefined, () => false)
      read(found.map((message) => message.lines), earlier)
    } catch (error) {
      console.error(error)
      setProblem('These pictures could not be read. Copy the message and paste it here instead.')
    } finally {
      setBusy('')
    }
  }

  /** Opens a report of an earlier month, only to learn who drives which truck. */
  const learnFrom = async () => {
    const files = await onChooseReports()
    if (files.length === 0) return
    setBusy(`Reading ${plural(files.length, 'file')}…`)
    try {
      const found: MonthOfTrips[] = []
      const unusable: string[] = []
      for (const file of files) {
        const outcome = await tryReadFile(file, [])
        const table = 'result' in outcome ? outcome.result : null
        const one = table
          ? asMonth(
              {
                title: table.title !== '' ? table.title : titleFromFileName(file.name),
                columns: table.table.columns.map((column) => column.name),
                rows: table.table.rows,
              },
              new Date(file.lastModified),
            )
          : null
        if (one) found.push(one)
        else unusable.push(file.name)
      }
      const next = [...added, ...found]
      setAdded(next)
      if (found.length > 0 && messages.length > 0) read(messages, [...saved, ...next])
      if (unusable.length > 0) setProblem(`Not a transport report with a month in its title: ${unusable.join(', ')}.`)
    } finally {
      setBusy('')
    }
  }

  const change = (id: string, values: Partial<ReviewRow>) =>
    setRows((current) => current.map((row) => (row.id === id ? { ...row, ...values } : row)))

  /** The driver is the same on every line of a truck. */
  const changeDriver = (truck: string, driver: string) =>
    setRows((current) => current.map((row) => (isSameWord(row.truck, truck) ? { ...row, driver } : row)))

  const fleet = learnFleet(earlier.filter((item) => month === '' || item.month < month))
  const filled = rows.map((row) => ({ ...row, description: row.description.trim() === '' ? usual.trim() : row.description }))
  const total = filled.reduce((sum, row) => sum + (Number(row.trips) || 0), 0)
  const title = typedTitle ?? reportTitle(month, isSameFleet(rows, fleet) ? fleet.company : '')

  const problems = reading ? [...reading.problems, ...compareTotals(filled, reading.written), ...repeatedTrucks(filled)] : []
  const missing = missingTrucks(filled, fleet)
  if (missing.length > 0) {
    problems.push(
      `${missing.join(', ')} ${missing.length === 1 ? 'was' : 'were'} in the report of ${monthName(fleet.latestMonth)}, but ${missing.length === 1 ? 'is' : 'are'} not in this message.`,
    )
  }
  const problemKey = problems.join('|')
  const unread = filled.filter((row) => row.trips === '' || row.truck.trim() === '').length
  const noDriver = filled.filter((row) => row.driver.trim() === '').length
  const noPlace = filled.filter((row) => row.description === '').length

  // The same month that is already in the app is a second count to compare with.
  const same = saved.find((item) => item.month === month)
  const asTrips: Trip[] = filled.map((row) => ({
    driver: row.driver,
    truck: row.truck,
    description: row.description,
    cargo: cargoOf(row.description),
    trips: Number(row.trips) || 0,
  }))
  const byTruck = (trips: Trip[]) => trips.map((trip) => ({ ...trip, driver: trip.truck, description: 'trips' }))
  const different = same ? differences(byTruck(asTrips), byTruck(same.trips)) : []

  const ready =
    rows.length > 0 && month !== '' && unread === 0 && noPlace === 0 && title.trim() !== '' && (problems.length === 0 || accepted === problemKey)

  const create = async () => {
    setSaving(true)
    try {
      const unique = (words: string[]) => words.filter((word, at) => word !== '' && words.findIndex((other) => matchKey(other) === matchKey(word)) === at)
      await onCreate(
        makeTransportReport(title.trim(), filled),
        unique(filled.map((row) => row.truck.trim())),
        unique(filled.map((row) => row.driver.trim())),
      )
    } finally {
      setSaving(false)
    }
  }

  const box = 'w-full rounded-lg border bg-white px-2 py-1.5 text-sm text-ink-900 outline-none focus:border-brand-600'
  const edge = (wrong: boolean) => (wrong ? 'border-red-400 bg-red-50' : 'border-slate-300')

  return (
    <Modal title="Transport report from a message" onClose={onClose} wide>
      <p className="mb-1 text-sm font-bold">1. Paste the message with the number of trips</p>
      <TextArea
        value={text}
        onChange={setText}
        rows={reading ? 4 : 10}
        placeholder={'Number of trips for December\n1. Truck no T 111 AAA\nthree trips\n2. Truck no T 222 BBB\na) One trip to Dodoma\nb) Six trips to Dar es Salaam\nTotal 7 trips\nTotal trips 10'}
      />
      <div className="mt-2 flex flex-wrap items-center gap-2">
        <Button kind="primary" disabled={text.trim() === '' || busy !== ''} onClick={() => read([text.split('\n')], earlier)}>
          Read the message
        </Button>
        <Button disabled={busy !== ''} onClick={() => void choosePictures()}>
          Use screenshots instead
        </Button>
        {busy !== '' ? <span className="text-sm text-ink-500">{busy}</span> : null}
      </div>
      {problem !== '' ? (
        <p className="mt-3 rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-900">{problem}</p>
      ) : null}

      {reading ? (
        <>
          <div className="mt-5 flex flex-wrap items-center gap-x-5 gap-y-2">
            <label className="flex items-center gap-2 text-sm font-bold">
              2. Month:
              <input
                type="month"
                aria-label="Month of the report"
                value={month}
                onChange={(event) => setMonth(event.target.value)}
                className={`rounded-lg border px-2 py-1.5 text-sm font-normal ${edge(month === '')}`}
              />
            </label>
            <span className="text-sm text-ink-500">
              {fleet.latestMonth !== ''
                ? `The drivers come from your report of ${monthName(fleet.latestMonth)}.`
                : 'There is no earlier report to take the drivers from.'}
            </span>
            <Button disabled={busy !== ''} onClick={() => void learnFrom()}>
              Take drivers from a report file
            </Button>
          </div>

          {rows.some((row) => row.description.trim() === '') ? (
            <div className="mt-4 rounded-xl border border-amber-200 bg-amber-50 p-4">
              <p className="text-sm font-bold text-amber-900">
                {plural(rows.filter((row) => row.description.trim() === '').length, 'truck')} without a place in the
                message. What were those trips?
              </p>
              <div className="mt-2">
                <TextField value={usual} onChange={setUsual} ariaLabel="Trips without a place" placeholder="Transport of Maize From Njombe" />
              </div>
              {usual !== '' && usual === fleet.usual ? (
                <p className="mt-1 text-xs text-amber-900">
                  This is what most trips of {monthName(fleet.latestMonth)} were. Change it if it was different this month.
                </p>
              ) : null}
            </div>
          ) : null}

          <p className="mt-5 mb-2 text-sm font-bold">3. Check the trips: {total} in total</p>
          <ul className="space-y-2">
            {rows.map((row, index) => {
              const label = (name: string) => `${name}, row ${index + 1}`
              const description = filled[index].description
              return (
                <li
                  key={row.id}
                  className={`rounded-xl border p-2 ${row.checks.length > 0 ? 'border-amber-300 bg-amber-50' : 'border-slate-200 bg-white'}`}
                >
                  <div className="grid grid-cols-2 items-center gap-2 sm:grid-cols-[6.5rem_1fr_1.3fr_7rem_4rem_auto]">
                    <input
                      aria-label={label('Truck')}
                      value={row.truck}
                      onChange={(event) => change(row.id, { truck: event.target.value })}
                      className={`${box} ${edge(row.truck.trim() === '')}`}
                    />
                    <input
                      aria-label={label('Driver')}
                      value={row.driver}
                      placeholder="Driver"
                      onChange={(event) => changeDriver(row.truck, event.target.value)}
                      className={`${box} ${edge(row.driver.trim() === '')}`}
                    />
                    <input
                      aria-label={label('Description')}
                      value={row.description}
                      placeholder={usual || 'Where to?'}
                      onChange={(event) => change(row.id, { description: event.target.value })}
                      className={`${box} ${edge(description === '')}`}
                    />
                    {cargoOf(description) === '' ? (
                      <select
                        aria-label={label('Cargo')}
                        value=""
                        onChange={(event) => change(row.id, { description: withCargo(description, event.target.value) })}
                        className={`${box} ${edge(false)}`}
                      >
                        <option value="">Cargo?</option>
                        {CARGO.map((cargo) => (
                          <option key={cargo} value={cargo}>
                            {cargo}
                          </option>
                        ))}
                      </select>
                    ) : (
                      <span className="px-2 text-sm text-ink-500">{cargoOf(description)}</span>
                    )}
                    <input
                      aria-label={label('Trips')}
                      inputMode="numeric"
                      value={row.trips}
                      onChange={(event) => change(row.id, { trips: cleanNumberText(event.target.value) })}
                      className={`${box} text-right font-bold ${edge(row.trips === '')}`}
                    />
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
                  {row.checks.map((line) => (
                    <p key={line} className="mt-1 text-xs text-amber-900">
                      {line}
                    </p>
                  ))}
                </li>
              )
            })}
          </ul>
          <div className="mt-2">
            <Button
              onClick={() =>
                setRows((current) => [...current, { id: newId('row'), truck: '', driver: '', description: '', trips: '', checks: [] }])
              }
            >
              + Add a row
            </Button>
          </div>

          {problems.length > 0 ? (
            <div className="mt-4 rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-900">
              <p className="font-bold">Please check this before you make the report:</p>
              <ul className="my-2 list-disc space-y-1 pl-5">
                {problems.map((line) => (
                  <li key={line}>{line}</li>
                ))}
              </ul>
              <Checkbox
                checked={accepted === problemKey}
                onChange={(checked) => setAccepted(checked ? problemKey : '')}
                label={`I checked this. ${total} trips is right.`}
              />
            </div>
          ) : reading.written.all !== null ? (
            <p className="mt-4 text-sm font-bold text-green-800">✓ The trips add up to the {total} in the message.</p>
          ) : (
            <p className="mt-4 text-sm text-ink-500">The message has no total of all trips, so count them once yourself.</p>
          )}

          {same ? (
            <div className="mt-3 rounded-xl border border-slate-200 bg-slate-50 p-4 text-sm text-ink-700">
              <p className="font-bold">“{same.title}” is already in the app.</p>
              {different.length === 0 ? (
                <p className="mt-1">It has the same number of trips for every truck.</p>
              ) : (
                <ul className="mt-1 list-disc pl-5">
                  {different.map((line) => (
                    <li key={line}>{line.replace(', trips:', ':')} trips (here, or in that report)</li>
                  ))}
                </ul>
              )}
            </div>
          ) : null}

          <p className="mt-5 mb-1 text-sm font-bold">4. What is this document called?</p>
          <TextField value={title} onChange={setTypedTitle} ariaLabel="Document title" />
        </>
      ) : null}

      <div className="mt-6 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-end">
        {reading && !ready ? (
          <p className="text-sm text-amber-900 sm:mr-auto">
            {month === ''
              ? 'Choose the month first.'
              : unread > 0
                ? `Fill in the truck and the trips of ${plural(unread, 'row')}.`
                : noPlace > 0
                  ? 'Say what the trips without a place were.'
                  : 'Look at the red box first.'}
          </p>
        ) : reading && noDriver > 0 ? (
          <p className="text-sm text-amber-900 sm:mr-auto">{plural(noDriver, 'row')} without a driver.</p>
        ) : null}
        <Button onClick={onClose}>Cancel</Button>
        <Button kind="primary" big disabled={!ready || saving} onClick={() => void create()}>
          {saving ? 'Saving…' : 'Make the report'}
        </Button>
      </div>
    </Modal>
  )
}
