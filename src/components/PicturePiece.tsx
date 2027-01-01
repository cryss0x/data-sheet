/**
 * components/PicturePiece.tsx
 * ---------------------------
 * The piece of a screenshot where a message is, so a person can compare what
 * was read with what is really written there.
 */

import { useState } from 'react'
import type { ChatMessage } from '../screenshot/chatMessages'

export function PicturePiece({ url, message }: { url: string; message: ChatMessage }) {
  const [size, setSize] = useState<{ width: number; height: number } | null>(null)
  const top = Math.max(0, message.top - 12)
  const height = Math.min(message.bottom + 12, size?.height ?? Infinity) - top
  return (
    <div
      className="relative max-w-full overflow-hidden rounded-lg border border-slate-300"
      style={size ? { width: size.width, aspectRatio: `${size.width} / ${height}` } : { height: 0 }}
    >
      <img
        src={url}
        alt={message.lines.join(' ')}
        onLoad={(event) => setSize({ width: event.currentTarget.naturalWidth, height: event.currentTarget.naturalHeight })}
        className="absolute left-0 w-full max-w-none"
        style={size ? { top: `${(-top / height) * 100}%` } : undefined}
      />
    </div>
  )
}
