/**
 * excel/readXlsx.ts
 * -----------------
 * Reading an Excel file (.xlsx) that is already saved on this computer.
 *
 * An .xlsx file is a zip folder with a few small XML files inside it. The
 * browser can already unpack zip data by itself, so nothing extra has to be
 * downloaded to read one, and - like everything else in this app - nothing is
 * ever sent anywhere.
 *
 * Only the first sheet is read, and only what is written in its boxes. Colours,
 * borders and formulas are left behind (a formula box gives its last answer).
 */

/** One sheet as a plain grid: rows[0][0] is box A1, rows[1][2] is box C2. */
export interface XlsxSheet {
  name: string
  rows: string[][]
}

/** Thrown when the file is not an Excel file this app can read. */
export class NotExcelError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'NotExcelError'
  }
}

/** How big a sheet may be, so a strange file cannot hang the browser. */
const MAX_ROWS = 20_000
const MAX_COLUMNS = 200

const NOT_XLSX = 'That file could not be read as an Excel file. It must be an .xlsx file made by Excel.'

/* ------------------------------------------------------------------ the zip */

interface ZipEntry {
  method: number
  compressedSize: number
  dataStart: number
}

/** Finds every file packed inside the zip, by its name. */
function readZipDirectory(bytes: Uint8Array): Map<string, ZipEntry> {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  // The list of files sits at the very end, after a marker.
  let end = -1
  for (let i = bytes.length - 22; i >= 0 && i >= bytes.length - 66_000; i -= 1) {
    if (view.getUint32(i, true) === 0x06054b50) {
      end = i
      break
    }
  }
  if (end < 0) throw new NotExcelError(NOT_XLSX)

  const count = view.getUint16(end + 10, true)
  let offset = view.getUint32(end + 16, true)
  const decoder = new TextDecoder()
  const entries = new Map<string, ZipEntry>()

  for (let i = 0; i < count; i += 1) {
    if (offset + 46 > bytes.length || view.getUint32(offset, true) !== 0x02014b50) break
    const method = view.getUint16(offset + 10, true)
    const compressedSize = view.getUint32(offset + 20, true)
    const nameLength = view.getUint16(offset + 28, true)
    const extraLength = view.getUint16(offset + 30, true)
    const commentLength = view.getUint16(offset + 32, true)
    const localOffset = view.getUint32(offset + 42, true)
    const name = decoder.decode(bytes.subarray(offset + 46, offset + 46 + nameLength))

    if (localOffset + 30 <= bytes.length && view.getUint32(localOffset, true) === 0x04034b50) {
      const localNameLength = view.getUint16(localOffset + 26, true)
      const localExtraLength = view.getUint16(localOffset + 28, true)
      entries.set(name.replace(/\\/g, '/').replace(/^\//, ''), {
        method,
        compressedSize,
        dataStart: localOffset + 30 + localNameLength + localExtraLength,
      })
    }
    offset += 46 + nameLength + extraLength + commentLength
  }
  return entries
}

/** Unpacks one file from the zip and gives back its text. */
async function readZipText(bytes: Uint8Array, entry: ZipEntry | undefined): Promise<string | null> {
  if (!entry) return null
  const packed = bytes.slice(entry.dataStart, entry.dataStart + entry.compressedSize)
  if (entry.method === 0) return new TextDecoder().decode(packed)
  if (entry.method !== 8) throw new NotExcelError(NOT_XLSX)
  const stream = new Blob([packed]).stream().pipeThrough(new DecompressionStream('deflate-raw'))
  return new TextDecoder().decode(await new Response(stream).arrayBuffer())
}

/* ------------------------------------------------------------------ the XML */

/** Turns the escaped letters of XML back into the real ones. */
function decodeXml(text: string): string {
  return text
    .replace(/&#x([0-9a-f]+);/gi, (_, hex: string) => String.fromCodePoint(Number.parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, digits: string) => String.fromCodePoint(Number.parseInt(digits, 10)))
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&')
}

/** Excel writes an Enter key inside a box as "_x000D_". Those become spaces. */
function cleanCellText(text: string): string {
  return decodeXml(text)
    .replace(/_x([0-9a-f]{4})_/gi, (_, hex: string) => {
      const code = Number.parseInt(hex, 16)
      return code < 32 ? ' ' : String.fromCharCode(code)
    })
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

/** Every piece of writing inside the <t> tags of one text block. */
function textOf(xml: string): string {
  const withoutPhonetics = xml.replace(/<rPh\b[\s\S]*?<\/rPh>/g, '')
  let text = ''
  for (const match of withoutPhonetics.matchAll(/<t\b[^>]*>([\s\S]*?)<\/t>/g)) text += match[1]
  return text
}

function attribute(tag: string, name: string): string | null {
  const match = new RegExp(`\\b${name}="([^"]*)"`).exec(tag)
  return match ? match[1] : null
}

/** "C" is column 2, "AA" is column 26. */
function columnIndex(letters: string): number {
  let index = 0
  for (const letter of letters) index = index * 26 + (letter.charCodeAt(0) - 64)
  return index - 1
}

/** Excel counts dates as days since the end of 1899. This gives "2026-11-01". */
export function excelSerialToIso(serial: number): string {
  if (!Number.isFinite(serial)) return ''
  const date = new Date(Date.UTC(1899, 11, 30) + Math.floor(serial) * 86_400_000)
  return Number.isNaN(date.getTime()) ? '' : date.toISOString().slice(0, 10)
}

/** Which of the file's box styles are dates, so a date is not shown as "46327". */
function readDateStyles(stylesXml: string | null): boolean[] {
  if (!stylesXml) return []
  const custom = new Map<number, string>()
  for (const match of stylesXml.matchAll(/<numFmt\b[^>]*>/g)) {
    const id = Number(attribute(match[0], 'numFmtId'))
    custom.set(id, decodeXml(attribute(match[0], 'formatCode') ?? ''))
  }
  const block = /<cellXfs\b[^>]*>([\s\S]*?)<\/cellXfs>/.exec(stylesXml)
  if (!block) return []
  return [...block[1].matchAll(/<xf\b[^>]*>/g)].map((match) => {
    const id = Number(attribute(match[0], 'numFmtId') ?? '0')
    if ((id >= 14 && id <= 22) || (id >= 45 && id <= 47)) return true
    const code = custom.get(id)
    if (code === undefined) return false
    // Words in quotes and colours in brackets are not part of the pattern.
    const pattern = code.replace(/"[^"]*"/g, '').replace(/\[[^\]]*\]/g, '')
    return /[dy]/i.test(pattern) || /m/i.test(pattern)
  })
}

/* ---------------------------------------------------------------- the sheet */

/** Reads the first sheet of an Excel file into a plain grid of words. */
export async function readXlsxSheet(data: ArrayBuffer): Promise<XlsxSheet> {
  const bytes = new Uint8Array(data)
  const entries = readZipDirectory(bytes)

  const workbookXml = await readZipText(bytes, entries.get('xl/workbook.xml'))
  if (workbookXml === null) throw new NotExcelError(NOT_XLSX)

  // The first sheet, and the file inside the zip that holds it.
  const firstSheet = /<sheet\b[^>]*>/.exec(workbookXml)?.[0] ?? ''
  const name = decodeXml(attribute(firstSheet, 'name') ?? 'Sheet1')
  const relationId = attribute(firstSheet, 'r:id')
  let sheetPath = 'xl/worksheets/sheet1.xml'
  const relsXml = await readZipText(bytes, entries.get('xl/_rels/workbook.xml.rels'))
  if (relsXml && relationId) {
    for (const match of relsXml.matchAll(/<Relationship\b[^>]*>/g)) {
      if (attribute(match[0], 'Id') !== relationId) continue
      const target = attribute(match[0], 'Target') ?? ''
      if (target !== '') sheetPath = target.startsWith('/') ? target.slice(1) : `xl/${target}`
    }
  }
  const sheetXml = await readZipText(bytes, entries.get(sheetPath))
  if (sheetXml === null) throw new NotExcelError(NOT_XLSX)

  // Words are kept once in a shared list; the boxes only hold their number.
  const sharedXml = await readZipText(bytes, entries.get('xl/sharedStrings.xml'))
  const shared = sharedXml
    ? [...sharedXml.matchAll(/<si\b[^>]*?(?:\/>|>([\s\S]*?)<\/si>)/g)].map((match) => cleanCellText(textOf(match[1] ?? '')))
    : []
  const dateStyles = readDateStyles(await readZipText(bytes, entries.get('xl/styles.xml')))

  const rows: string[][] = []
  let nextRow = 0
  for (const rowMatch of sheetXml.matchAll(/<row\b([^>]*?)(?:\/>|>([\s\S]*?)<\/row>)/g)) {
    const rowNumber = Number(attribute(rowMatch[1], 'r'))
    const rowIndex = Number.isInteger(rowNumber) && rowNumber > 0 ? rowNumber - 1 : nextRow
    nextRow = rowIndex + 1
    if (rowIndex >= MAX_ROWS) break
    const body = rowMatch[2] ?? ''

    let nextColumn = 0
    for (const cellMatch of body.matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
      const tag = cellMatch[1]
      const reference = /^([A-Z]+)\d+$/.exec(attribute(tag, 'r') ?? '')
      const column = reference ? columnIndex(reference[1]) : nextColumn
      nextColumn = column + 1
      if (column >= MAX_COLUMNS) continue

      const inner = cellMatch[2] ?? ''
      const type = attribute(tag, 't') ?? 'n'
      const raw = /<v\b[^>]*>([\s\S]*?)<\/v>/.exec(inner)?.[1] ?? ''
      let text = ''
      if (type === 's') text = shared[Number(raw)] ?? ''
      else if (type === 'inlineStr') text = cleanCellText(textOf(inner))
      else if (type === 'str' || type === 'e') text = cleanCellText(raw)
      else if (type === 'b') text = raw === '1' ? 'TRUE' : 'FALSE'
      else if (raw.trim() !== '') {
        const number = Number(raw)
        if (!Number.isFinite(number)) text = cleanCellText(raw)
        else if (dateStyles[Number(attribute(tag, 's') ?? '-1')]) text = excelSerialToIso(number)
        // Rounding hides the tiny errors Excel keeps, like 391.36000000000001.
        else text = String(Number(number.toPrecision(15)))
      }
      if (text === '') continue

      while (rows.length <= rowIndex) rows.push([])
      const row = rows[rowIndex]
      while (row.length < column) row.push('')
      row[column] = text
    }
  }

  if (rows.every((row) => row.every((cell) => cell === ''))) {
    throw new NotExcelError('The first sheet of that Excel file is empty, so there is nothing to import.')
  }
  return { name, rows }
}
