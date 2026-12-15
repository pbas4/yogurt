import { useEffect, useRef, useState } from 'react'
import { t } from '../../../shared/i18n'
import { clock } from '../../../shared/transcript'
import type { MeetingBookmark } from '../../../shared/types'
import { command, keys, pressed } from '../keys'
import { Bookmark, Trash2 } from './Icons'
import { Modal, ModalClose } from './Modal'
import { toasts } from './TrashToast'

function BookmarkRow({ item, update, jump, available }: {
  item: MeetingBookmark; update: (label: string | null) => Promise<boolean>; jump: () => void; available: boolean
}) {
  const [draft, setDraft] = useState(item.label)
  const [busy, setBusy] = useState(false)
  const change = async (label: string | null) => {
    setBusy(true)
    if (await update(label) && label !== null) setDraft(label.trim().replace(/\s+/g, ' '))
    setBusy(false)
  }
  return <li className="flex items-center gap-2">
    <button className="workspace-button tabular-nums" data-testid="bookmark-jump" disabled={!available || busy} onClick={jump}>{clock(item.ms)}</button>
    <form className="flex min-w-0 flex-1 items-center gap-2" onSubmit={event => { event.preventDefault(); void change(draft) }}>
      <input className="min-w-0 flex-1 rounded-lg border border-line bg-bg px-2 py-1.5" maxLength={120} disabled={busy}
        aria-label="Bookmark label" placeholder="Add a label" value={draft} onChange={event => setDraft(event.target.value)} />
      {draft !== item.label && <button className="workspace-button" disabled={busy} type="submit">{t('Save')}</button>}
    </form>
    <button className="ghost-btn workspace-icon" aria-label="Delete bookmark" disabled={busy} onClick={() => void change(null)}><Trash2 size={14} /></button>
  </li>
}

export function MeetingBookmarks({ id, recording, paused, available, jump }: {
  id: string; recording: boolean; paused: boolean; available: boolean; jump: (ms: number) => void
}) {
  const [items, setItems] = useState<MeetingBookmark[]>([])
  const [open, setOpen] = useState(false)
  const [error, setError] = useState(false)
  const revision = useRef(0)
  const load = async () => {
    const request = ++revision.current
    try {
      const result = await window.yogurt.bookmarks.list(id)
      if (request === revision.current) { setItems(result); setError(false) }
    } catch { if (request === revision.current) setError(true) }
  }
  useEffect(() => { void load(); return () => { revision.current++ } }, [id])
  const add = async () => {
    try {
      const item = await window.yogurt.bookmarks.add(id)
      if (item) {
        toasts.add({ type: 'success', title: 'Bookmarked ' + clock(item.ms) })
        await load()
        return
      }
    } catch { /* the recording may have stopped */ }
    toasts.add({ type: 'error', title: 'Could not add a bookmark.' })
  }
  const update = async (key: number, label: string | null) => {
    try {
      if (await window.yogurt.bookmarks.update(id, key, label)) { await load(); return true }
    } catch { /* leave the original and the draft visible */ }
    setError(true)
    return false
  }
  useEffect(() => {
    if (!recording || paused) return
    const handle = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing || event.repeat || !command(event) || !event.shiftKey || event.altKey || pressed(event) !== 'KeyB') return
      if (document.querySelector('[aria-modal="true"], dialog[open]')) return
      event.preventDefault()
      event.stopPropagation()
      void add()
    }
    window.addEventListener('keydown', handle, true)
    return () => window.removeEventListener('keydown', handle, true)
  }, [id, recording, paused])
  return <>
    {recording && <button className="workspace-button" data-testid="bookmark-add" disabled={paused} onClick={() => void add()}>
      <Bookmark size={14} aria-hidden="true" />{t('Bookmark')} <kbd className="text-xs text-muted">{keys('⇧⌘B')}</kbd>
    </button>}
    {!!items.length && <button className="workspace-button" data-testid="bookmarks-open" aria-haspopup="dialog" onClick={() => setOpen(true)}>Bookmarks · {items.length}</button>}
    {error && !open && <button onClick={() => void load()} className="workspace-button text-danger">Reload bookmarks</button>}
    {open && <Modal title="Bookmarks" onCancel={() => setOpen(false)} className="meeting-bookmarks"
      description={available ? 'Select a time to jump to the transcript or recording.' : 'Jump to a bookmark when audio or a transcript is available.'}>
      <ol className="mb-4 grid max-h-[50vh] gap-2 overflow-auto px-5 py-1 text-[13px]">
        {items.map(item => <BookmarkRow key={item.id} item={item} update={label => update(item.id, label)}
          available={available} jump={() => { setOpen(false); jump(item.ms) }} />)}
      </ol>
      {error && <p role="alert" className="mb-3 px-5 text-[13px] text-danger">{t("Couldn't save your changes")}</p>}
      <div className="modal-actions"><ModalClose data-dialog-cancel className="workspace-button">{t('Close')}</ModalClose></div>
    </Modal>}
  </>
}
