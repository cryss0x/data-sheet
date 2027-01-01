/**
 * screenshot/chatMessages.ts
 * --------------------------
 * Turning the lines of words found on chat screenshots into messages.
 *
 * The lines of one message sit close together, and there is a clear gap before
 * the next message. That gap is used to tell them apart, because the small grey
 * clock times beside the messages are too faint to be read reliably.
 *
 * This file never touches a picture itself, only words and places, so the
 * checks in scripts/check.mjs can test it directly.
 */

import { matchKey } from '../utils/normalize'

/** One line of words on a picture. Places are in pixels from the top. */
export interface ScreenLine {
  text: string
  top: number
  bottom: number
  /** Numbers in this line that were hard to read. */
  doubtful?: string[]
}

export interface ChatMessage {
  lines: string[]
  doubtful: string[]
  /** Which picture it is on, counting from 0, and where on it. */
  picture: number
  top: number
  bottom: number
  /** True when the edge of the picture cuts through the words. */
  cut: boolean
}

function median(values: number[]): number {
  if (values.length === 0) return 0
  return [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)]
}

/** Splits the lines of one picture into messages, from top to bottom. */
export function groupIntoMessages(found: ScreenLine[], pictureHeight: number, picture: number): ChatMessage[] {
  // A line without a real word or number is dust, or the keys of a calculator.
  // A clock time on a line of its own stands between two messages and would
  // make them look like one.
  const lines = found
    .filter((line) => /[a-z0-9]{2,}/i.test(line.text) && !/^\W*\d{1,2}:\d{2}\W*$/.test(line.text))
    .sort((a, b) => a.top - b.top)
  if (lines.length === 0) return []

  const height = median(lines.map((line) => line.bottom - line.top))
  const gaps = lines.slice(1).map((line, index) => line.top - lines[index].top)
  // The usual distance between two lines of one message.
  const pitch = median(gaps.filter((gap) => gap > height && gap < height * 1.9)) || height * 1.4

  const messages: ChatMessage[] = []
  lines.forEach((line, index) => {
    const lineHeight = line.bottom - line.top
    const atEdge = line.top < height * 0.4 || line.bottom > pictureHeight - height * 0.4
    const cut = atEdge && lineHeight < height * 0.8
    const text = line.text.replace(/\s+/g, ' ').trim()
    const last = messages[messages.length - 1]
    if (last && gaps[index - 1] < pitch * 1.5) {
      last.lines.push(text)
      last.doubtful.push(...(line.doubtful ?? []))
      last.bottom = Math.max(last.bottom, line.bottom)
      last.cut ||= cut
    } else {
      messages.push({
        lines: [text],
        doubtful: [...(line.doubtful ?? [])],
        picture,
        top: line.top,
        bottom: line.bottom,
        cut,
      })
    }
  })
  return messages
}

/** The words of a message, without the clock time behind them. */
export function messageKey(message: ChatMessage): string {
  return matchKey(message.lines.join(' ').replace(/\s\d{1,2}[:.\-°]?\d{2}\W*$/, ''))
}

function isSameMessage(a: ChatMessage, b: ChatMessage): boolean {
  const left = messageKey(a)
  const right = messageKey(b)
  if (left === right) return left !== ''
  // A long message is often half on one screenshot and whole on the next.
  const shorter = left.length < right.length ? left : right
  const longer = left.length < right.length ? right : left
  return shorter.length >= 12 && (longer.startsWith(shorter) || longer.endsWith(shorter))
}

/**
 * Puts the messages of all the pictures in one line. When somebody scrolls only
 * a little between two screenshots, the last messages of one are the first
 * messages of the next; those are kept once.
 */
export function joinPictures(pictures: ChatMessage[][]): ChatMessage[] {
  const all: ChatMessage[] = []
  for (const next of pictures) {
    let shared = Math.min(all.length, next.length)
    while (shared > 0) {
      const tail = all.slice(all.length - shared)
      if (tail.every((message, index) => isSameMessage(message, next[index]))) break
      shared -= 1
    }
    for (let index = 0; index < shared; index += 1) {
      const place = all.length - shared + index
      if (messageKey(next[index]).length > messageKey(all[place]).length) all[place] = next[index]
    }
    all.push(...next.slice(shared))
  }
  return all
}
