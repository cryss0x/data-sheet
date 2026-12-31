/**
 * components/OrganizeDialog.tsx
 * -----------------------------
 * "Organize documents": making a new document out of the monthly transport
 * reports, in the format the person picks. See utils/tripReports.ts for how the
 * trips are read and counted.
 *
 * Reports can be documents that are already in the app, or PDF and Excel files.
 * Nothing is guessed: when one month has two different reports, or a trip does
 * not say what was carried, the person is asked.
 */

import { useMemo, useState } from 'react'
import type { SheetDocument } from '../types'
import { formatDateTime, formatNumber, plural, titleFromFileName } from '../utils/format'
import { newId } from '../utils/id'
import { matchKey } from '../utils/normalize'
import { tryReadFile } from '../utils/readFile'
import { calculateSubtotals, calculateTotals, grandTotalLine } from '../utils/totals'
import {
  differences,
  isTransportReport,
  listCargo,
  listDrivers,
  listPlaces,
  makeCargoReport,
  makeDriverReport,
  monthName,
  monthOfTitle,
  onlyPlaces,
  OTHER_CARGO,
  readTrips,
  tableOfDocument,
  unnamedKey,
  withChosenCargo,
} from '../utils/tripReports'
import type { MonthOfTrips, ReportTable, Trip } from '../utils/tripReports'
import { Button, Checkbox, Modal, NoteBox, Select, TextField } from './ui'

export type ReportFormat = 'cargo' | 'driver'

/** The formats that can be made. A new format gets a line here. */
export const REPORT_FORMATS: { value: ReportFormat; label: string; help: string }[] = [
  {
    value: 'cargo',
    label: 'Trips by cargo',
    help: 'Maize, molasses and spirit trips of every driver, with a total for each month and for all months.',
  },
  {
    value: 'driver',
    label: 'Trips of one driver',
    help: 'Everything one driver did, month by month, with a total for each month and for all months.',
  },
]

/** The cargoes that are ticked when the window opens. */
const USUAL_CARGO = ['Maize', 'Molasses', 'Spirit']

/** One transport report that can be used. */
interface Source {
  id: string
  name: string
  title: string
  from: string
  month: string
  trips: Trip[]
  problem: string
  /** Rows without a name, counted for the driver above. Only said for saved documents. */
  unnamedRows: number
}

function makeSource(id: string, name: string, table: ReportTable, savedAt: Date, from: string, saved: boolean): Source {
  const reading = readTrips(table)
  const driverColumn = table.columns.findIndex((column) => /driver|dereva/i.test(column))
  return {
    id,
    name,
    title: table.title,
    from,
    month: monthOfTitle(table.title, savedAt) || monthOfTitle(name, savedAt),
    trips: 'trips' in reading ? reading.trips : [],
    problem: 'problem' in reading ? reading.problem : '',
    unnamedRows: saved ? table.rows.filter((row) => (row[driverColumn] ?? '').trim() === '').length : 0,
  }
}

const countTrips = (trips: Trip[]) => trips.reduce((sum, trip) => sum + trip.trips, 0)

export function OrganizeDialog({
  format: firstFormat,
  documents,
  onChooseFiles,
  onCreate,
  onOpen,
  onClose,
}: {
  format: ReportFormat
  documents: SheetDocument[]
  onChooseFiles: () => Promise<File[]>
  /** Saves the new document, without opening it. */
  onCreate: (document: SheetDocument) => Promise<SheetDocument>
  onOpen: (id: string) => void
  onClose: () => void
}) {
  const [format, setFormat] = useState(firstFormat)
  const [sources, setSources] = useState<Source[]>(() =>
    documents
      .filter((document) => isTransportReport(document.columns.map((column) => column.name)))
      .map((document) =>
        makeSource(
          document.id,
          document.title,
          tableOfDocument(document),
          new Date(document.createdAt),
          `in the app, last change ${formatDateTime(document.updatedAt)}`,
          true,
        ),
      ),
  )
  const [skipped, setSkipped] = useState<string[]>([])
  const [reading, setReading] = useState(false)
  /** For a month with two reports: which one counts. */
  const [chosenSource, setChosenSource] = useState<Record<string, string>>({})
  const [chosenCargo, setChosenCargo] = useState<Record<string, string>>({})
  const [cargoTicks, setCargoTicks] = useState<Record<string, boolean>>({})
  const [driver, setDriver] = useState('')
  /** Only the trips to these places. None means every place. */
  const [places, setPlaces] = useState<string[]>([])
  const [typedTitle, setTypedTitle] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const [made, setMade] = useState<SheetDocument[]>([])

  const addFiles = async () => {
    const files = await onChooseFiles()
    if (files.length === 0) return
    setReading(true)
    try {
      const found: Source[] = []
      for (const file of files) {
        const outcome = await tryReadFile(file, [])
        const saved = new Date(file.lastModified)
        const from = `file saved ${formatDateTime(saved.toISOString())}`
        const id = newId('file')
        if ('problem' in outcome) {
          found.push({ id, name: file.name, title: '', from, month: '', trips: [], problem: outcome.problem, unnamedRows: 0 })
          continue
        }
        const { table, title } = outcome.result
        found.push(
          makeSource(
            id,
            file.name,
            {
              title: title !== '' ? title : titleFromFileName(file.name),
              columns: table.columns.map((column) => column.name),
              rows: table.rows,
            },
            saved,
            from,
            false,
          ),
        )
      }
      setSources((current) => [...current, ...found])
    } finally {
      setReading(false)
    }
  }

  const usable = sources.filter((source) => !skipped.includes(source.id) && source.problem === '')
  const withoutMonth = usable.filter((source) => source.month === '')

  // The reports of each month. Two that say the same are no problem; two that
  // are different have to be chosen between, or trips would be counted twice.
  const byMonth = new Map<string, Source[]>()
  for (const source of usable) {
    if (source.month !== '') byMonth.set(source.month, [...(byMonth.get(source.month) ?? []), source])
  }
  const doubles = [...byMonth]
    .filter(([, list]) => list.length > 1)
    .map(([month, list]) => ({
      month,
      list,
      different: [...new Set(list.slice(1).flatMap((other) => differences(list[0].trips, other.trips)))],
    }))
  const undecided = doubles.filter(
    ({ month, list, different }) => different.length > 0 && !list.some((source) => source.id === chosenSource[month]),
  )
  const allMonths: MonthOfTrips[] = [...byMonth].map(([month, list]) => {
    const source = list.find((item) => item.id === chosenSource[month]) ?? list[0]
    return { month, title: source.title, trips: source.trips }
  })

  const months = onlyPlaces(allMonths, places)

  // Trips such as "Trip to Dar es Salaam" do not say what was carried.
  const unnamed = new Map<string, { label: string; where: string[] }>()
  for (const { month, trips } of [...months].sort((a, b) => a.month.localeCompare(b.month))) {
    for (const trip of trips) {
      if (trip.cargo !== '' || trip.trips === 0) continue
      const line = unnamed.get(unnamedKey(trip)) ?? { label: `${trip.driver}: ${trip.description}`, where: [] }
      line.where.push(`${monthName(month)}: ${trip.trips}`)
      unnamed.set(unnamedKey(trip), line)
    }
  }

  const filledIn = withChosenCargo(months, chosenCargo)
  const found = listCargo(filledIn)
  const cargoes = [...USUAL_CARGO, ...found.map((item) => item.cargo).filter((cargo) => !USUAL_CARGO.includes(cargo))]
  // Trips that do not name a cargo can have a column of their own. For chosen
  // places it is on from the start: many reports only say "Trip to Nairobi".
  const cargoChoices = unnamed.size > 0 ? [...cargoes, OTHER_CARGO] : cargoes
  const isTicked = (cargo: string) =>
    cargoTicks[cargo] ?? (cargo === OTHER_CARGO ? places.length > 0 : USUAL_CARGO.includes(cargo))
  // For chosen places, a cargo that never went there gets no empty column.
  const hasTrips = (cargo: string) =>
    cargo === OTHER_CARGO
      ? filledIn.some(({ trips }) => trips.some((trip) => trip.cargo === '' && trip.trips > 0))
      : found.some((item) => item.cargo === cargo && item.trips > 0)
  const ticked = cargoChoices.filter((cargo) => isTicked(cargo) && (places.length === 0 || hasTrips(cargo)))

  const drivers = listDrivers(allMonths)
  const pickedDriver = drivers.find((name) => matchKey(name) === matchKey(driver)) ?? ''

  // A chosen place stays in the list, also when its report is taken away again.
  const placeList = listPlaces(allMonths, format === 'driver' ? pickedDriver : '')
  for (const place of places) if (!placeList.some((item) => item.place === place)) placeList.push({ place, trips: 0 })

  const ready =
    !reading &&
    allMonths.length > 0 &&
    withoutMonth.length === 0 &&
    undecided.length === 0 &&
    (format === 'cargo' ? ticked.length > 0 : pickedDriver !== '')

  // Made again only when something that is in it changes.
  const recipe = JSON.stringify([format, ready, filledIn, ticked, pickedDriver, places])
  const report = useMemo(
    () => (!ready ? null : format === 'cargo' ? makeCargoReport(filledIn, ticked, places) : makeDriverReport(allMonths, pickedDriver, places)),
    [recipe],
  )
  const title = typedTitle ?? report?.title ?? ''

  const numbers = report?.columns.filter((column) => column.type === 'quantity') ?? []
  const totals = report ? calculateTotals(report.columns, report.rows) : null
  const lastLine = report && totals ? grandTotalLine(report.columns, report.settings, totals) : null

  const create = async () => {
    if (!report || title.trim() === '') return
    setSaving(true)
    try {
      const document = await onCreate({ ...report, id: newId('doc'), title: title.trim() })
      setMade((current) => [...current, document])
      setTypedTitle(null)
    } finally {
      setSaving(false)
    }
  }

  return (
    <Modal title="Organize documents" onClose={onClose} wide>
      {made.length > 0 ? (
        <NoteBox>
          <p className="font-bold">Made and saved:</p>
          <ul className="mt-2 space-y-2">
            {made.map((document) => (
              <li key={document.id} className="flex flex-wrap items-center justify-between gap-2">
                <span>{document.title}</span>
                <Button onClick={() => onOpen(document.id)}>Open it</Button>
              </li>
            ))}
          </ul>
          <p className="mt-2">You can make another one below, from the same reports.</p>
        </NoteBox>
      ) : null}

      <p className="mb-2 text-sm font-bold">1. What do you want to make?</p>
      <div className="grid gap-2 sm:grid-cols-2">
        {REPORT_FORMATS.map((item) => (
          <button
            key={item.value}
            type="button"
            aria-pressed={format === item.value}
            onClick={() => {
              setFormat(item.value)
              setTypedTitle(null)
            }}
            className={`block w-full rounded-xl border-2 p-3 text-left ${
              format === item.value ? 'border-brand-600 bg-brand-50' : 'border-slate-200 bg-white hover:border-slate-300'
            }`}
          >
            <span className="block font-bold text-ink-900">{item.label}</span>
            <span className="mt-0.5 block text-sm text-ink-500">{item.help}</span>
          </button>
        ))}
      </div>

      <p className="mt-5 mb-2 text-sm font-bold">2. Which transport reports?</p>
      {sources.length > 0 ? (
        <ul className="mb-3 divide-y divide-slate-100 rounded-xl border border-slate-200 text-sm">
          {sources.map((source) => (
            <li key={source.id} className="flex flex-wrap items-center gap-3 px-3 py-2">
              <div className="min-w-0 flex-1 basis-72">
                {source.problem === '' ? (
                  <Checkbox
                    checked={!skipped.includes(source.id)}
                    onChange={(checked) =>
                      setSkipped((current) =>
                        checked ? current.filter((id) => id !== source.id) : [...current, source.id],
                      )
                    }
                    label={source.name}
                  />
                ) : (
                  <p className="text-ink-900">{source.name}</p>
                )}
                {source.problem === '' ? (
                  <p className="mt-0.5 pl-7 text-xs text-ink-500">
                    {plural(countTrips(source.trips), 'trip')} · {source.from}
                    {source.unnamedRows > 0
                      ? ` · ${plural(source.unnamedRows, 'row')} without a name, counted for the driver above`
                      : ''}
                  </p>
                ) : (
                  <p className="mt-0.5 text-xs text-red-800">Not used: {source.problem}</p>
                )}
              </div>
              {source.problem === '' ? (
                <input
                  type="month"
                  aria-label={`Month of ${source.name}`}
                  value={source.month}
                  onChange={(event) => {
                    const month = event.target.value
                    setSources((current) => current.map((item) => (item.id === source.id ? { ...item, month } : item)))
                  }}
                  className="rounded-lg border border-slate-300 bg-white px-2 py-1.5 text-sm text-ink-900"
                />
              ) : null}
            </li>
          ))}
        </ul>
      ) : (
        <p className="mb-3 text-sm text-ink-500">
          There are no transport reports in the app yet. Add the PDF or Excel files of the months you want.
        </p>
      )}
      <Button onClick={() => void addFiles()} disabled={reading}>
        {reading ? 'Reading the files…' : '+ Add PDF or Excel files'}
      </Button>

      {withoutMonth.length > 0 ? (
        <p className="mt-3 text-sm font-bold text-amber-900">
          Fill in the month of {withoutMonth.map((source) => `“${source.name}”`).join(', ')}.
        </p>
      ) : null}

      {doubles.map(({ month, list, different }) =>
        different.length === 0 ? (
          <p key={month} className="mt-3 text-sm text-ink-500">
            {monthName(month)} is there {list.length} times with the same trips. It is counted once.
          </p>
        ) : (
          <fieldset key={month} className="mt-3 rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">
            <legend className="sr-only">Which report of {monthName(month)} is right?</legend>
            <p className="font-bold">{monthName(month)} has {list.length} different reports. Which one is right?</p>
            <ul className="mt-1 list-disc pl-5">
              {different.map((line) => (
                <li key={line}>{line}</li>
              ))}
            </ul>
            <div className="mt-2 space-y-1">
              {list.map((source) => (
                <label key={source.id} className="flex cursor-pointer items-start gap-2">
                  <input
                    type="radio"
                    name={`report-${month}`}
                    checked={chosenSource[month] === source.id}
                    onChange={() => setChosenSource((current) => ({ ...current, [month]: source.id }))}
                    className="mt-0.5 h-4 w-4 accent-brand-700"
                  />
                  <span>
                    {source.name} ({plural(countTrips(source.trips), 'trip')}, {source.from})
                  </span>
                </label>
              ))}
            </div>
          </fieldset>
        ),
      )}

      {allMonths.length > 0 && format === 'driver' ? (
        <>
          <p className="mt-5 mb-2 text-sm font-bold">3. Which driver?</p>
          <Select
            ariaLabel="Driver"
            value={pickedDriver}
            onChange={(name) => {
              setDriver(name)
              setTypedTitle(null)
            }}
            options={[{ value: '', label: 'Choose a driver…' }, ...drivers.map((name) => ({ value: name, label: name }))]}
          />
        </>
      ) : null}

      {placeList.length > 0 ? (
        <>
          <p className="mt-5 mb-1 text-sm font-bold">{format === 'driver' ? '4' : '3'}. Which location?</p>
          <p className="mb-2 text-sm text-ink-500">
            {places.length === 0 ? 'All locations. Tick one or more to keep only the trips to them.' : 'Only the trips to the ticked locations.'}
            {format === 'driver' && pickedDriver !== '' ? ` The numbers are the trips of ${pickedDriver}.` : ''}
          </p>
          <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
            {placeList.map(({ place, trips }) => (
              <Checkbox
                key={place}
                checked={places.includes(place)}
                onChange={(checked) => {
                  setPlaces((current) => (checked ? [...current, place] : current.filter((item) => item !== place)))
                  setTypedTitle(null)
                }}
                label={`${place} (${trips})`}
              />
            ))}
            {places.length > 0 ? <Button onClick={() => setPlaces([])}>All locations</Button> : null}
          </div>
        </>
      ) : null}

      {allMonths.length > 0 && format === 'cargo' ? (
        <>
          <p className="mt-5 mb-2 text-sm font-bold">4. Which cargo?</p>
          <div className="flex flex-wrap gap-x-5 gap-y-2">
            {cargoChoices.map((cargo) => (
              <Checkbox
                key={cargo}
                checked={isTicked(cargo)}
                onChange={(checked) => setCargoTicks((current) => ({ ...current, [cargo]: checked }))}
                label={cargo === OTHER_CARGO ? 'Other (cargo not written)' : cargo}
              />
            ))}
          </div>
          {unnamed.size > 0 ? (
            <div className="mt-3 rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">
              <p className="font-bold">These trips do not say what was carried.{' '}
                {isTicked(OTHER_CARGO) ? 'They are counted as Other unless you choose.' : 'They are not counted unless you choose.'}</p>
              <ul className="mt-2 space-y-2">
                {[...unnamed].map(([key, line]) => (
                  <li key={key} className="flex flex-wrap items-center justify-between gap-2">
                    <span className="min-w-0 flex-1 basis-64">
                      {line.label} <span className="text-xs">({line.where.join(', ')})</span>
                    </span>
                    <Select
                      className="max-w-44"
                      ariaLabel={`Cargo of ${line.label}`}
                      value={chosenCargo[key] ?? ''}
                      onChange={(cargo) => setChosenCargo((current) => ({ ...current, [key]: cargo }))}
                      options={[
                        { value: '', label: isTicked(OTHER_CARGO) ? 'Other' : 'Do not count' },
                        ...cargoes.map((cargo) => ({ value: cargo, label: cargo })),
                      ]}
                    />
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
        </>
      ) : null}

      {places.length > 0 && allMonths.length > 0 && (format === 'cargo' ? ticked.length === 0 : report?.rows.length === 0) ? (
        <p className="mt-4 text-sm font-bold text-amber-900">There are no such trips to {places.join(' or ')}.</p>
      ) : null}

      {report && report.rows.length > 0 && totals && lastLine ? (
        <>
          <p className="mt-5 mb-2 text-sm font-bold">5. What is the new document called?</p>
          <TextField value={title} onChange={setTypedTitle} ariaLabel="Document title" />
          <div className="mt-3 overflow-x-auto rounded-xl border border-slate-200">
            <table className="w-full text-sm">
              <thead>
                <tr className="bg-slate-50 text-xs text-ink-700">
                  <th className="px-3 py-2 text-left">Totals</th>
                  {numbers.map((column) => (
                    <th key={column.id} className="px-3 py-2 text-right">
                      {column.name}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {[...calculateSubtotals(report.columns, report.rows).values()].map((part) => (
                  <tr key={part.label} className="border-t border-slate-100">
                    <td className="px-3 py-1.5">{part.label}</td>
                    {numbers.map((column) => (
                      <td key={column.id} className="tabular px-3 py-1.5 text-right">
                        {formatNumber(part.totals.perColumn[column.id] ?? 0)}
                      </td>
                    ))}
                  </tr>
                ))}
                <tr className="border-t border-slate-300 font-bold">
                  <td className="px-3 py-1.5">ALL MONTHS</td>
                  {numbers.map((column) => (
                    <td key={column.id} className="tabular px-3 py-1.5 text-right">
                      {formatNumber(totals.perColumn[column.id] ?? 0)}
                    </td>
                  ))}
                </tr>
              </tbody>
            </table>
          </div>
        </>
      ) : null}

      <div className="mt-6 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-end">
        {undecided.length > 0 ? (
          <p className="text-sm text-amber-900 sm:mr-auto">
            First choose the right report for {undecided.map(({ month }) => monthName(month)).join(' and ')}.
          </p>
        ) : null}
        <Button onClick={onClose}>{made.length > 0 ? 'Close' : 'Cancel'}</Button>
        <Button kind="primary" big disabled={!report || report.rows.length === 0 || title.trim() === '' || saving} onClick={() => void create()}>
          {saving ? 'Saving…' : 'Make the document'}
        </Button>
      </div>
    </Modal>
  )
}
