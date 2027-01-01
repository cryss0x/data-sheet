/**
 * screenshot/readScreenshots.ts
 * -----------------------------
 * Finding the words on pictures, right here on this computer.
 *
 * The reader (Tesseract) and its letter shapes are part of the app's own files,
 * so nothing is sent anywhere. They are about 7 MB, and are only fetched when
 * screenshots are read for the first time.
 */

import type { Line, PSM, Worker } from 'tesseract.js'
import { groupIntoMessages, joinPictures } from './chatMessages'
import type { ChatMessage, ScreenLine } from './chatMessages'

/** Numbers the reader is less sure of than this are pointed out to the person. */
const SURE = 60

async function startReader(): Promise<Worker> {
  const [{ createWorker, OEM }, worker, core, letters] = await Promise.all([
    import('tesseract.js'),
    import('tesseract.js/dist/worker.min.js?url'),
    import('tesseract.js-core/tesseract-core-simd-lstm.wasm.js?url'),
    import('@tesseract.js-data/eng/4.0.0_best_int/eng.traineddata.gz?url'),
  ])
  const absolute = (path: string) => new URL(path, window.location.href).href
  // Every address is one of the app's own files. Left out, the reader would
  // fetch these parts from another website.
  return new Promise<Worker>((resolve, reject) => {
    createWorker('eng', OEM.LSTM_ONLY, {
      workerPath: absolute(worker.default),
      corePath: absolute(core.default),
      langPath: absolute(letters.default).replace(/\/[^/]*$/, ''),
      workerBlobURL: false,
      cacheMethod: 'none',
      // Without this, a reader that cannot start would never say so.
      errorHandler: (problem: unknown) => reject(new Error(String(problem))),
    }).then(resolve, reject)
  })
}

/**
 * Makes a picture easy to read: bigger when it is small, in shades of grey, and
 * dark letters on a light background even when the chat is in dark mode.
 */
async function preparePicture(file: File): Promise<{ canvas: HTMLCanvasElement; scale: number; height: number }> {
  const picture = await createImageBitmap(file)
  const { width, height } = picture
  const scale = Math.min(3, Math.max(1, Math.round(2100 / width)))
  const canvas = document.createElement('canvas')
  canvas.width = width * scale
  canvas.height = height * scale
  const context = canvas.getContext('2d', { willReadFrequently: true })
  if (!context) throw new Error('This browser cannot open pictures.')
  context.fillStyle = '#fff'
  context.fillRect(0, 0, canvas.width, canvas.height)
  context.imageSmoothingQuality = 'high'
  context.drawImage(picture, 0, 0, canvas.width, canvas.height)
  picture.close()

  const image = context.getImageData(0, 0, canvas.width, canvas.height)
  const { data } = image
  let sum = 0
  // Pale green letters on white, as on a payment receipt, nearly disappear in
  // grey. Their darkest colour (here red or blue) still stands out.
  const darkest = new Uint8ClampedArray(data.length / 4)
  for (let at = 0; at < data.length; at += 4) {
    darkest[at / 4] = Math.min(data[at], data[at + 1], data[at + 2])
    const grey = data[at] * 0.299 + data[at + 1] * 0.587 + data[at + 2] * 0.114
    data[at] = grey
    sum += grey
  }
  const dark = sum / (data.length / 4) < 110
  for (let at = 0; at < data.length; at += 4) {
    const grey = dark ? 255 - data[at] : darkest[at / 4]
    data[at] = grey
    data[at + 1] = grey
    data[at + 2] = grey
  }
  context.putImageData(image, 0, 0)
  return { canvas, scale, height }
}

interface Block {
  left: number
  top: number
  right: number
  bottom: number
}

/**
 * Finds dark blocks on a light picture, such as a photo of a calculator. The
 * reader skips light numbers on a dark background, so they are read apart.
 */
function findDarkBlocks(canvas: HTMLCanvasElement, scale: number): Block[] {
  const context = canvas.getContext('2d', { willReadFrequently: true })
  if (!context) return []
  const { data, width } = context.getImageData(0, 0, canvas.width, canvas.height)
  const size = 8 * scale // one square of the grid that is laid over the picture
  const across = Math.floor(canvas.width / size)
  const down = Math.floor(canvas.height / size)
  const isDark = (column: number, row: number) => {
    let sum = 0
    for (let y = 1; y < 8; y += 2) {
      for (let x = 1; x < 8; x += 2) sum += data[((row * 8 + y) * scale * width + (column * 8 + x) * scale) * 4]
    }
    return sum / 16 < 90
  }
  const dark = Array.from({ length: across * down }, (_, at) => isDark(at % across, Math.floor(at / across)))

  // Dark squares that touch each other are one block.
  const blocks: Block[] = []
  for (let start = 0; start < dark.length; start += 1) {
    if (!dark[start]) continue
    dark[start] = false
    const queue = [start]
    const block = { left: across, top: down, right: 0, bottom: 0 }
    for (let at = queue.pop(); at !== undefined; at = queue.pop()) {
      const column = at % across
      const row = Math.floor(at / across)
      block.left = Math.min(block.left, column)
      block.right = Math.max(block.right, column + 1)
      block.top = Math.min(block.top, row)
      block.bottom = Math.max(block.bottom, row + 1)
      for (const [x, y] of [[column - 1, row], [column + 1, row], [column, row - 1], [column, row + 1]]) {
        const next = y * across + x
        if (x < 0 || y < 0 || x >= across || y >= down || !dark[next]) continue
        dark[next] = false
        queue.push(next)
      }
    }
    // Smaller than a thumb is an icon, not a picture.
    if (block.right - block.left >= 12 && block.bottom - block.top >= 8) {
      blocks.push({ left: block.left * size, top: block.top * size, right: block.right * size, bottom: block.bottom * size })
    }
  }
  return blocks
}

/** The big number on a dark block: the answer of the calculator. */
async function readDarkBlock(reader: Worker, canvas: HTMLCanvasElement, block: Block): Promise<Line | null> {
  const piece = document.createElement('canvas')
  piece.width = block.right - block.left
  piece.height = block.bottom - block.top
  const context = piece.getContext('2d', { willReadFrequently: true })
  if (!context) return null
  context.drawImage(canvas, -block.left, -block.top)
  const image = context.getImageData(0, 0, piece.width, piece.height)
  for (let at = 0; at < image.data.length; at += 1) if (at % 4 !== 3) image.data[at] = 255 - image.data[at]
  context.putImageData(image, 0, 0)

  const numbers = (await findLines(reader, piece, '11')).filter((line) => /^\D{0,3}\d{1,3}(,\d{3})+\D{0,3}$/.test(line.text.trim()))
  const biggest = numbers.sort((a, b) => b.bbox.y1 - b.bbox.y0 - (a.bbox.y1 - a.bbox.y0))[0]
  if (!biggest) return null
  const { x0, y0, x1, y1 } = biggest.bbox
  return { ...biggest, bbox: { x0: x0 + block.left, x1: x1 + block.left, y0: y0 + block.top, y1: y1 + block.top } }
}

/** `mode` is how the reader looks at the picture: "3" as a page, "6" as one block, "11" as loose words. */
async function findLines(reader: Worker, canvas: HTMLCanvasElement, mode: '3' | '6' | '11'): Promise<Line[]> {
  await reader.setParameters({ tessedit_pageseg_mode: mode as PSM, user_defined_dpi: '300' })
  const { data } = await reader.recognize(canvas, {}, { text: false, blocks: true })
  return (data.blocks ?? []).flatMap((block) => block.paragraphs.flatMap((paragraph) => paragraph.lines))
}

/**
 * Reads the amount of a payment receipt once more, much larger: its letters are
 * so small and thin that numbers go missing at the normal size.
 */
async function readReceiptAmount(reader: Worker, canvas: HTMLCanvasElement, line: Line, scale: number): Promise<string> {
  const { x0, y0, y1 } = line.bbox
  const edge = 5 * scale
  const top = Math.max(0, y0 - edge)
  const height = Math.min(canvas.height, y1 + edge) - top
  const left = Math.max(0, x0 - edge)
  const width = Math.min(canvas.width - left, 250 * scale)
  const larger = 4 / scale
  const piece = document.createElement('canvas')
  piece.width = width * larger
  piece.height = height * larger
  const context = piece.getContext('2d')
  if (!context) return line.text
  context.imageSmoothingQuality = 'high'
  context.drawImage(canvas, left, top, width, height, 0, 0, piece.width, piece.height)
  const text = (await findLines(reader, piece, '6')).map((found) => found.text.trim()).join(' ')
  // "TZS 129,270" is often seen as "T25129,270".
  const tidy = text.replace(/\bT[Z2][S5]\s?(?=\d{1,3}[,.]\d)/, 'TZS ')
  return /^(total )?amount\b.*\d/i.test(tidy) ? tidy : line.text
}

async function readPicture(reader: Worker, file: File, picture: number): Promise<ChatMessage[]> {
  const { canvas, scale, height } = await preparePicture(file)
  const blocks = findDarkBlocks(canvas, scale)
  const inBlock = ({ bbox }: Line) => {
    const x = (bbox.x0 + bbox.x1) / 2
    const y = (bbox.y0 + bbox.y1) / 2
    return blocks.some((block) => x > block.left && x < block.right && y > block.top && y < block.bottom)
  }
  const found = (await findLines(reader, canvas, '3')).filter((line) => !inBlock(line))
  for (const block of blocks) {
    const number = await readDarkBlock(reader, canvas, block)
    if (number) found.push(number)
  }
  for (const line of found) {
    if (/^\W*(total\s+)?amount\b/i.test(line.text)) line.text = await readReceiptAmount(reader, canvas, line, scale)
  }
  const lines: ScreenLine[] = found.map((line) => ({
    text: line.text,
    top: line.bbox.y0 / scale,
    bottom: line.bbox.y1 / scale,
    doubtful: line.words.filter((word) => word.confidence < SURE && /\d{3}/.test(word.text)).map((word) => word.text),
  }))
  return groupIntoMessages(lines, height, picture)
}

/**
 * Reads all the pictures and gives back their messages, in the order of the
 * pictures. `stopped` is looked at between two pictures, so closing the window
 * really stops the work.
 */
export async function readScreenshots(
  files: File[],
  onProgress: (done: number) => void,
  stopped: () => boolean,
): Promise<ChatMessage[]> {
  const found: ChatMessage[][] = files.map(() => [])
  let next = 0
  let done = 0
  // Two pictures at a time is quicker, on a computer that can carry it.
  const readers = files.length > 2 && (navigator.hardwareConcurrency ?? 1) >= 4 ? 2 : 1
  await Promise.all(
    Array.from({ length: readers }, async () => {
      const reader = await startReader()
      try {
        while (next < files.length && !stopped()) {
          const index = next
          next += 1
          found[index] = await readPicture(reader, files[index], index)
          done += 1
          onProgress(done)
        }
      } finally {
        await reader.terminate()
      }
    }),
  )
  return joinPictures(found)
}
