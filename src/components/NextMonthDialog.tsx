/**
 * components/NextMonthDialog.tsx
 * ------------------------------
 * Turns last month's finished document into this month's empty document.
 *
 * The columns, their settings and the saved lists stay exactly as they are.
 * The old rows are not copied; the only thing that changes in the title is the
 * month, so "TRANSPORT REPORT FOR OCTOBER" becomes "FOR NOVEMBER".
 */

import { useState } from 'react'
import { nextMonthTitle } from '../constants'
import type { Column, Row, SheetDocument } from '../types'
import { newId } from '../utils/id'
import { Button, Modal, NoteBox, TextField } from './ui'

export function NextMonthDialog({
  source,
  existingTitles,
  onCreate,
  onClose,
}: {
  source: SheetDocument
  existingTitles: string[]
  onCreate: (document: SheetDocument) => Promise<SheetDocument>
  onClose: () => void
}) {
  const [title, setTitle] = useState(() => nextMonthTitle(source.title))
  const [saving, setSaving] = useState(false)

  const trimmed = title.trim()
  const alreadyExists = existingTitles.some((item) => item.toLowerCase() === trimmed.toLowerCase())

  const create = async () => {
    if (trimmed === '' || alreadyExists) return
    setSaving(true)
    const now = new Date().toISOString()
    const columns: Column[] = source.columns.map((column) => ({ ...column, id: newId('col') }))
    const rows: Row[] = []
    await onCreate({
      id: newId('doc'),
      title: trimmed,
      subtitle: source.subtitle,
      createdAt: now,
      updatedAt: now,
      columns,
      rows,
      settings: { ...source.settings },
    })
  }

  return (
    <Modal title="Start the next month" onClose={onClose} wide>
      <p className="text-sm text-ink-500">
        A new empty document is made from “{source.title}”. All {source.columns.length} columns and their settings
        are copied; the {source.rows.length} old rows are not.
      </p>

      <label className="mt-5 mb-1 block text-sm font-bold" htmlFor="next-month-title">
        What is the new document called?
      </label>
      <TextField value={title} onChange={setTitle} autoFocus ariaLabel="New document title" />
      {alreadyExists ? (
        <p className="mt-3 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900">
          You already have a document with this name. Please choose a different one.
        </p>
      ) : null}

      <NoteBox>
        Nothing is changed in “{source.title}”. You can add rows to the new document and change anything after it
        opens.
      </NoteBox>

      <div className="mt-6 flex flex-col gap-3 sm:flex-row sm:justify-end">
        <Button onClick={onClose}>Cancel</Button>
        <Button kind="primary" big disabled={trimmed === '' || alreadyExists || saving} onClick={() => void create()}>
          {saving ? 'Creating…' : 'Create the new month'}
        </Button>
      </div>
    </Modal>
  )
}
