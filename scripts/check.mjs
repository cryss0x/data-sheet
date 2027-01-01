/**
 * scripts/check.mjs  (run through: npm run check)
 *
 * A set of automatic checks for the parts of the app that must never be wrong:
 * the totals, the "did you mean" hints, the linked columns, and the PDF file.
 *
 * It is not something a normal user ever needs to run. It is here so the maths
 * can be proved once and then trusted.
 */

import { inflateSync } from 'node:zlib'
import { writeFileSync, mkdirSync } from 'node:fs'

let passed = 0
let failed = 0

function check(name, actual, expected) {
  const ok = JSON.stringify(actual) === JSON.stringify(expected)
  if (ok) {
    passed += 1
    console.log(`  ✓ ${name}`)
  } else {
    failed += 1
    console.log(`  ✗ ${name}\n      expected: ${JSON.stringify(expected)}\n      actual:   ${JSON.stringify(actual)}`)
  }
}

function section(title) {
  console.log(`\n${title}`)
}

/* ---------------------------------------------------------------- helpers */

const col = (name, type, extra = {}) => ({
  id: name.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, ''),
  name,
  type,
  ...extra,
})
const row = (values) => ({ id: `r_${Math.random().toString(36).slice(2, 8)}`, values })

console.log('Checking the totals, the hints and the PDF...')

const {
  calculateTotals,
  calculateGroups,
  filterRows,
  sortRows,
  totalsCellText,
  countFilled,
} = await import('../src/utils/totals.ts')
const { parseNumber, formatNumber, formatNumberCell, safeFileName, cellToList, dateSortNumber } = await import(
  '../src/utils/format.ts'
)
const { isSameWord, findSimilarWord, matchKey } = await import('../src/utils/normalize.ts')
const { applyLinks } = await import('../src/utils/links.ts')
const { normaliseDocument, normaliseColumns, normaliseRows } = await import('../src/storage/validate.ts')
const { fingerprint, documentText } = await import('../src/utils/hash.ts')
const { buildPdfDocument } = await import('../src/pdf/exportPdf.ts')
const {
  groupIntoLines,
  splitLineIntoCells,
  buildTableFromLines,
  NoTableError,
  detectColumnType,
  looksLikeDate,
  isNumericText,
  splitTextIntoWords,
} = await import('../src/pdf/importTable.ts')

/* --------------------------------- 1. the KBL September expenses example (check 5) */

section('1. The KBL September sheet: 12 columns, 40 rows, grand total 5,140,380')

const kblColumns = [
  col('Date', 'date'),
  col('Description', 'text'),
  col('Truck Number', 'pick', { listName: 'Trucks' }),
  col('Mileage', 'amount'),
  col('Salary', 'amount'),
  col('Maintenance', 'amount'),
  col('Road Offence', 'amount'),
  col('Fine / Parking', 'amount'),
  col('Other Expenses', 'amount'),
  col('Quantity (Litres)', 'quantity'),
  col('Fuel', 'amount'),
  col('Spare Parts', 'amount'),
]
check('the example has 12 columns', kblColumns.length, 12)

/**
 * The eight money columns together must add up to exactly 5,140,380, and the
 * litres column must stay out of it.
 *
 *  1,000,000 + 1,200,000 + 900,000 + 150,000 + 95,000 + 120,000 + 1,500,000 + 175,380
 *  = 5,140,380
 */
const kblBigAmounts = {
  mileage: '1000000',
  salary: '1200000',
  maintenance: '900000',
  road_offence: '150000',
  fine_parking: '95000',
  other_expenses: '120000',
  fuel: '1500000',
  spare_parts: '175380',
}
// The real column ids, so the test data always lines up with the headings.
const idOf = (name) => kblColumns.find((column) => column.name === name).id
const moneyColumnIds = Object.keys(kblBigAmounts).map((key) => idOf(kblColumns.find((c) => c.id === key)?.name ?? ''))
const litresColumnId = idOf('Quantity (Litres)')

const kblRows = []
for (let i = 0; i < 40; i += 1) {
  const values = {
    date: `2026-09-${String((i % 28) + 1).padStart(2, '0')}`,
    description: 'Diesel, mileage and running costs',
    truck_number: `T${500 + i} EBR`,
  }
  // The first eight lines each carry one big amount.
  if (i < moneyColumnIds.length) values[moneyColumnIds[i]] = kblBigAmounts[moneyColumnIds[i]]
  // The rest carry litres only, which must not touch the grand total.
  if (i >= moneyColumnIds.length) values[litresColumnId] = String(100 * (i - moneyColumnIds.length + 1))
  kblRows.push(row(values))
}
// A few boxes are left empty on purpose: empty must never break a total.
kblRows[39].values[litresColumnId] = ''
kblRows[39].values.description = ''

/** The 31 lines that carry litres: 100, 200, 300 ... 3100. */
const kblLitres = Array.from({ length: 31 }, (_, index) => (index + 1) * 100)

const kblTotals = calculateTotals(kblColumns, kblRows)
check('40 rows', kblRows.length, 40)
check('grand total is 5,140,380', kblTotals.grandTotal, 5_140_380)
check('litres are not in the grand total', kblTotals.grandTotal < 5_140_380 + kblLitres.reduce((a, b) => a + b, 0), true)
check('litres column total', kblTotals.perColumn[litresColumnId], kblLitres.reduce((a, b) => a + b, 0))
check('an empty box adds nothing to a total', parseNumber(''), 0)
check('no total is NaN', Object.values(kblTotals.perColumn).every((value) => value === null || Number.isFinite(value)), true)
check('the last line has no litres, so it is not counted', kblTotals.filledRowCount, 40)
check(
  '40 rows with details are counted',
  kblTotals.filledRowCount,
  40,
)

/* ------------------------------------------- 2. numbers with thousands separators (check 6) */

section('2. Numbers, empty boxes and totals that never break')

const one = [col('A', 'amount'), col('B', 'amount'), col('C', 'quantity')]
const totals1 = calculateTotals(one, [
  row({ a: '405200', b: '', c: '10' }),
  row({ a: '1,000', b: '2500', c: '' }),
  row({ a: '', b: '', c: '' }),
])
check('separators are ignored when adding', totals1.perColumn.a, 406_200)
check('a blank box counts as nothing', totals1.perColumn.b, 2_500)
check('quantity is totalled', totals1.perColumn.c, 10)
check('grand total is amounts only', totals1.grandTotal, 408_700)
check('405200 is shown as 405,200', formatNumber(405_200), '405,200')
check('a box shows nothing when empty', formatNumberCell(''), '')
check('a box shows the number with separators', formatNumberCell('405200'), '405,200')
check('rows that are completely empty are not counted', totals1.filledRowCount, 2)

/* ------------------------------------- 3. one row, many trucks; two amounts (check 6) */

section('3. One row with five trucks, and a row with two amounts in it')

const multi = [col('Description', 'text'), col('Trucks', 'multi', { listName: 'Trucks' }), col('Maintenance', 'amount'), col('Spare Parts', 'amount')]
const manyTruckRow = row({
  description: '7 Days Kagera Trip  5 Trucks',
  trucks: ['T537 EBR', 'T715 EQQ', 'T123 ABC', 'T900 ZZZ', 'T111 KLM'],
  maintenance: '60000',
  spare_parts: '70000',
})
const multiTotals = calculateTotals(multi, [manyTruckRow])
check('five trucks stay in one cell', cellToList(manyTruckRow.values.trucks).length, 5)
check('both amounts in one row are added', multiTotals.grandTotal, 130_000)
check('the maintenance column alone', multiTotals.perColumn.maintenance, 60_000)
check('the spare parts column alone', multiTotals.perColumn.spare_parts, 70_000)

/* ------------------------------------------------- 4. truck numbers and hints (check 7) */

section('4. Truck numbers: the same truck written differently, and "Did you mean"')

check('spaces and capitals are ignored', isSameWord('T537 EBR', 't537ebr'), true)
check('a different truck is not the same', isSameWord('T537 EBR', 'T538 EBR'), false)
check('the comparison key', matchKey('T537-EBR'), 'T537EBR')
check('a near miss is spotted', findSimilarWord('T537EER', ['T537 EBR', 'T715 EQQ']), 'T537 EBR')
check('an exact match suggests nothing', findSimilarWord('t537 ebr', ['T537 EBR']), null)
check('a completely different word suggests nothing', findSimilarWord('Salaries', ['T537 EBR']), null)

/* ------------------------------------------------- 5. linked columns (check 7) */

section('5. Choosing a truck fills the driver, and a new truck is remembered')

const linkColumns = [
  col('Truck Number', 'pick', { listName: 'Trucks' }),
  col('Driver Name', 'text', { link: { listName: 'Trucks', valueKey: 'Driver Name' } }),
  col('Phone Number', 'text', { link: { listName: 'Trucks', valueKey: 'Phone Number' } }),
]
const lists = {
  kind: 'lists',
  version: 1,
  updatedAt: '',
  lists: [
    {
      name: 'Trucks',
      items: [
        { value: 'T715 EQQ', linked: { 'Driver Name': 'RAMADHAN HASSAN MJATA', 'Phone Number': '0755112233' } },
        { value: 't537ebr', linked: { 'Driver Name': 'JOSEPH MBALAME', 'Phone Number': '0755999888' } },
      ],
    },
  ],
}
const filled = applyLinks({
  columns: linkColumns,
  lists,
  changedColumnId: 'truck_number',
  values: { truck_number: 'T715 EQQ', driver_name: '', phone_number: '' },
})
check('the driver is filled in', filled.driver_name, 'RAMADHAN HASSAN MJATA')
check('the phone number is filled in', filled.phone_number, '0755112233')

const filledLower = applyLinks({
  columns: linkColumns,
  lists,
  changedColumnId: 'truck_number',
  values: { truck_number: 'T537EBR', driver_name: '', phone_number: '' },
})
check('a truck written in another case still fills in', filledLower.driver_name, 'JOSEPH MBALAME')

const typedByHand = applyLinks({
  columns: linkColumns,
  lists,
  changedColumnId: 'driver_name',
  values: { truck_number: 'T715 EQQ', driver_name: 'MY OWN WORDS' },
})
check('typing over a filled value is never undone', typedByHand.driver_name, 'MY OWN WORDS')

const unknownTruck = applyLinks({
  columns: linkColumns,
  lists,
  changedColumnId: 'truck_number',
  values: { truck_number: 'T999 NEW', driver_name: '', phone_number: '' },
})
check('a brand new truck leaves the other boxes empty', unknownTruck.driver_name, '')

/* ------------------------------------------------------- 6. group rows (feature 5) */

section('6. Group rows: repeated words shown once')

const groupColumns = [col('SN', 'text'), col('Driver Name', 'text'), col('Description', 'text'), col('Amount', 'amount')]
const groupRows = [
  row({ sn: '1', driver_name: 'RAMADAN', description: 'Molasses from Kagera', amount: '100' }),
  row({ sn: '1', driver_name: 'RAMADAN', description: 'Maize from Njombe', amount: '300' }),
  row({ sn: '1', driver_name: 'RAMADAN', description: 'Maize from Njombe', amount: '400' }),
]
const groups = calculateGroups(groupColumns, groupRows)
check('the driver is merged over three rows', groups[0].driver_name, 3)
check('the same description is merged over two rows', groups[1].description, 2)
check('money is never merged', groups[0].amount, 1)
check('the first line starts a group', groups[2].driver_name, 1)

/* -------------------------------------------------- 7. finding and sorting rows */

section('7. Finding and sorting rows without changing the saved order')

const findColumns = [col('Date', 'date'), col('Truck Number', 'pick', { listName: 'Trucks' })]
const findRows = [
  row({ date: '2026-09-30', truck_number: 'T715 EQQ' }),
  row({ date: '2026-09-01', truck_number: 'T537 EBR' }),
  row({ date: '2026-09-15', truck_number: 'T715 EQQ' }),
]
check('filtering by truck', filterRows(findRows, [{ columnId: 'truck_number', value: 't715eqq' }]).length, 2)
check('filtering by date', filterRows(findRows, [{ columnId: 'date', value: '2026-09-15' }]).length, 1)
check('no filter keeps everything', filterRows(findRows, []).length, 3)
check('sorting oldest first', sortRows(findRows, 'date-asc', findColumns)[0].values.date, '2026-09-01')
check('sorting newest first', sortRows(findRows, 'date-desc', findColumns)[0].values.date, '2026-09-30')
check('the original order is untouched', findRows[0].values.date, '2026-09-30')
check('"July 2026" is understood as a date', dateSortNumber('July 2026') > dateSortNumber('June 2026'), true)

/* ------------------------------------------------ 8. renaming a column (check 8) */

section('8. Renaming a column keeps the data')

const beforeRename = normaliseDocument({
  id: 'doc1',
  title: 'Test',
  columns: [
    { id: 'c1', name: 'Mileage', type: 'amount' },
    { id: 'c2', name: 'Truck', type: 'text' },
  ],
  rows: [{ id: 'r1', values: { c1: '5000', c2: 'T537 EBR' } }],
})
const renamed = beforeRename.columns.map((column) =>
  column.id === 'c1' ? { ...column, name: 'Distance' } : column,
)
const afterRename = normaliseDocument({ ...beforeRename, columns: renamed })
check('the money is still there', afterRename.rows[0].values.c1, '5000')
check('the truck is still there', afterRename.rows[0].values.c2, 'T537 EBR')
check('the new name is used', afterRename.columns[0].name, 'Distance')
check(
  'removing a column drops only its own values',
  normaliseRows([{ id: 'r1', values: { c1: '5000', c9: 'gone' } }], [normaliseColumns([{ id: 'c1', name: 'Mileage', type: 'amount' }])[0]])[0]
    .values.c9,
  undefined,
)
check('a file missing its title still opens', normaliseDocument({ columns: [], rows: [] }).title, 'Untitled document')
check('a file with rubbish in it still opens', normaliseColumns([{ id: 'x', name: 'Odd', type: 'nonsense' }])[0].type, 'text')

/* ------------------------------------------------- 9. the PDF (check 9) */

section('9. The PDF is a real, well-formed file with the title, totals and page numbers')

const pdfRows = []
for (let i = 0; i < 120; i += 1) {
  pdfRows.push(
    row({
      date: `2026-09-${String((i % 28) + 1).padStart(2, '0')}`,
      description: 'Long description of the running costs for this trip number',
      truck_number: `T${500 + i} EBR`,
      mileage: '45000',
      salary: '',
      maintenance: '12500',
      road_offence: '',
      fine_parking: '0',
      other_expenses: '',
      quantity_litres: '200',
      fuel: '90000',
      spare_parts: '',
    }),
  )
}
const pdfTotals = calculateTotals(kblColumns, pdfRows)
const pdfGroups = pdfRows.map(() => ({}))
const pdf = buildPdfDocument({
  document: {
    id: 'doc-pdf',
    title: 'TOTAL EXPENSES OF KBL TRUCKS SEPTEMBER',
    subtitle: 'KALPTEJ INVESTMENT LTD.',
    createdAt: '2026-09-30T08:00:00.000Z',
    updatedAt: '2026-09-30T08:00:00.000Z',
    columns: kblColumns,
    rows: pdfRows,
    settings: { groupRows: false, keepDate: true, repeatLast: true, showRowCount: true, sortMode: 'none' },
  },
  rows: pdfRows,
  groups: pdfGroups,
  totals: pdfTotals,
})
const bytes = Buffer.from(pdf.output('arraybuffer'))

// Handy while building: WRITE_PDF=1 npm run check leaves a sample PDF behind to
// open and look at.
if (process.env.WRITE_PDF === '1') {
  mkdirSync('.tmp-check', { recursive: true })
  writeFileSync('.tmp-check/sample.pdf', bytes)
  console.log('  (wrote .tmp-check/sample.pdf)')
}
check('the file starts with the PDF marker', bytes.subarray(0, 5).toString(), '%PDF-')
check('the file is a sensible size', bytes.length > 20_000, true)
check('the file is finished properly', bytes.subarray(-1024).includes(Buffer.from('%%EOF')), true)
check('the file is landscape A4', pdf.internal.pageSize.getWidth() > pdf.internal.pageSize.getHeight(), true)
check('more than one page was needed', pdf.getNumberOfPages() > 1, true)

// The words inside the PDF live in its page streams. They are usually plain
// text, but they may be packed, so both are searched.
const allText = [bytes.toString('latin1')]
const raw = bytes.toString('latin1')
const streamPattern = /stream\r?\n/g
let match
while ((match = streamPattern.exec(raw)) !== null) {
  const start = match.index + match[0].length
  const end = raw.indexOf('endstream', start)
  if (end < 0) continue
  allText.push(raw.slice(start, end))
  try {
    allText.push(inflateSync(Buffer.from(raw.slice(start, end), 'latin1')).toString('latin1'))
  } catch {
    // Not every stream is packed text.
  }
}
const pdfText = allText.join('\n')
check('the title is in the PDF', pdfText.includes('TOTAL EXPENSES OF KBL TRUCKS'), true)
check('the note is in the PDF', pdfText.includes('KALPTEJ INVESTMENT LTD.'), true)
check('a column heading is in the PDF', pdfText.includes('Spare Parts'), true)
check('the grand total is in the PDF', pdfText.includes(`GRAND TOTAL: ${formatNumber(pdfTotals.grandTotal)}`), true)
check('the per-column totals line is in the PDF', pdfText.includes('TOTALS PER COLUMN'), true)
check('the row count is in the PDF', pdfText.includes('ROWS WITH DETAILS'), true)
check('page numbers are in the PDF', /Page \d+ of \d+/.test(pdfText), true)
check('the made-on date is in the PDF', pdfText.includes('Made on'), true)
check('a number is shown with separators', pdfText.includes(formatNumber(pdfTotals.perColumn.mileage)), true)

/* ------------------------------------------- 10. counts instead of sums, and names */

section('10. Counting rows instead of adding, and file names')

const countColumns = [col('Number of Trips', 'quantity', { countRows: true }), col('Litres', 'quantity')]
const countRowsData = [
  row({ number_of_trips: '1', litres: '100' }),
  row({ number_of_trips: '3', litres: '200' }),
  row({ number_of_trips: '', litres: '' }),
]
const countTotals = calculateTotals(countColumns, countRowsData)
check('the trips column counts the filled rows', totalsCellText(countColumns[0], countRowsData, countTotals), '2')
check('the litres column still adds up', countTotals.perColumn.litres, 300)
check('counting the filled rows directly', countFilled(countRowsData, 'number_of_trips'), 2)
check('a file name from a title', safeFileName('TOTAL EXPENSES OF KBL TRUCKS SEPTEMBER'), 'TOTAL EXPENSES OF KBL TRUCKS SEPTEMBER')
check('a title with a slash still makes a name', safeFileName('A/B: test?'), 'A B test')
check('an empty title gets a name', safeFileName('   '), 'document')

section('11. Spotting a file that was changed outside the app')
check('the same text has the same fingerprint', fingerprint('{"a":1}'), fingerprint('{"a":1}'))
check('a changed text has a different fingerprint', fingerprint('{"a":1}') === fingerprint('{"a":2}'), false)
check('a document has a stable fingerprint', fingerprint(documentText(beforeRename)) === fingerprint(documentText(beforeRename)), true)

/* ------------------------- 12. reading a table back out of a PDF (the import) */

section('12. Turning the words found in a PDF back into columns and rows')

// One word as the PDF reader hands it over: the text, where it starts, which
// line it is on, and how tall the letters are.
const word = (str, x, y, page = 1, height = 10) => ({
  str,
  x,
  y,
  end: x + str.length * height * 0.5,
  height,
  page,
})

// Runs the reader and reports only what happened, so an error can be checked.
const buildTableFromLinesSafe = (lines) => {
  try {
    buildTableFromLines(lines)
    return 'no error'
  } catch (error) {
    return error instanceof NoTableError ? 'no table' : 'other error'
  }
}

// Words sharing a line are grouped, page by page, top line first.
const grouped12 = groupIntoLines([
  word('Heading', 10, 700),
  word('Words', 100, 699.6),
  word('Second line', 10, 680),
  word('Other page', 10, 700, 2),
])
check('words on the same line are grouped together', grouped12.length, 3)
check('the words come out in reading order', grouped12[0].words.map((item) => item.str).join(' '), 'Heading Words')
check('words from another page stay on their own page', grouped12[2].page, 2)

// A line is cut into cells where the gaps between the words are big.
const headingCells12 = splitLineIntoCells({
  page: 1,
  y: 700,
  words: [word('Date', 10, 700), word('Truck', 60, 700), word('Amount', 150, 700)],
})
check('three headings make three cells', headingCells12.map((cell) => cell.text), ['Date', 'Truck', 'Amount'])
const joinedCells12 = splitLineIntoCells({
  page: 1,
  y: 680,
  words: [word('March', 10, 680), word('2026', 38, 680)],
})
check('words close together stay in one cell', joinedCells12.map((cell) => cell.text), ['March 2026'])

// A whole table: a title, the headings, two rows, a word wrapped inside a box,
// and every totals line this app writes under its own tables.
const table12 = buildTableFromLines(
  groupIntoLines([
    word('Expense Sheet', 200, 720),
    word('Date', 10, 700),
    word('Description', 60, 700),
    word('Amount', 200, 700),
    word('2026-09-01', 10, 680),
    word('Diesel for the truck', 60, 680),
    word('1,500', 225, 680),
    word('and more', 60, 668.5), // wrapped inside the description box
    word('2026-09-02', 10, 650),
    word('Repair', 60, 650),
    word('750', 230, 650),
    word('TOTALS PER COLUMN', 10, 630),
    word('2,250', 225, 610), // the row of totals is not a row
    word('GRAND TOTAL: 2,250', 10, 590),
    word('Made on 30 Sep 2026, 10:42', 10, 570),
    word('Page 1 of 1', 500, 550),
    // The heading row repeated on a later page is ignored.
    word('Date', 10, 530),
    word('Description', 60, 530),
    word('Amount', 200, 530),
    word('2026-09-03', 10, 510),
    word('Ferry', 60, 510),
    word('300', 235, 510),
  ]),
)
check('the headings are found', table12.columns.map((column) => column.name), ['Date', 'Description', 'Amount'])
check('the types are guessed', table12.columns.map((column) => column.type), ['date', 'text', 'amount'])
check('the rows are found', table12.rows.length, 3)
check('a right-aligned number lands in the amount column', table12.rows[0][2], '1,500')
check('a wrapped word joins the row above it', table12.rows[0][1], 'Diesel for the truck and more')
check('the totals lines are not rows', table12.rows.some((row) => row.join(' ').includes('GRAND TOTAL')), false)
check('the made-on date is not a row', table12.rows.some((row) => row.join(' ').includes('Made on')), false)

// A file with no table in it at all raises the "no table" error.
const prose12 = buildTableFromLinesSafe(
  groupIntoLines([word('Just some writing on a page', 10, 700), word('and a second line of it', 10, 680)]),
)
check('a file with no table raises an error', prose12, 'no table')

// Guessing what one column holds.
check('a column of dates', detectColumnType('Date', ['2026-09-01', '30/09/2026', 'July 2026']), 'date')
check('a column of money', detectColumnType('Fuel', ['90,000', '150000']), 'amount')
check('a column of litres', detectColumnType('Quantity (Litres)', ['100', '200']), 'quantity')
check('litres written with decimals stay a quantity', detectColumnType('Quantity (Litres)', ['100.00', '40.00']), 'quantity')
check('a misspelt maintenance heading is still money', detectColumnType('Maintainance', ['60,000', '30,000']), 'amount')
check('maintenance spelt correctly is money too', detectColumnType('Maintenance', ['60,000', '30,000']), 'amount')
check('a phone column stays words', detectColumnType('Phone Number', ['0755112233', '0712345678']), 'text')
check('a column of words stays words', detectColumnType('Description', ['Diesel', 'Repair']), 'text')
check('a row number stays words', detectColumnType('SN', ['1', '2', '3']), 'text')
check('a number with separators is a number', isNumericText('1,500,000'), true)
check('a truck number is not a number', isNumericText('T537 EBR'), false)
check('"July 2026" looks like a date', looksLikeDate('July 2026'), true)
check('a date with a comma after the day looks like a date', looksLikeDate('1, September 2026'), true)
check('a column of dates with commas after the day', detectColumnType('Date / Month', ['1, September 2026', '2, September, 2026']), 'date')

// Two headings with the same name are kept apart, so no data is lost.
const duplicate12 = buildTableFromLines(
  groupIntoLines([
    word('Total', 10, 700),
    word('Total', 100, 700),
    word('500', 10, 680),
    word('700', 100, 680),
  ]),
)
check('the same heading twice gets two names', duplicate12.columns.map((column) => column.name), [
  'Total',
  'Total 2',
])
check('both columns keep their numbers', duplicate12.rows, [['500', '700']])

// Two rows in a row that fill exactly the same boxes are still two rows. This
// is the bug that put several records into one cell when importing a sheet.
const adjacent12 = buildTableFromLines(
  groupIntoLines([
    word('Date', 10, 700),
    word('Description', 60, 700),
    word('Amount', 200, 700),
    word('2026-09-01', 10, 680),
    word('Diesel', 60, 680),
    word('1,500', 225, 680),
    word('2026-09-02', 10, 666),
    word('Repair', 60, 666),
    word('750', 225, 666),
  ]),
)
check('close rows with the same boxes stay separate rows', adjacent12.rows.length, 2)
check('the first close row keeps its own cells', adjacent12.rows[0], ['2026-09-01', 'Diesel', '1,500'])
check('the second close row keeps its own cells', adjacent12.rows[1], ['2026-09-02', 'Repair', '750'])

// The totals a spreadsheet puts under a table are not rows to import again.
const summary12 = buildTableFromLines(
  groupIntoLines([
    word('Date', 10, 700),
    word('Description', 60, 700),
    word('Amount', 200, 700),
    word('2026-09-01', 10, 680),
    word('Diesel', 60, 680),
    word('1,500', 225, 680),
    word('EXPENSES PER CATEGORY', 60, 660),
    word('1,450', 225, 660),
    word('TOTAL EXPENSES', 60, 640),
    word('1,450', 225, 640),
  ]),
)
check('spreadsheet totals are not imported as rows', summary12.rows.length, 1)

// A PDF can store a whole row of neighbouring boxes as one piece of text, for
// example "1, September 2026 Fuel" for the date and the description. It must be
// cut into words first, or the date and the description end up in one cell.
const wideWords12 = splitTextIntoWords({
  page: 1,
  str: '1, September 2026 Fuel',
  x: 55.6,
  y: 680,
  end: 121.6,
  height: 6,
})
check('a row stored as one piece is cut into words', wideWords12.map((item) => item.str), [
  '1,',
  'September',
  '2026',
  'Fuel',
])
check('the last word of a wide piece starts at its own column', wideWords12[3].x > 109, true)

const wideTable12 = buildTableFromLines(
  groupIntoLines([
    word('Date / Month', 51.5, 700, 1, 7.48),
    word('Description', 109.7, 700, 1, 7.48),
    word('Truck Number', 236.3, 700, 1, 7.48),
    word('Fuel', 652.4, 700, 1, 7.0),
    ...wideWords12,
    word('T711EQQ', 236.3, 680, 1, 6),
    word('405,200', 671.5, 680, 1, 6),
  ]),
)
check('a date and the words beside it stay in separate columns', wideTable12.rows[0], [
  '1, September 2026',
  'Fuel',
  'T711EQQ',
  '405,200',
])
check('the date is still read as a date', wideTable12.columns[0].type, 'date')

/* ------- 13. reading the sample PDF back (ROUNDTRIP=1 npm run check) */

if (process.env.ROUNDTRIP === '1') {
  section('13. Reading the PDF that was just made back into a table')

  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs')
  const task = pdfjs.getDocument({ data: new Uint8Array(bytes) })
  const opened = await task.promise
  const roundWords = []
  for (let pageNumber = 1; pageNumber <= opened.numPages; pageNumber += 1) {
    const page = await opened.getPage(pageNumber)
    const content = await page.getTextContent()
    for (const item of content.items) {
      if (!('str' in item) || item.str.trim() === '') continue
      const x = item.transform[4]
      const y = item.transform[5]
      roundWords.push({
        page: pageNumber,
        str: item.str,
        x,
        y,
        end: x + Math.max(item.width, 0),
        height: item.height > 0 ? item.height : Math.abs(item.transform[3]) || 10,
      })
    }
    page.cleanup()
  }
  const roundTable = buildTableFromLines(groupIntoLines(roundWords))
  check('every heading comes back', roundTable.columns.map((column) => column.name), kblColumns.map((column) => column.name))
  check('the money heading is guessed as money', roundTable.columns.find((column) => column.name === 'Fuel')?.type, 'amount')
  check('the maintenance heading is guessed as money', roundTable.columns.find((column) => column.name === 'Maintenance')?.type, 'amount')
  check('the date heading is guessed as a date', roundTable.columns.find((column) => column.name === 'Date')?.type, 'date')
  check('the truck heading stays words', roundTable.columns.find((column) => column.name === 'Truck Number')?.type, 'text')
  check('the litres heading is a quantity', roundTable.columns.find((column) => column.name === 'Quantity (Litres)')?.type, 'quantity')
  check('the first date comes back', roundTable.rows[0][0], '2026-09-01')
  check('a truck number comes back', roundTable.rows[0][2], 'T500 EBR')
  check('the first amount comes back', roundTable.rows[0][3], '45000')
  check('the fuel amount comes back', roundTable.rows[0][10], '90000')
  check('an empty box stays empty', roundTable.rows[0][4], '')
  check('all 120 rows are read back', roundTable.rows.length, 120)
  await task.destroy()
}

/* ------------------------------ 14. a fuel supplier's ledger from Excel */

section("14. Turning a fuel supplier's Excel ledger into one row per fuel sale")

const { deflateRawSync } = await import('node:zlib')
const { readXlsxSheet, excelSerialToIso, NotExcelError } = await import('../src/excel/readXlsx.ts')
const { buildTableFromSheet, buildTableFromLedger, cleanTruckNumber, findLookalikeTrucks, sheetDateToIso } =
  await import('../src/excel/importSheet.ts')
const { settleUnitPrices } = await import('../src/pdf/importTable.ts')

check('"T680 EBU/0175" is cleaned', cleanTruckNumber('T680 EBU/0175'), 'T680EBU')
check('"T 537 EBR/204" is cleaned', cleanTruckNumber('T 537 EBR/204'), 'T537EBR')
check('"t659egl" is cleaned', cleanTruckNumber(' t659egl '), 'T659EGL')
check('Excel day 46327 is 1 November 2026', excelSerialToIso(46327), '2026-11-01')
check('a date kept as a number is read', sheetDateToIso('46328'), '2026-11-02')
check('a date kept as words is read', sheetDateToIso('1-Nov-26'), '2026-11-01')
check(
  'a truck used once, one letter from a busy truck, is pointed out',
  findLookalikeTrucks(['T674EGL', 'T674EGL', 'T474EGL', 'T677EGL', 'T677EGL']),
  [{ truck: 'T474EGL', looksLike: 'T674EGL' }],
)
check('two busy trucks one letter apart are left alone', findLookalikeTrucks(['T680EBU', 'T680EBU', 'T682EBU', 'T682EBU']), [])
check('a truck in the saved list is never pointed out', findLookalikeTrucks(['T674EGL', 'T674EGL', 'T474EGL'], ['T474 EGL']), [])
check(
  'the saved list is used to spot a mistyped truck',
  findLookalikeTrucks(['T219CFM'], ['T219 CFN']),
  [{ truck: 'T219CFM', looksLike: 'T219CFN' }],
)

// A small ledger laid out exactly like the real one: the heading row, then
// every sale spread over four lines, a payment, and the closing lines.
const ledgerRows = [
  ['Mount Meru Petroleum Ltd - Arusha'],
  ['Kalptej Investment Limited'],
  ['Ledger Account'],
  ['1-Nov-26 to 27-Nov-26'],
  ['Date', 'Particulars', '', '', '', 'Vch Type', 'Vch No.', 'Debit', 'Credit', 'Balance'],
  ['46327', 'To', 'Opening Balance', '', '', '', '', '1000000'],
  ['46328', 'To', 'Moshi 1 Fuel Sales -Sango', '', '', 'Retail Sales', '1021', '1624144', '', '2624144'],
  ['', '', 'Diesel', '391.36', '4150', '1624144'],
  ['', '', 'Moshi 1 -Sango', '1624144', 'Cr'],
  ['', '', 'T537EBR'],
  ['46328', 'To', 'Moshi 5 Fuel Sales -Same', '', '', 'Retail Sales', '131525', '1447600', '', '4071744'],
  ['', '', 'Diesel', '350', '4136', '1447600'],
  ['', '', 'Moshi 5 -Same', '1447600', 'Cr'],
  ['', '', 'T680 EBU/0175'],
  ['46338', 'By', 'CRDB- 0150034603900', '', '', 'Bank Receipt', '13561', '', '2000000', '2071744'],
  ['46340', 'To', 'Dodoma 1 Fuel Sales', '', '', 'Retail Sales', '5700', '625050', '', '2696794'],
  ['', '', 'Diesel', '150', '4167', '625050'],
  ['', '', 'Dodoma 1', '625050', 'Cr'],
  ['', '', 'T 680 EBU'],
  ['46341', 'To', 'Magugu Fuel Sales', '', '', 'Retail Sales', '24650', '340080', '', '3036874'],
  ['', '', 'Diesel', '80', '4251', '340080'],
  ['', '', 'Magugu', '340080', 'Cr'],
  ['', '', 'T680 EBV/204'],
  ['', '', '5036874', '', '', '', '', '', '2000000'],
  ['', 'By', 'Closing Balance', '', '', '', '', '', '3036874'],
  ['', '', '5036874', '', '', '', '', '', '5036874'],
]
const ledger = buildTableFromSheet({ name: 'Ledger', rows: ledgerRows })
check('the ledger gets the six headings', ledger.table.columns.map((column) => column.name), [
  'Date',
  'Truck Number',
  'Fuel Station',
  'Litre',
  'Price',
  'Amount',
])
check('litres are a quantity, the price is not added up, the amount is money', ledger.table.columns.map((column) => column.type), [
  'date',
  'text',
  'text',
  'quantity',
  'text',
  'amount',
])
check('every fuel sale is one row; balances and payments are left out', ledger.table.rows, [
  ['2026-11-02', 'T537EBR', 'Moshi 1 Fuel Sales -Sango', '391.36', '4150', '1624144'],
  ['2026-11-02', 'T680EBU', 'Moshi 5 Fuel Sales -Same', '350', '4136', '1447600'],
  ['2026-11-14', 'T680EBU', 'Dodoma 1 Fuel Sales', '150', '4167', '625050'],
  ['2026-11-15', 'T680EBV', 'Magugu Fuel Sales', '80', '4251', '340080'],
])
check('the title names the month and the company', ledger.title, 'TOTAL FUEL EXPENSES FOR NOVEMBER - KALPTEJ INVESTMENT LTD')
check('the ledger is checked against its closing balance', ledger.notes.some((note) => note.includes('No sale is missing')), true)
check('what was left out is said', ledger.notes.some((note) => note.includes('Opening Balance (1,000,000)') && note.includes('Closing Balance')), true)
check('the mistyped truck is pointed out, and nothing else', ledger.warnings.length === 1 && ledger.warnings[0].includes('T680EBV') && ledger.warnings[0].includes('T680EBU'), true)

const ledgerColumns = ledger.table.columns.map((column, index) => ({ id: `c${index}`, name: column.name, type: column.type }))
const ledgerDocRows = ledger.table.rows.map((cells) => row(Object.fromEntries(cells.map((value, index) => [`c${index}`, value]))))
const ledgerTotals = calculateTotals(ledgerColumns, ledgerDocRows)
check('the grand total is the fuel money only - prices are not in it', ledgerTotals.grandTotal, 4036874)
check('the litres are added up', ledgerTotals.perColumn.c3, 971.36)
check('the price column has no total', ledgerTotals.perColumn.c4, null)

// A sale missing from the sheet no longer agrees with the closing balance.
const brokenLedger = buildTableFromSheet({ name: 'Ledger', rows: ledgerRows.filter((_, index) => index < 10 || index > 13) })
check('a missing sale is noticed', brokenLedger.warnings.some((warning) => warning.includes('does not add up')), true)

check('a sheet that is not a ledger is not read as one', buildTableFromLedger({ name: 'S', rows: [['Date', 'Truck'], ['2026-01-01', 'T1']] }), null)

// A supplier can send a ledger account with no fuel sales at all. Its own
// columns must still be imported, instead of the whole file being refused.
const emptyLedgerRows = [
  ['Kalptej Investment Limited'],
  ['Ledger Account'],
  ['1-Dec-26 to 31-Dec-26'],
  ['Date', 'Particulars', '', '', '', 'Vch Type', 'Vch No.', 'Debit', 'Credit'],
  ['2026-12-01', 'Cr', 'Opening Balance', '', '', '', '', '', '100000'],
  ['2026-12-05', 'Dr', 'CRDB Bank', '', '', 'Receipt', '7', '', '40000'],
  ['', 'Cr', 'Closing Balance', '', '', '', '', '', '60000'],
]
const emptyLedger = buildTableFromSheet({ name: 'Empty ledger', rows: emptyLedgerRows })
check('a ledger without fuel sales still imports its own columns', emptyLedger.table.columns.map((column) => column.name), [
  'Date', 'Particulars', 'Column 3', 'Vch Type', 'Vch No.', 'Debit', 'Credit',
])
check('a ledger without fuel sales keeps its own rows', emptyLedger.table.rows.length, 3)
check('the fallback says why it happened', emptyLedger.notes.some((note) => note.includes('No fuel sales were found')), true)

// Some statements use "Cr" and "Dr" instead of "To" and "By", and add a slip
// number after the truck. Both must still become one row per sale.
const crDrRows = [
  ['Acer Petroleum T Ltd'],
  ['Kalptej Investment Limited'],
  ['Ledger Account'],
  ['1-Nov-26 to 30-Nov-26'],
  ['Date', 'Particulars', '', '', '', 'Vch Type', 'Vch No.', 'Debit', 'Credit'],
  ['2026-11-01', 'Cr', 'Opening Balance', '', '', '', '', '', '25464640'],
  ['2026-11-06', 'Cr', 'Exempt Sales - Njombe', '', '', 'Sales', '518', '1361920'],
  ['', '', 'Diesel', '320', '4256', '1361920'],
  ['', '', 'T717EGL 650BD2766499/650BD2766491'],
  ['2026-11-07', 'Cr', 'Exempt Sales - Njombe', '', '', 'Sales', '519', '1276800'],
  ['', '', 'Diesel', '300', '4256', '1276800'],
  ['', '', '659EGL 650BD2767290/650BD2767293'],
  ['2026-11-12', 'Dr', 'CRDB Bank', '', '', 'CRDB RECEIPT', '9318', '', '20000000'],
  ['', 'Dr', 'Closing Balance', '', '', '', '', '', '8103360'],
]
const crDrLedger = buildTableFromSheet({ name: 'Acer ledger', rows: crDrRows })
check('Cr/Dr sales are read from the ledger', crDrLedger.table.rows, [
  ['2026-11-06', 'T717EGL', 'Exempt Sales - Njombe', '320', '4256', '1361920'],
  ['2026-11-07', 'T659EGL', 'Exempt Sales - Njombe', '300', '4256', '1276800'],
])
check('the Cr/Dr ledger still balances', crDrLedger.notes.some((note) => note.includes('No sale is missing')), true)

/* ------------------------------ 15. starting the next month from a finished one */

section('15. Monthly templates and the next-month document')

const { TEMPLATES, nextMonthTitle } = await import('../src/constants.ts')
const transportTemplate = TEMPLATES.find((template) => template.key === 'transport')
const expensesTemplate = TEMPLATES.find((template) => template.key === 'expenses')
check('the transport report has the finished October headings', transportTemplate.columns.map((column) => column.name), [
  'SN', 'Driver Name', 'Truck Number', 'Description', 'Number of Trips',
])
check('the trips are added up, not the rows', [transportTemplate.columns[4].countRows, transportTemplate.settings.grandTotalLabel], [undefined, 'TOTAL TRIPS'])
check('repeated drivers and trucks are shown once', transportTemplate.settings.groupRows, true)
check('the expenses template has the finished October headings', expensesTemplate.columns.map((column) => column.name), [
  'Date / Month', 'Description', 'Truck Number', 'Mileage', 'Salary', 'Maintainance', 'Road Offence',
  'Fine / Parking', 'Other Expenses', 'Quantity (Litres)', 'Fuel', 'Spare Parts',
])
check('one month moves forward', nextMonthTitle('TRANSPORT REPORT FOR OCTOBER – KALPTEJ INVESTMENT LTD.'), 'TRANSPORT REPORT FOR NOVEMBER – KALPTEJ INVESTMENT LTD.')
check('a date range moves forward', nextMonthTitle('TOTAL EXPENSES OF KBL TRUCKS FROM SEPTEMBER TO OCTOBER 2026'), 'TOTAL EXPENSES OF KBL TRUCKS FROM OCTOBER TO NOVEMBER 2026')
check('December moves into the next year', nextMonthTitle('FUEL FOR DECEMBER 2026'), 'FUEL FOR JANUARY 2027')
check('a title without a month is left alone', nextMonthTitle('MY OWN TITLE'), 'MY OWN TITLE')
const plainSheet = buildTableFromSheet({
  name: 'S',
  rows: [['FUEL FOR MAY'], [], ['Date', 'Truck Number', 'Litre', 'Price', 'Amount'], ['2026-05-01', 'T537EBR', '100', '4000', '400000'], ['2026-05-02', 'T537EBR', '50', '4000', '200000']],
})
check('a plain sheet keeps its headings', plainSheet.table.columns.map((column) => `${column.name}:${column.type}`), [
  'Date:date',
  'Truck Number:text',
  'Litre:quantity',
  'Price:text',
  'Amount:amount',
])
check('a plain sheet keeps its rows', plainSheet.table.rows.length, 2)
check('the line above the headings is the title', plainSheet.title, 'FUEL FOR MAY')
check(
  'a price column with no quantity beside it stays money',
  settleUnitPrices([{ name: 'Item', type: 'text' }, { name: 'Price', type: 'amount' }]).map((column) => column.type),
  ['text', 'amount'],
)

// A real (tiny) .xlsx file, built here, to prove the file reader itself.
function makeZip(files) {
  const parts = []
  const directory = []
  let offset = 0
  for (const [name, text, packed] of files) {
    const nameBytes = Buffer.from(name)
    const raw = Buffer.from(text)
    const data = packed ? deflateRawSync(raw) : raw
    const local = Buffer.alloc(30)
    local.writeUInt32LE(0x04034b50, 0)
    local.writeUInt16LE(packed ? 8 : 0, 8)
    local.writeUInt32LE(data.length, 18)
    local.writeUInt32LE(raw.length, 22)
    local.writeUInt16LE(nameBytes.length, 26)
    const central = Buffer.alloc(46)
    central.writeUInt32LE(0x02014b50, 0)
    central.writeUInt16LE(packed ? 8 : 0, 10)
    central.writeUInt32LE(data.length, 20)
    central.writeUInt32LE(raw.length, 24)
    central.writeUInt16LE(nameBytes.length, 28)
    central.writeUInt32LE(offset, 42)
    parts.push(local, nameBytes, data)
    directory.push(central, nameBytes)
    offset += 30 + nameBytes.length + data.length
  }
  const directoryBytes = Buffer.concat(directory)
  const end = Buffer.alloc(22)
  end.writeUInt32LE(0x06054b50, 0)
  end.writeUInt16LE(files.length, 8)
  end.writeUInt16LE(files.length, 10)
  end.writeUInt32LE(directoryBytes.length, 12)
  end.writeUInt32LE(offset, 16)
  const all = Buffer.concat([...parts, directoryBytes, end])
  return all.buffer.slice(all.byteOffset, all.byteOffset + all.byteLength)
}
const tinyXlsx = makeZip([
  ['xl/workbook.xml', '<workbook><sheets><sheet name="Fuel &amp; Oil" sheetId="1" r:id="rId7"/></sheets></workbook>', true],
  ['xl/_rels/workbook.xml.rels', '<Relationships><Relationship Id="rId7" Target="worksheets/data.xml"/></Relationships>', false],
  ['xl/styles.xml', '<styleSheet><cellXfs count="2"><xf numFmtId="0"/><xf numFmtId="14"/></cellXfs></styleSheet>', true],
  ['xl/sharedStrings.xml', '<sst><si><t>Date</t></si><si><r><t>Truck</t></r><r><t xml:space="preserve"> Number</t></r></si><si><t>T680 EBU/0175_x000D_\n</t></si></sst>', true],
  [
    'xl/worksheets/data.xml',
    '<worksheet><cols><col min="1" max="1"/></cols><sheetData>' +
      '<row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c><c r="D1" t="inlineStr"><is><t>Litre</t></is></c></row>' +
      '<row r="3"><c r="A3" s="1"><v>46328</v></c><c r="B3" t="s"><v>2</v></c><c r="C3" s="0"/><c r="D3"><v>391.36000000000001</v></c></row>' +
      '</sheetData></worksheet>',
    true,
  ],
])
const tinySheet = await readXlsxSheet(tinyXlsx)
check('the sheet name is read', tinySheet.name, 'Fuel & Oil')
check('the boxes of a real .xlsx file are read, each in its own place', tinySheet.rows, [
  ['Date', 'Truck Number', '', 'Litre'],
  [],
  ['2026-11-02', 'T680 EBU/0175', '', '391.36'],
])
let notExcel = false
try {
  await readXlsxSheet(new TextEncoder().encode('this is not an Excel file at all').buffer)
} catch (error) {
  notExcel = error instanceof NotExcelError
}
check('a file that is not Excel is refused politely', notExcel, true)

/* ------------------------------------------------ 16. moving rows, and date order */

section('16. Moving rows up and down, and exporting in date order')

const { moveRows } = await import('../src/utils/totals.ts')
const letters = (text) => [...text].map((id) => ({ id, values: {} }))
const order = (rows) => rows.map((item) => item.id).join('')
const move = (text, chosen, direction, visible = text) =>
  order(moveRows(letters(text), [...chosen], [...visible], direction))
check('one row moves up', move('ABCD', 'C', 'up'), 'ACBD')
check('one row moves down', move('ABCD', 'B', 'down'), 'ACBD')
check('rows next to each other move as one block up', move('ABCD', 'CD', 'up'), 'ACDB')
check('rows next to each other move as one block down', move('ABCD', 'AB', 'down'), 'CABD')
check('rows apart from each other each move one place', move('ABCDE', 'CE', 'up'), 'ACBED')
check('a row at the top stays there, the others still move', move('ABCD', 'AD', 'up'), 'ABDC')
check('a row moves past the next row that can be seen', move('ABCD', 'D', 'up', 'ABD'), 'ADBC')
const stuck = letters('AB')
check('nothing to move changes nothing', moveRows(stuck, ['A'], ['A', 'B'], 'up') === stuck, true)

const dateRows = (dates) => dates.map((date, index) => ({ id: String(index + 1), values: { date } }))
const byDateOrder = (dates, mode = 'date-asc') => order(sortRows(dateRows(dates), mode, [col('Date', 'date')]))
check('a row without a date stays under the row above it', byDateOrder(['2026-10-09', '', '2026-09-01', '']), '3412')
check('it also stays there with the newest first', byDateOrder(['2026-09-01', '', '2026-10-09', ''], 'date-desc'), '3412')
check('rows of one day keep their order', byDateOrder(['2026-09-02', '2026-09-01', '2026-09-02']), '213')
check('no dates at all changes nothing', byDateOrder(['', '', '']), '123')
check('the day comes before the month', byDateOrder(['05/10/2026', '30/09/2026', '1.11.2026']), '213')
check('dates written in different ways sort together', byDateOrder(['2, October, 2026', '2026-10-01', 'September 5, 2026']), '321')
check('words that are not a date are not one', dateSortNumber('Diesel 5'), null)
check('older documents get the export setting switched off', beforeRename.settings.exportByDate, false)

/* --------------------------------------------------- 17. several files, one table */

section('17. Putting several files of the same style into one document')

const { combineTables } = await import('../src/utils/combineTables.ts')
const fuelHeads = [
  { name: 'Date', type: 'date' },
  { name: 'Truck Number', type: 'text' },
  { name: 'Litre', type: 'quantity' },
  { name: 'Amount', type: 'amount' },
]
const source = (fileName, columns, rows) => ({ fileName, readings: [{ columns, rows }] })
const october = source('oct', fuelHeads, [['2026-10-01', 'T1', '10', '100'], ['2026-10-20', 'T2', '20', '200']])
const november = source(
  'nov',
  [{ name: 'TRUCK NUMBER', type: 'text' }, { name: 'DATE', type: 'date' }, { name: 'Amounts', type: 'amount' }, { name: 'Litre', type: 'text' }],
  [['T3', '05/11/2026', '300', ''], ['T1', '2/10/2026', '50', '']],
)
const joined = combineTables([october, november], { byDate: true })
check('headings are matched by name, not by place', joined.table.columns, fuelHeads)
check('all the rows are there, in date order', joined.table.rows, [
  ['2026-10-01', 'T1', '10', '100'],
  ['2/10/2026', 'T1', '', '50'],
  ['2026-10-20', 'T2', '20', '200'],
  ['05/11/2026', 'T3', '', '300'],
])
check('without date order the files follow each other', combineTables([october, november]).table.rows.map((r) => r[3]), [
  '100', '200', '300', '50',
])

const other = source('drivers', [{ name: 'Driver', type: 'text' }, { name: 'Phone', type: 'text' }], [['A', '1']])
check('a file of another style is left out, even when it is first', combineTables([other, october, november]).leftOut, ['drivers'])

const extra = source('extra', [...fuelHeads, { name: 'Note', type: 'text' }], [['2026-12-01', 'T9', '1', '9', 'hello']])
const withExtra = combineTables([october, extra])
check('a column only one file has is kept', withExtra.table.rows.map((r) => r[4]), ['', '', 'hello'])
check('and the person is told', withExtra.notes.length, 1)
check(
  'a small spelling difference is the same column',
  combineTables([
    source('a', [{ name: 'Date', type: 'date' }, { name: 'Maintainance', type: 'text' }], [['2026-01-01', '']]),
    source('b', [{ name: 'Date', type: 'date' }, { name: 'Maintenance', type: 'amount' }], [['2026-01-02', '5']]),
  ]).table.columns,
  [{ name: 'Date', type: 'date' }, { name: 'Maintainance', type: 'amount' }],
)

const overlap = source('overlap', fuelHeads, [['20/10/2026', 'T2', '20.00', '200'], ['2026-10-21', 'T2', '5', '50']])
check('a row in two files is noticed, however it is written', combineTables([october, overlap]).repeatedRows, 1)
check('it is kept unless the person says otherwise', combineTables([october, overlap]).table.rows.length, 4)
check('it can be left out', combineTables([october, overlap], { leaveOutRepeats: true }).table.rows.length, 3)
const twice = source('twice', fuelHeads, [['2026-10-01', 'T1', '5', '5'], ['2026-10-01', 'T1', '5', '5']])
check('two equal rows inside one file are not repeats', combineTables([twice]).repeatedRows, 0)
const salary = (fileName, date) => source(fileName, fuelHeads, [[date, 'T1', '1', '1'], ['', 'Salary', '', '400000']])
check('the same salary every month is not a repeat', combineTables([salary('s', '2026-09-28'), salary('o', '2026-10-17')]).repeatedRows, 0)
const tripHeads = [{ name: 'Driver', type: 'text' }, { name: 'Trips', type: 'quantity' }]
const trips = source('t1', tripHeads, [['A', '2'], ['B', '1']])
check('without dates, equal rows in two months are not repeats', combineTables([trips, source('t2', tripHeads, [['A', '2'], ['B', '3']])]).repeatedRows, 0)
check('but the same file picked twice is noticed', combineTables([trips, { ...trips, fileName: 't3' }]).repeatedRows, 2)

const withTotals = buildTableFromSheet({
  name: 'S',
  rows: [
    ['Date', 'Description', 'Fuel', 'Fine'],
    ['2026-09-01', 'Diesel', '100', ''],
    ['2026-09-02', 'Diesel', '50', ''],
    ['', 'EXPENSES PER CATEGORY', '150', '0'],
    ['', 'TOTAL EXPENSES', '150'],
  ],
})
check('totals written under an Excel table are not rows', withTotals.table.rows.length, 2)
check('the person is told which lines were left out', withTotals.notes.length, 1)
check('an empty money column is still money', withTotals.table.columns[3].type, 'amount')

/* --------------------------------------- 18. chat screenshots become expenses */

section('18. Turning screenshots of chat messages into expenses')

const { groupIntoMessages, joinPictures } = await import('../src/screenshot/chatMessages.ts')
const { readExpenses, parseAmount, findChatDate, driversFromDocuments } = await import('../src/screenshot/readExpenses.ts')

/** Puts messages on a pretend picture: 20 pixels between lines, 36 between messages. */
const onPicture = (messages) => {
  const lines = []
  let top = 10
  for (const message of messages) {
    for (const text of message) {
      lines.push({ text, top, bottom: top + 14 })
      top += 20
    }
    top += 16
  }
  return { lines, height: top + 20 }
}
const chat = (...messages) => {
  const { lines, height } = onPicture(messages)
  return groupIntoMessages(lines, height, 0)
}
const read = (messages, extra = {}) => readExpenses(messages, { takenAt: new Date(2026, 11, 31), ...extra })
const short = (entry) => [entry.date, entry.description, entry.truck, entry.column, entry.amount, entry.litres].join('|')
const readRows = (...messages) => read(chat(...messages)).entries.map(short)

check('lines close together are one message', chat(['Truck no T 111 AAA', 'Driver name Juma'], ['Tarehe 7 13:02']).map((m) => m.lines.length), [2, 1])
check('an amount is read', [parseAmount('190,000').value, parseAmount('5.000').value, parseAmount('68918').value], [190000, 5000, 68918])
check('a lost zero is put back, and said', parseAmount('120,00'), { value: 120000, odd: '120,00' })
check('days are read in English and Swahili', ['Tarehe 7 13:02', '31 leo', 'Dec 2 mileage', 'Tarehe 3 dec', 'Tarehe 15/12/2026'].map((t) => findChatDate(t).day), [7, 31, 2, 3, 15])
check('a phone number is not a date', findChatDate('Phone no.0745 000 429'), null)

const trip = ['Truck T 111 AAA', 'Driver name Juma', 'Phone no.0700 000 001', 'He need mileage for 6 days and fees for weight brigde 10,000/=', 'total tsh 190,000/=']
const extraTrip = ['Truck no 222 BBB', 'Driver name Asha', 'He need extra mileage of 3 days tsh 90,000/=']
check('the day comes in the message after it, for all the requests above', readRows(trip, extraTrip, ['Tarehe 3 dec']), [
  '2026-12-03|Mileage and Weight Bridge (Juma)|T111AAA|Mileage|190000|',
  '2026-12-03|Extra Mileage (Asha)|T222BBB|Mileage|90000|',
])
check('what is really paid counts, not what was asked', readRows([...extraTrip, 'Pay him 60,000/='], ['Dec 5'])[0].split('|')[4], '60000')
check(
  'a correction in a later message is followed',
  readRows(['Truck no T 111 AAA', 'Fuel tank maintanance', 'Total tsh 110,000/='], ['Dec 23 andika 90,000/= na co 110,000/=']),
  ['2026-12-23|Fuel Tank Maintenance|T111AAA|Maintainance|90000|'],
)
check('the calculator gives the amount of the fuel', readRows(['Truck no T 111 AAA', 'He need fuel 100L at Aman'], ['Tarehe 7 mafuta ayo'], ['409,700']), [
  '2026-12-07|Fuel|T111AAA|Fuel|409700|100',
])
check('two trucks share one calculator', readRows(['160,880'], ['Truck no T 111 AAA and T222BBB each truck need extra fuel of 20L'], ['Tarehe 28']), [
  '2026-12-28|Extra Fuel|T111AAA|Fuel|80440|20',
  '2026-12-28|Extra Fuel|T222BBB|Fuel|80440|20',
])
check('the bank gives the amount, and the day is not taken for litres', readRows(
  ['Muamala umefanikiwa TZS68918 VODACOM', 'Risiti:003-1a 2026-12-19 09:36:47'],
  ['Hii tarehe 19 L 17 extra fuel truck no t 111 AAA'],
), ['2026-12-19|Extra Fuel|T111AAA|Fuel|68918|17'])
check('a reply that shows the request again is not a new request', readRows(
  ['Truck no T 111 AAA we need labor', 'charge for wire maintanance tsh', '40,000/= 1320'],
  ['Papa', 'Truck no T 111 AAA we need labor charge for wire maintanance tsh 40,000/='],
  ['Tarehe 27'],
), ['2026-12-27|Labour Charge for Wire Maintenance|T111AAA|Maintainance|40000|'])

const salaries = read(chat(extraTrip, ['Tarehe 30'], ['Drivers salary 400,000/=', '1.Asha Ali', '2.Musa Said'], ['Tarehe 15/12/2026', 'Supervisor/Manager salary 500,000/=']), {
  knownDrivers: driversFromDocuments([{ rows: [row({ a: 'Extra Mileage (Musa)', b: 'T333CCC' })] }]),
}).entries
check('every driver gets a salary row, with the usual truck', salaries.map(short), [
  '2026-12-15|Supervisor/Manager Salary|Nil|Salary|500000|',
  '2026-12-30|Extra Mileage (Asha)|T222BBB|Mileage|90000|',
  '2026-12-30|Driver Salary (Asha)|T222BBB|Salary|400000|',
  '2026-12-30|Driver Salary (Musa)|T333CCC|Salary|400000|',
])
check('and what was filled in by the app is pointed out', salaries[3].checks.length, 2)

const noAmount = read(chat(['Truck no T 111 AAA', 'Police offence'], ['Tarehe 19'])).entries[0]
check('an amount that is not there stays empty, and is pointed out', [noAmount.amount, noAmount.checks.length], ['', 1])
const cutPicture = onPicture([extraTrip, ['Tarehe 28']])
cutPicture.lines[3].bottom = cutPicture.lines[3].top + 8
const cutDate = readExpenses(groupIntoMessages(cutPicture.lines, cutPicture.lines[3].bottom + 2, 0), { takenAt: new Date(2026, 11, 31) }).entries[0]
check('a day that is cut through is not guessed', [cutDate.date, cutDate.checks.length], ['', 1])
check('a message without a known purpose is pointed out', read(chat(['Truck no T 111 AAA', 'something 5,000/='], ['Tarehe 2'])).entries[0].checks.length, 1)
check('an amount that is not a request is listed, not lost', read(chat(['Asante 5,000/='])).unused.length, 1)
check('early in January, "Tarehe 28" is about December', readExpenses(chat(extraTrip, ['Tarehe 28']), { takenAt: new Date(2027, 0, 3) }).entries[0].date, '2026-12-28')
check('two screenshots that overlap give every message once', read(
  joinPictures([chat(trip, ['Tarehe 3 12:59'], extraTrip), chat(['Tarehe 3 12:59'], extraTrip, ['Tarehe 7'])]),
).entries.map((entry) => entry.date), ['2026-12-03', '2026-12-07'])

const receipt = (...amounts) => [['Forwarded'], ['ALBINA', 'Sender M - 55251'], ['Recipient GROUP LIMITED'], [`Amount TZS ${amounts[0]}`], ['Charges FREE'], [`Total Amount TZS ${amounts[1]}`], ['Selcom Receipt 1VERP']]
const fuel = ['Truck no T 111 AAA', 'Driver name Juma', 'He need fuel at Boma 60L']
check('a payment receipt gives the amount', readRows(fuel, ['Nov 17'], ...receipt('254,100', '254,100')), ['2026-11-17|Fuel (Juma)|T111AAA|Fuel|254100|60'])
const misread = read(chat(fuel, ['Nov 17'], ...receipt('254,500', '254,000'))).entries
check('a receipt that was read in two ways is not used', [misread.length, misread[0].amount, misread[0].checks.length], [1, '', 2])
check('what is paid can be in the middle of a line', readRows(['Truck no 222 BBB', 'Driver name Asha', 'He need extra mileage of 4 days 120,000/= pay him three days 90,000/='], ['Tarehe 9 hii'])[0].split('|')[4], '90000')
check('who pays the police is not what is paid to the driver', readRows(['Truck no 222 BBB', 'He need to pay police 30,000/= and parking 10,000/=', 'Total 40,000/='], ['Tarehe 9'])[0].split('|')[4], '40000')
check('two salaries with their own dates in one message', readRows(['Truck no T 111 AAA', 'Driver name Juma', 'He need extra mileage of 1 day 30,000/='], ['Nov 2'],
  ['Kuna tarehe 16/11/', 'Manager/ supervisor salary 500,000/=', '30//11', 'Drivers salary', '1. Juma Ali 400,000/=', '2. Asha Ali 350,000/=']), [
  '2026-11-02|Extra Mileage (Juma)|T111AAA|Mileage|30000|',
  '2026-11-16|Supervisor/Manager Salary|Nil|Salary|500000|',
  '2026-11-30|Driver Salary (Juma)|T111AAA|Salary|400000|',
  '2026-11-30|Driver Salary (Asha)||Salary|350000|',
])
check('a later message can correct the truck', readRows(['Truck no T 111 AAA', 'Fuel tank maintanance tsh 80,000/='], ['Nov 29 truck no ni 222 BBB']), ['2026-11-29|Fuel Tank Maintenance|T222BBB|Maintainance|80000|'])
check('a mistyped truck becomes the known one, but another number never does', [
  ...readRows(['Truck no T706EQQ', 'extra mileage 90,000/='], ['Nov 2'], ['Truck no T706EQQ', 'extra mileage 60,000/='], ['Nov 3'], ['Truck no T706EEQ', 'extra mileage 30,000/='], ['Truck no T707EQQ', 'extra mileage 20,000/='], ['Nov 4']),
].map((line) => line.split('|')[2]), ['T706EQQ', 'T706EQQ', 'T706EQQ', 'T707EQQ'])
const clock = groupIntoMessages([['Nov 29', 10], ['16:03', 24], ['Extra fuel 20L', 46]].map(([text, top]) => ({ text, top, bottom: top + 12 })), 400, 0)
check('a clock time does not glue two messages together', clock.map((message) => message.lines), [['Nov 29'], ['Extra fuel 20L']])
check('the same request on another day is a new row', readRows(extraTrip, ['Tarehe 11'], extraTrip, ['Tarehe 16']).length, 2)

section('19. New documents out of the transport reports')
{
  const { buildTableFromLines, groupIntoLines } = await import('../src/pdf/importTable.ts')
  const { calculateSubtotals, calculateTotals: addUp, calculateGroups: group, grandTotalLine } = await import('../src/utils/totals.ts')
  const trips = await import('../src/utils/tripReports.ts')

  // A drawn table: two trips share one name, written in the middle of them.
  const word = (str, x, y) => ({ page: 1, str, x, y, end: x + str.length * 5, height: 10 })
  const words = [
    word('DRIVER', 0, 200), word('DESCRIPTION', 100, 200), word('NUMBER OF TRIP', 300, 200),
    word('ASHA ALI', 0, 180), word('Transport of Maize From Iringa', 100, 180), word('3', 340, 180),
    word('Transport of Spirit To Dodoma', 100, 160), word('7', 340, 160),
    word('MUSA SAID', 0, 150),
    word('Trip to Arusha', 100, 140), word('1', 340, 140),
    word('TOTAL', 0, 110), word('11', 340, 110),
  ]
  const rule = (y, start, end) => ({ page: 1, y, start, end })
  const rules = [rule(195, 0, 400), rule(173, 0, 400), rule(153, 100, 400), rule(132, 0, 400)]
  check('a name written between its two trips goes on the first of them', buildTableFromLines(groupIntoLines(words), rules).rows, [
    ['ASHA ALI', 'Transport of Maize From Iringa', '3'],
    ['MUSA SAID', 'Transport of Spirit To Dodoma', '7'],
    ['', 'Trip to Arusha', '1'],
  ])
  check('without drawn borders nothing is moved', buildTableFromLines(groupIntoLines(words)).rows.length, 4)

  const columns = ['SN', 'DRIVER NAME', 'TRUCK NUMBER', 'DESCRIPTION', 'NUMBER OF TRIP']
  const report = (title, rows) => ({ title, columns, rows })
  const read = (rows) => trips.readTrips(report('', rows)).trips
  const august = read([
    ['1', 'ASHA ALI', 'T111 AAA', 'Transporting Molasses From Kagera,', '4'],
    ['2', 'MUSA SAID', 'T222 BBB', 'Transporting Spirit From Moshi To Dar', '5'],
    ['', '', '', 'Transporting Kiwingu From Mwanga to Mwanza', '1'],
    ['', 'TOTAL', '', '', '10'],
  ])
  const september = read([
    ['1', 'ASHA ALI', 'T111 AAA', 'Transport of Molasses From Kagera', '1'],
    ['', '', '', 'Tranport of Maize From Njombe', '3'],
    ['2', 'MUSA SAID', 'T222 BBB', 'Trip to Dar es Salaam', '6'],
    ['3', 'JUMA AND ASHA ALI', 'T333 CCC', 'Transport of Maize From Njombe', '2'],
    ['4', 'JUMA', 'T333 CCC', "Rescure Musa's Cargo ( T222 BBB )", '1'],
  ])
  check('an empty name is the driver above, and the total line is no trip', august.map((t) => `${t.driver}|${t.cargo}|${t.trips}`), [
    'ASHA ALI|Molasses|4', 'MUSA SAID|Spirit|5', 'MUSA SAID|Kiwingu|1',
  ])
  check('a cargo is only named when it is written', september.map((t) => t.cargo), ['Molasses', 'Maize', '', 'Maize', ''])
  check('a name on a row of its own is refused, not guessed', 'problem' in trips.readTrips(report('', [['', '', '', 'Trip to Arusha', '2'], ['1', 'ASHA ALI', '', '', '']])), true)
  check('other documents are not transport reports', trips.isTransportReport(['Date', 'Truck', 'Amount']), false)

  check('the month comes from the title', [
    trips.monthOfTitle('TRANSPORT REPORT FOR AUGUST – ABC LTD.', new Date(2026, 11, 31)),
    trips.monthOfTitle('TRANSPORT REPORT FOR DECEMBER – ABC LTD.', new Date(2027, 0, 4)),
    trips.monthOfTitle('TRANSPORT REPORT FOR MAY 2025', new Date(2026, 11, 31)),
    trips.monthOfTitle('TRANSPORT REPORT', new Date(2026, 11, 31)),
  ], ['2026-08', '2026-12', '2025-05', ''])
  check('two versions of a month are compared', trips.differences(august, august.map((t) => (t.cargo === 'Spirit' ? { ...t, trips: 4 } : t))), [
    'MUSA SAID, Transporting Spirit From Moshi To Dar: 5 or 4',
  ])

  const months = [
    { month: '2026-09', title: 'TRANSPORT REPORT FOR SEPTEMBER – ABC LTD.', trips: september },
    { month: '2026-08', title: 'TRANSPORT REPORT FOR AUGUST – ABC LTD.', trips: august },
  ]
  const cells = (document) => document.rows.map((r) => document.columns.map((c) => r.values[c.id]).join('|'))
  const cargo = trips.makeCargoReport(months, ['Maize', 'Molasses', 'Spirit'])
  check('trips per driver, month and cargo', cells(cargo), [
    'August 2026|1|ASHA ALI|T111 AAA||4|',
    'August 2026|2|MUSA SAID|T222 BBB|||5',
    'September 2026|1|ASHA ALI|T111 AAA|3|1|',
    'September 2026|2|JUMA AND ASHA ALI|T333 CCC|2||',
  ])
  check('the title says what and when', cargo.title, 'MAIZE, MOLASSES AND SPIRIT TRIPS FROM AUGUST TO SEPTEMBER 2026 – ABC LTD.')
  const parts = [...calculateSubtotals(cargo.columns, cargo.rows)].map(([at, part]) => [at, part.label, ...cargo.columns.slice(4).map((c) => part.totals.perColumn[c.id] ?? 0)])
  check('every month has its own total', parts, [[1, 'TOTAL FOR AUGUST 2026', 0, 4, 5], [3, 'TOTAL FOR SEPTEMBER 2026', 5, 1, 0]])
  check('and the last line adds up all the months', grandTotalLine(cargo.columns, cargo.settings, addUp(cargo.columns, cargo.rows)), { label: 'TOTAL TRIPS', value: 15 })
  const chosen = trips.withChosenCargo(months, { [trips.unnamedKey(september[2])]: 'Spirit' })
  check('a cargo chosen by the person is counted', trips.listCargo(chosen).find((c) => c.cargo === 'Spirit').trips, 11)

  check('two names in one box are two drivers', trips.listDrivers(months), ['ASHA ALI', 'JUMA', 'MUSA SAID'])
  check('one driver, every trip, also the shared ones', cells(trips.makeDriverReport(months, 'ASHA ALI')), [
    'August 2026|T111 AAA|Transporting Molasses From Kagera|4',
    'September 2026|T111 AAA|Transport of Molasses From Kagera|1',
    'September 2026|T111 AAA|Tranport of Maize From Njombe|3',
    'September 2026|T333 CCC|Transport of Maize From Njombe (JUMA AND ASHA ALI)|2',
  ])

  check('the place a trip went to is read from the description', [
    'Transporting Spirit From Moshi To Daressalaam', 'Trip to Dar es Salaam', 'Transport of Spirit To Daresalaam', 'Trip to DAR',
    'Transport of Maize From Njombe', 'Transporting Kiwingu From Mwanga to Mwanza', 'Transport of Rice From Mwanga',
    'trip to NAIROBI (2 days)', 'Trip to Dodoma and Singida', 'Trip to Darfur', "Rescure Musa's Cargo ( T222 BBB )",
  ].map((text) => trips.placesOf(text).join('+')), [
    'Dar es Salaam', 'Dar es Salaam', 'Dar es Salaam', 'Dar es Salaam', 'Njombe', 'Mwanza', 'Mwanga', 'Nairobi', 'Dodoma+Singida', 'Darfur', '',
  ])
  check('every place is listed, with the trips of all or of one driver', [trips.listPlaces(months), trips.listPlaces(months, 'JUMA')].map((list) => list.map((p) => `${p.place} ${p.trips}`).join(', ')), [
    'Dar es Salaam 11, Kagera 5, Njombe 5, Mwanza 1', 'Njombe 2, Dar es Salaam 0, Kagera 0, Mwanza 0',
  ])
  const toDar = trips.makeCargoReport(months, ['Spirit', trips.OTHER_CARGO], ['Dar es Salaam'])
  check('cargo trips to one place only, also when the cargo is not written', cells(toDar), [
    'August 2026|1|MUSA SAID|T222 BBB|Dar es Salaam|5|',
    'September 2026|1|MUSA SAID|T222 BBB|Dar es Salaam||6',
  ])
  check('and the title names the place', toDar.title, 'SPIRIT AND OTHER TRIPS TO DAR ES SALAAM FROM AUGUST TO SEPTEMBER 2026 – ABC LTD.')
  check('two places give a line each', cells(trips.makeCargoReport(months, ['Maize', 'Molasses'], ['Njombe', 'Kagera'])).filter((line) => line.includes('ASHA ALI|T111')).map((line) => line.split('|').slice(4).join('|')), ['Kagera||4', 'Kagera||1', 'Njombe|3|'])
  const musaMwanza = trips.makeDriverReport(months, 'MUSA SAID', ['Mwanza'])
  check('one driver to one place', [musaMwanza.title, ...cells(musaMwanza)], [
    'TRANSPORT REPORT FOR MUSA SAID, TRIPS TO MWANZA, AUGUST TO SEPTEMBER 2026 – ABC LTD.',
    'August 2026|T222 BBB|Transporting Kiwingu From Mwanga to Mwanza|1',
  ])
  check('one month is written as one month', trips.makeCargoReport(months.slice(1), [trips.OTHER_CARGO], ['Mwanza']).title, 'TRIPS TO MWANZA IN AUGUST 2026 – ABC LTD.')

  const kept = normaliseDocument(JSON.parse(JSON.stringify(cargo)))
  check('the totals are still there after saving and opening', [kept.columns[0].subtotal, kept.settings.grandTotalLabel], [true, 'TOTAL TRIPS'])
  const oneTruck = [col('Month', 'text', { subtotal: true }), col('Truck', 'text'), col('Trips', 'quantity')]
  const sameTruck = ['May', 'May', 'June'].map((month) => row({ month, truck: 'T111 AAA', trips: '1' }))
  check('a stretched cell stops at a total', group(oneTruck, sameTruck).map((info) => info.truck), [2, 1, 1])
}

section('20. A transport report out of a message')
{
  const m = await import('../src/utils/tripMessages.ts')
  const { readTrips, tableOfDocument } = await import('../src/utils/tripReports.ts')
  const writtenAt = new Date(2027, 0, 1)
  const trip = (driver, truck, description, trips) => ({ driver, truck, description, cargo: '', trips })
  const fleet = m.learnFleet([
    { month: '2026-10', title: 'TRANSPORT REPORT FOR OCTOBER – ABC LTD.', trips: [trip('OLD DRIVER', 'T111 AAA', 'Trip to Arusha', 9), trip('SALMA', 'T444 DDD', 'Trip to Arusha', 1)] },
    { month: '2026-11', title: 'TRANSPORT REPORT FOR NOVEMBER – ABC LTD.', trips: [
      trip('ASHA ALI', 'T111 AAA', 'Transport of Maize From Njombe', 3), trip('MUSA SAID', 'T222 BBB', 'Trip to Dodoma', 1), trip('JUMA AND OMARI', 'T333 CCC', 'Transport of Maize From Njombe', 2),
    ] },
  ])
  check('the newest report says who drives a truck', fleet.trucks.map((t) => `${t.truck} ${t.driver}`), ['T111 AAA ASHA ALI', 'T222 BBB MUSA SAID', 'T333 CCC JUMA AND OMARI', 'T444 DDD SALMA'])
  check('and what most trips were', [fleet.usual, fleet.company], ['Transport of Maize From Njombe', ' – ABC LTD.'])

  const read = (text, known = fleet) => m.readTripMessages([text.split('\n')], { writtenAt, fleet: known })
  const lines = (reading) => reading.rows.map((r) => `${r.truck}|${r.description}|${r.trips}`)
  const message = (total) => `Number of trip for december\n1. Truck no T 111 AAA\nthree trips\n2.Truck no T 222 BBB\na) One trip to dodoma\nb)Two trip to Nairob\nc) Six trips to dsm\nTotal 9 trips\n3 .Truck no T 333 CCC\nTwo trips\nTotal trips ${total}`
  const good = read(message(14))
  check('a list with one line for each destination', lines(good), ['T111 AAA||3', 'T222 BBB|Trip to Dodoma|1', 'T222 BBB|Trip to Nairobi|2', 'T222 BBB|Trip to Dar es Salaam|6', 'T333 CCC||2'])
  check('the month, in the right year', good.month, '2026-12')
  check('the drivers are filled in, and a shared truck is asked about', good.rows.map((r) => [r.driver, r.checks.length]), [['ASHA ALI', 0], ['MUSA SAID', 0], ['MUSA SAID', 1], ['MUSA SAID', 0], ['JUMA AND OMARI', 1]])
  check('totals that are right say nothing', m.compareTotals(good.rows, good.written), [])
  check('a wrong total is noticed', m.compareTotals(good.rows, read(message(12)).written), ['The message says 12 trips in total, but the trucks together made 14.'])
  const wrongTruck = read('1. T111AAA\n2 trips to Moshi\n1 trip to Tanga\nTotal 4 trips\n2. T222BBB\n5 trips\nTotal trips 8')
  check('a wrong total of one truck is noticed too', m.compareTotals(wrongTruck.rows, wrongTruck.written), ['T111 AAA: the message says 4 in total, but its trips add up to 3.'])
  const single = read('T111AAA 3 trips\nT222BBB 2 trips\nTotal 5')
  check('a last total is for all when that is what it is', [single.written.all, m.compareTotals(single.rows, single.written)], [5, []])
  check('a skipped number and a forgotten truck', [read('1. T111AAA\n2 trips\n3. T222BBB\n1 trip').problems.length, m.missingTrucks(single.rows, fleet)], [1, ['T333 CCC']])
  check('a truck that is there twice', m.repeatedTrucks(read('T111AAA 3 trips\nT222BBB 2 trips\nT111AAA 1 trip').rows).length, 1)
  check('a number that cannot be read stays empty', read('T111AAA\nthee trips to Moshi\nT222BBB\n2 trips').rows[0].trips, '')
  check('a truck without trips is not dropped', read('1. T111AAA\n2. T222BBB\n2 trips').rows.map((r) => r.trips), ['', '2'])
  check('an unknown truck is pointed out', read('T112AAA 3 trips').rows[0].checks, ['T112 AAA is not in your earlier reports. Is it T111 AAA?'])
  check('many ways to write the same', lines(read('[31/12, 10:22] Ali: Gari T 111 AAA - 3 trips of maize from njombe\nsafari 2 to Mwanza\nT222 BBB: 1 trip to dodoma, 2 trips to Arusha and 4 trips of spirit to dar\nT333 CCC\nsafari tatu kwenda Mwanga\nT444DDD\n2')), [
    'T111 AAA|Transport of Maize From Njombe|3', 'T111 AAA|Trip to Mwanza|2', 'T222 BBB|Trip to Dodoma|1', 'T222 BBB|Trip to Arusha|2', 'T222 BBB|Transport of Spirit To Dar es Salaam|4', 'T333 CCC|Trip to Mwanga|3', 'T444 DDD||2',
  ])
  check('the cargo can be written in later', ['Trip to Dodoma', 'Trip from Mwanga', ''].map((text) => m.withCargo(text, 'Spirit')), ['Transport of Spirit To Dodoma', 'Transport of Spirit From Mwanga', 'Transport of Spirit'])

  const ask = (truck, what = 'He need mileage for trip to Njombe for Maize 6 days and fees') => [`Truck no ${truck}`, 'Driver name Juma', what]
  const asked = m.readTripMessages([ask('T 111 AAA'), ask('T 222 BBB'), ask('T 111 AAA'), ['Nov 2'], ask('T 111 AAA', 'He need extra mileage of 3 days for trip'), ['Nov 9'], ask('T 111 AAA'), ['Nov 21']], { writtenAt, fleet })
  check('without a list, the requests for mileage are counted', [asked.from, asked.month, ...lines(asked)], ['requests', '2026-11', 'T111 AAA|Transport of Maize From Njombe|2', 'T222 BBB|Transport of Maize From Njombe|1'])
  check('and it says that this can miss trips', asked.problems.length, 1)

  const made = m.makeTransportReport(m.reportTitle('2026-12', fleet.company), good.rows.map((r) => ({ ...r, description: r.description || fleet.usual })))
  check('the finished report', [made.title, ...made.rows.map((r) => made.columns.map((c) => r.values[c.id]).join('|'))], [
    'TRANSPORT REPORT FOR DECEMBER 2026 – ABC LTD.',
    '1|ASHA ALI|T111 AAA|Transport of Maize From Njombe|3',
    '2|MUSA SAID|T222 BBB|Trip to Dodoma|1',
    '2|MUSA SAID|T222 BBB|Trip to Nairobi|2',
    '2|MUSA SAID|T222 BBB|Trip to Dar es Salaam|6',
    '3|JUMA AND OMARI|T333 CCC|Transport of Maize From Njombe|2',
  ])
  check('it can be used for the other reports', readTrips(tableOfDocument(made)).trips.reduce((sum, t) => sum + t.trips, 0), 14)
  const sameWords = [['1', 'Maize'], ['2', 'Maize'], ['2', 'Maize']].map(([sn, description]) => row({ sn, description }))
  check('a cell is not stretched into the next number', calculateGroups([col('SN', 'text'), col('Description', 'text')], sameWords).map((info) => info.description), [1, 2, 1])
}

section('21. A drivers list out of screenshots')
{
  const { readDrivers, findPhone } = await import('../src/screenshot/readDrivers.ts')
  const message = (lines, doubtful = []) => ({ lines, doubtful, picture: 0, top: 0, bottom: 10, cut: false })
  const list = (...messages) => readDrivers(messages.map((lines) => message(lines)))
  const cells = (entries) => entries.map((e) => `${e.truck}|${e.driver}|${e.phone}|${e.checks.length}`)
  check('phone numbers in many forms', ['Phone no.0700 000 001', 'Phone.0700 000001', 'no.070 000 0001', '+255700 000 001', '190,000/=', '68088166', '0700 000 00'].map(findPhone), ['0700 000 001', '0700 000 001', '0700 000 001', '0700 000 001', '', '', ''])
  const juma = ['Truck no T 111 AAA', 'Driver name Juma', 'Phone no.0700 000 001', 'He need mileage 90,000/=']
  check('a driver is listed once, with the fullest name', cells(list(juma, juma, ['Drivers salary 400,000/=', '1.Juma Ali', 'phone no. 0700 000 001', '2.Asha Omari', 'Phone 0700 000 002'])), ['T111AAA|Juma Ali|0700 000 001|0', '|Asha Omari|0700 000 002|1'])
  for (const [how, lines] of [
    ['pay to, with the name behind it', ['Pay to. 0700 000 009 Neema Said']],
    ['send money to, on the line above', ['Send money to Neema', 'Phone no.0700 000 009']],
    ['a name on the line below', ['Phone no.0700 000 009', 'Name neema said']],
  ]) {
    const [entry] = list(['Truck no T 111 AAA', 'Driver name Juma', ...lines])
    check(`a number of somebody else is not used: ${how}`, [entry.phone, entry.checks[0].includes('0700 000 009 (Neema')], ['', true])
  }
  check('the name of the driver himself below the number is fine', list(['Truck no T 111 AAA', 'Driver name Juma', 'Phone no.0700 000 001', 'Name Juma Ally'])[0].phone, '0700 000 001')
  check('the number seen most is used, and the other one is named', cells(list(juma, juma, ['Truck no T 111 AAA', 'Driver name Juma', 'Phone no.0700 000 005'])), ['T111AAA|Juma|0700 000 001|1'])
  check('a corrected truck', cells(list(juma, ['Nov 29 truck no ni 222 BBB'])), ['T222BBB|Juma|0700 000 001|0'])
  check('two drivers with one first name stay apart', list(['1. T111AAA Juma Ali 0700 000 001', '2. T222BBB Juma Hassan 0700 000 002']).length, 2)
  check('a plain list', cells(list(['Truck number Driver name Phone number', 'T 111 AAA JUMA ALI 0700 000 001', '2. ASHA OMARI T222 BBB 0700 000 002'], ['Truck no T 333 CCC', 'Musa Said', '0700 000 003'])), ['T111AAA|JUMA ALI|0700 000 001|0', 'T222BBB|ASHA OMARI|0700 000 002|0', 'T333CCC|Musa Said|0700 000 003|0'])
  check('a request without a driver is not a driver', list(['Truck no T 111 AAA', 'We need to pay some expenses', 'Phone no 0700 000 009', 'Neema Said']), [])
  const { hasTotals } = await import('../src/utils/totals.ts')
  check('a list without numbers has no totals', [hasTotals([col('Driver', 'text')]), hasTotals([col('Driver', 'text'), col('Trips', 'quantity')])], [false, true])
  const saved = { columns: [{ id: 'a', name: 'Truck Number' }, { id: 'b', name: 'Driver Name' }, { id: 'c', name: 'Phone Number' }], rows: [row({ a: 'T222 BBB', b: 'ASHA OMARI', c: '' })] }
  check('a saved drivers list tells the truck', readDrivers([message(['Drivers salary', '1. Asha Omari', 'Phone 0700 000 002'])], { knownDrivers: driversFromDocuments([saved]) })[0].truck, 'T222 BBB')
}

console.log(`\n${passed} checks passed, ${failed} failed.`)
if (failed > 0) process.exit(1)
