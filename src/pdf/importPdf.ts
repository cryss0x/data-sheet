/**
 * pdf/importPdf.ts
 * ----------------
 * Reading a PDF file that is already saved on this computer, finding the words
 * inside it, and handing them to importTable.ts to be turned into columns and
 * rows.
 *
 * The PDF reader is only fetched when the "Import PDF" button is pressed, so it
 * never slows the rest of the app down. Nothing is ever sent anywhere: the file
 * is read straight from this computer.
 */

import { buildTableFromLines, groupIntoLines } from './importTable'
import type { ParsedTable, PdfRule, PdfWord } from './importTable'

/** What is found in one PDF file. */
export interface PdfImportResult {
  table: ParsedTable
  /** The title saved inside the PDF file, if it has one. */
  pdfTitle: string
  pageCount: number
}

type Matrix = [number, number, number, number, number, number]

/**
 * Finds the horizontal lines drawn on a page. Borders are drawn as thin boxes
 * or as plain lines; both have a level side, and that is all that is needed.
 */
export function findRules(
  page: number,
  operators: { fnArray: number[]; argsArray: unknown[] },
  codes: { save: number; restore: number; transform: number; constructPath: number },
): PdfRule[] {
  const rules: PdfRule[] = []
  const saved: Matrix[] = []
  let matrix: Matrix = [1, 0, 0, 1, 0, 0]

  operators.fnArray.forEach((code, index) => {
    if (code === codes.save) saved.push(matrix)
    else if (code === codes.restore) matrix = saved.pop() ?? matrix
    else if (code === codes.transform) {
      const [a, b, c, d, e, f] = operators.argsArray[index] as Matrix
      const [A, B, C, D, E, F] = matrix
      matrix = [A * a + C * b, B * a + D * b, A * c + C * d, B * c + D * d, A * e + C * f + E, B * e + D * f + F]
    } else if (code === codes.constructPath) {
      const path = (operators.argsArray[index] as [number, (ArrayLike<number> | null)[]])[1]?.[0]
      if (!path || typeof path.length !== 'number') return
      let from: [number, number] = [0, 0]
      for (let at = 0; at < path.length; ) {
        // 0 is "go to", 1 is "line to", 2 and 3 are curves, 4 closes the shape.
        const step = path[at]
        const size = [2, 2, 6, 4, 0][step]
        if (size === undefined) return
        if (size > 0) {
          const [x, y] = [path[at + size - 1], path[at + size]]
          const to: [number, number] = [
            matrix[0] * x + matrix[2] * y + matrix[4],
            matrix[1] * x + matrix[3] * y + matrix[5],
          ]
          if (step === 1 && Math.abs(to[1] - from[1]) < 0.5 && Math.abs(to[0] - from[0]) > 5) {
            rules.push({ page, y: to[1], start: Math.min(from[0], to[0]), end: Math.max(from[0], to[0]) })
          }
          from = to
        }
        at += size + 1
      }
    }
  })
  return rules
}

/** Reads one chosen PDF file and returns the table found in it. */
export async function readPdfTable(file: File): Promise<PdfImportResult> {
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs')
  const workerUrl = (await import('pdfjs-dist/legacy/build/pdf.worker.min.mjs?url')).default
  pdfjs.GlobalWorkerOptions.workerSrc = workerUrl

  const loading = pdfjs.getDocument({ data: await file.arrayBuffer() })
  const pdf = await loading.promise
  try {
    const words: PdfWord[] = []
    const rules: PdfRule[] = []
    for (let pageNumber = 1; pageNumber <= pdf.numPages; pageNumber += 1) {
      const page = await pdf.getPage(pageNumber)
      const content = await page.getTextContent()
      for (const item of content.items) {
        if (!('str' in item)) continue
        const str = item.str.replace(/\u00a0/g, ' ')
        if (str.trim() === '') continue
        const x = item.transform[4]
        const y = item.transform[5]
        const height = item.height > 0 ? item.height : Math.abs(item.transform[3]) || 10
        words.push({ page: pageNumber, str, x, y, end: x + Math.max(item.width, 0), height })
      }
      rules.push(...findRules(pageNumber, await page.getOperatorList(), pdfjs.OPS))
      page.cleanup()
    }

    let pdfTitle = ''
    const metadata = await pdf.getMetadata().catch(() => null)
    const info = metadata?.info as { Title?: unknown } | undefined
    if (typeof info?.Title === 'string') pdfTitle = info.Title.trim()

    return {
      table: buildTableFromLines(groupIntoLines(words), rules),
      pdfTitle,
      pageCount: pdf.numPages,
    }
  } finally {
    await loading.destroy()
  }
}
