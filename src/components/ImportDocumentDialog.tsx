/**
 * components/ImportDocumentDialog.tsx
 * -----------------------------------
 * Reading a PDF or an Excel file that is already saved on this computer,
 * showing what was found in it, and then making a real document out of it.
 *
 * An Excel file from a fuel supplier (a "ledger account") is turned into one
 * row per fuel sale; see excel/importSheet.ts for how.
 *
 * Several files of the same style can be put together into one document; see
 * utils/combineTables.ts for how.
 *
 * The window has three moments: while the files are being read, when nothing
 * could be read, and when the table is ready to be looked at before importing.
 */

import { useEffect, useRef, useState } from 'react'
import { DEFAULT_SETTINGS } from '../constants'
import { buildTableFromSheet } from '../excel/importSheet'
import { NotExcelError, readXlsxSheet } from '../excel/readXlsx'
import { NoTableError } from '../pdf/importTable'
import type { ParsedTable } from '../pdf/importTable'
import { readPdfTable } from '../pdf/importPdf'
import { friendlyError } from '../storage/types'
import type { Column, Row, SheetDocument } from '../types'
import { combineTables } from '../utils/combineTables'
import { plural, titleFromFileName } from '../utils/format'
import { newId } from '../utils/id'
import { Button, Checkbox, Modal, TextField } from './ui'

/** How many rows of the table are shown before importing. */
const PREVIEW_ROWS = 6

/** What was found in the chosen file, whichever kind of file it is. */
interface ImportResult {
  table: ParsedTable
  /** Other ways to read the same file, when the first reading is not the only one. */
  options?: { key: string; label: string; help: string; table: ParsedTable }[]
  /** A title found in the file. Empty when the file name is the best guess. */
  title: string
  /** Where it was found, e.g. "3 pages of the file". */
  foundIn: string
  /** Good-to-know lines, e.g. what was left out of a ledger. */
  notes: string[]
  /** Things to look at after importing, e.g. a truck number that looks mistyped. */
  warnings: string[]
}

/** Reads the chosen file with the reader that fits its kind. */
async function readFile(file: File, knownTrucks: string[]): Promise<ImportResult> {
  if (/\.xls$/i.test(file.name)) {
    throw new NotExcelError(
      'This is an old kind of Excel file (.xls). Open it in Excel, choose "Save As", pick "Excel Workbook (.xlsx)" and import that file.',
    )
  }
  if (/\.xlsx$/i.test(file.name)) {
    const sheet = await readXlsxSheet(await file.arrayBuffer())
    const found = buildTableFromSheet(sheet, knownTrucks)
    return { ...found, foundIn: `the sheet “${sheet.name}”` }
  }
  const found = await readPdfTable(file)
  return {
    table: found.table,
    title: found.pdfTitle,
    foundIn: `${plural(found.pageCount, 'page')} of the file`,
    notes: [],
    warnings: [],
  }
}

/** One chosen file: either what was found in it, or why it could not be read. */
type ReadOutcome = { file: File; result: ImportResult } | { file: File; problem: string }

async function tryReadFile(file: File, knownTrucks: string[]): Promise<ReadOutcome> {
  try {
    return { file, result: await readFile(file, knownTrucks) }
  } catch (error) {
    return {
      file,
      problem:
        error instanceof NoTableError || error instanceof NotExcelError
          ? error.message
          : friendlyError(error, 'That file could not be read as a PDF or Excel file.'),
    }
  }
}

export function ImportDocumentDialog({
  files: firstFiles,
  knownTrucks = [],
  onChooseMore,
  onImport,
  onClose,
}: {
  files: File[]
  /** The saved Trucks list, used to spot truck numbers that look mistyped. */
  knownTrucks?: string[]
  /** Asks for more files to put into the same document. */
  onChooseMore: () => Promise<File[]>
  onImport: (document: SheetDocument) => Promise<SheetDocument>
  onClose: () => void
}) {
  const [files, setFiles] = useState(firstFiles)
  const [outcomes, setOutcomes] = useState<ReadOutcome[] | null>(null)
  const [optionKey, setOptionKey] = useState('')
  const [title, setTitle] = useState('')
  const [byDate, setByDate] = useState(true)
  const [leaveOutRepeats, setLeaveOutRepeats] = useState(false)
  const [importing, setImporting] = useState(false)
  const alreadyRead = useRef(new Map<File, ReadOutcome>())

  // Every file is read once: when the window opens, or when it is added later.
  useEffect(() => {
    let cancelled = false
    void (async () => {
      for (const file of files) {
        if (alreadyRead.current.has(file)) continue
        const outcome = await tryReadFile(file, knownTrucks)
        if (cancelled) return
        alreadyRead.current.set(file, outcome)
      }
      if (cancelled) return
      const next = files.flatMap((file) => alreadyRead.current.get(file) ?? [])
      setOutcomes(next)
      const first = next.find((outcome) => 'result' in outcome)
      if (first) {
        const { title: found, options } = first.result
        setOptionKey((current) => current || (options?.[0]?.key ?? ''))
        // A title that was already typed is kept when more files are added.
        setTitle((current) => current || (found !== '' ? found.slice(0, 120) : titleFromFileName(first.file.name)))
      }
    })()
    return () => {
      cancelled = true
    }
    // The trucks list is only read once, together with the file.
  }, [files])

  const readable = (outcomes ?? []).filter((outcome) => 'result' in outcome)
  const problems = (outcomes ?? []).filter((outcome) => 'problem' in outcome)
  const status = outcomes === null ? 'reading' : readable.length === 0 ? 'error' : 'ready'
  const several = readable.length > 1

  // One file can be read in the way the person chooses. With several files the
  // reading that fits the others is used.
  const result = readable[0]?.result ?? null
  const combined = several
    ? combineTables(
        readable.map(({ file, result: found }) => ({
          fileName: file.name,
          readings: [found.table, ...(found.options ?? []).map((option) => option.table)],
        })),
        { byDate, leaveOutRepeats },
      )
    : null
  const shownTable =
    combined?.table ?? result?.options?.find((option) => option.key === optionKey)?.table ?? result?.table ?? null

  const trimmed = title.trim()
  const preview = shownTable ? shownTable.rows.slice(0, PREVIEW_ROWS) : []
  const hasDates = shownTable?.columns.some((column) => column.type === 'date') ?? false

  // With several files, every line says which file it is about.
  const linesFrom = (kind: 'notes' | 'warnings') =>
    combined
      ? readable
          .filter(({ file }) => !combined.leftOut.includes(file.name))
          .flatMap(({ file, result: found }) => found[kind].map((line) => `${file.name}: ${line}`))
      : (result?.[kind] ?? [])
  const notes = [...(combined?.notes ?? []), ...linesFrom('notes')]
  const warnings = linesFrom('warnings')
  const notImported = [
    ...problems.map(({ file, problem }) => `${file.name}: ${problem}`),
    ...(combined?.leftOut ?? []).map(
      (name) => `${name}: its headings are too different from the other files. Import it on its own.`,
    ),
  ]

  const addFiles = async () => {
    const more = await onChooseMore()
    if (more.length === 0) return
    setOutcomes(null)
    setFiles((current) => [...current, ...more])
  }

  const importIt = async () => {
    if (!shownTable || trimmed === '') return
    setImporting(true)
    try {
      const now = new Date().toISOString()
      const columns: Column[] = shownTable.columns.map((column) => ({
        id: newId('col'),
        name: column.name,
        type: column.type,
      }))
      const rows: Row[] = shownTable.rows.map((cells) => {
        const values: Row['values'] = {}
        columns.forEach((column, index) => {
          values[column.id] = cells[index] ?? ''
        })
        return { id: newId('row'), values }
      })
      await onImport({
        id: newId('doc'),
        title: trimmed,
        subtitle: '',
        createdAt: now,
        updatedAt: now,
        columns,
        rows,
        settings: { ...DEFAULT_SETTINGS },
      })
    } finally {
      setImporting(false)
    }
  }

  return (
    <Modal title="Import document" onClose={onClose} wide>
      {status === 'reading' ? (
        <div className="py-6 text-center">
          <p className="text-lg font-bold text-ink-900">{files.length === 1 ? `Reading “${files[0].name}”…` : `Reading ${plural(files.length, 'file')}…`}</p>
          <p className="mt-2 text-sm text-ink-500">
            Looking for the table inside. Nothing is sent anywhere.
          </p>
          <div className="mt-6 flex justify-end">
            <Button onClick={onClose}>Cancel</Button>
          </div>
        </div>
      ) : null}

      {status === 'error' ? (
        <div>
          <div className="space-y-2 rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-900">
            {problems.map(({ file, problem }, index) => (
              <p key={index}>{problems.length > 1 ? `${file.name}: ${problem}` : problem}</p>
            ))}
          </div>
          <div className="mt-6 flex justify-end">
            <Button kind="primary" onClick={onClose}>
              Close
            </Button>
          </div>
        </div>
      ) : null}

      {status === 'ready' && result ? (
        <div>
          <p className="mb-1 block text-sm font-bold">What is this document called?</p>
          <TextField value={title} onChange={setTitle} ariaLabel="Document title" autoFocus />
          <p className="mt-2 text-sm text-ink-500">
            {plural(shownTable?.columns.length ?? 0, 'column')} and {plural(shownTable?.rows.length ?? 0, 'row')}{' '}
            were found in {combined ? plural(combined.used.length, 'file') : result.foundIn}. This name is also used for the file in
            your folder.
          </p>

          {combined ? (
            <ul className="mt-3 divide-y divide-slate-100 rounded-xl border border-slate-200 text-sm">
              {combined.used.map((item, index) => (
                <li key={index} className="flex justify-between gap-3 px-3 py-2">
                  <span className="min-w-0 truncate text-ink-900">{item.fileName}</span>
                  <span className="shrink-0 text-ink-500">{plural(item.rowCount, 'row')}</span>
                </li>
              ))}
            </ul>
          ) : null}

          <div className="mt-3 flex flex-wrap items-center gap-x-5 gap-y-3">
            <Button onClick={() => void addFiles()}>+ Add another file</Button>
            {combined && hasDates ? (
              <Checkbox checked={byDate} onChange={setByDate} label="Put all the rows in date order" />
            ) : null}
            {!combined ? (
              <span className="text-sm text-ink-500">Files with the same headings become one document.</span>
            ) : null}
          </div>

          {notImported.length > 0 ? (
            <div className="mt-4 rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-900">
              <p className="font-bold">Not included ({notImported.length}):</p>
              <ul className="mt-2 list-disc space-y-1 pl-5">
                {notImported.map((line, index) => (
                  <li key={index}>{line}</li>
                ))}
              </ul>
            </div>
          ) : null}

          {combined && combined.repeatedRows > 0 ? (
            <div className="mt-4 rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">
              <p className="mb-2 font-bold">
                {plural(combined.repeatedRows, 'row')} {combined.repeatedRows === 1 ? 'is' : 'are'} in more than one
                file. Kept twice, the money is counted twice.
              </p>
              <Checkbox
                checked={leaveOutRepeats}
                onChange={setLeaveOutRepeats}
                label="Leave out the repeated rows"
              />
            </div>
          ) : null}

          {!combined && result.options && result.options.length > 0 ? (
            <div className="mt-4">
              <p className="mb-2 text-sm font-bold">How should this file be read?</p>
              <div className="space-y-2">
                {result.options.map((option) => (
                  <button
                    key={option.key}
                    type="button"
                    onClick={() => setOptionKey(option.key)}
                    className={`block w-full rounded-xl border-2 p-3 text-left ${
                      optionKey === option.key
                        ? 'border-brand-600 bg-brand-50'
                        : 'border-slate-200 bg-white hover:border-slate-300'
                    }`}
                  >
                    <span className="block font-bold text-ink-900">{option.label}</span>
                    <span className="mt-0.5 block text-sm text-ink-500">{option.help}</span>
                  </button>
                ))}
              </div>
            </div>
          ) : null}

          <div className="mt-4 overflow-x-auto rounded-xl border border-slate-200">
            <table className="w-full text-sm">
              <thead>
                <tr className="bg-slate-50">
                  {(shownTable?.columns ?? []).map((column) => (
                    <th
                      key={column.name}
                      className="px-3 py-2 text-left text-xs font-bold whitespace-nowrap text-ink-700"
                    >
                      {column.name}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {preview.map((cells, rowIndex) => (
                  <tr key={rowIndex} className="border-t border-slate-100">
                    {(shownTable?.columns ?? []).map((column, columnIndex) => (
                      <td
                        key={column.name}
                        className="max-w-64 truncate px-3 py-1.5 text-ink-900"
                        title={cells[columnIndex] ?? ''}
                      >
                        {cells[columnIndex] ?? ''}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="mt-2 text-xs text-ink-500">
            Showing the first {plural(preview.length, 'row')}. Everything can be changed after importing.
          </p>

          {notes.length > 0 ? (
            <ul className="mt-4 list-disc space-y-1 rounded-xl border border-slate-200 bg-slate-50 py-3 pr-4 pl-8 text-sm text-ink-700">
              {notes.map((note, index) => (
                <li key={index}>{note}</li>
              ))}
            </ul>
          ) : null}

          {warnings.length > 0 ? (
            <div className="mt-4 rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">
              <p className="font-bold">Please check after importing ({warnings.length}):</p>
              <ul className="mt-2 max-h-40 list-disc space-y-1 overflow-y-auto pl-5">
                {warnings.map((warning, index) => (
                  <li key={index}>{warning}</li>
                ))}
              </ul>
            </div>
          ) : null}

          <div className="mt-6 flex flex-col gap-3 sm:flex-row sm:justify-end">
            <Button onClick={onClose}>Cancel</Button>
            <Button kind="primary" big disabled={trimmed === '' || importing} onClick={() => void importIt()}>
              {importing ? 'Importing…' : 'Import document'}
            </Button>
          </div>
        </div>
      ) : null}
    </Modal>
  )
}
