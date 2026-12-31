/**
 * utils/readFile.ts
 * -----------------
 * Reading one PDF or Excel file with the reader that fits its kind. Used when a
 * document is imported and when a report is made from files.
 */

import { buildTableFromSheet } from '../excel/importSheet'
import { NotExcelError, readXlsxSheet } from '../excel/readXlsx'
import { readPdfTable } from '../pdf/importPdf'
import { NoTableError } from '../pdf/importTable'
import type { ParsedTable } from '../pdf/importTable'
import { friendlyError } from '../storage/types'
import { plural } from './format'

/** What was found in the chosen file, whichever kind of file it is. */
export interface ImportResult {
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
export type ReadOutcome = { file: File; result: ImportResult } | { file: File; problem: string }

export async function tryReadFile(file: File, knownTrucks: string[]): Promise<ReadOutcome> {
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
