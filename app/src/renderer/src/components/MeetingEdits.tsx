import { useEffect, useState } from 'react'
import { language, t } from '../../../shared/i18n'
import { parseEditTime, type MeetingEditChoices, type MeetingEditError } from '../../../shared/meetingEdits'
import { Modal, ModalClose } from './Modal'
import './meetingEdits.css'

type Props = { id: string; go(route: string): void; beforeEdit?: () => Promise<boolean> }

const messages: Record<MeetingEditError, string> = {
  unavailable: 'Choose a finished, public meeting with a recording or a timed transcript.',
  busy: 'Wait until the recording and notes have finished saving, then try again.',
  time: 'Choose a time inside the recording. For a transcript alone, leave at least one line on each side.',
  audio: 'Yogurt could not read the complete recording. Check its format and available disk space.',
  mixed: 'Choose two meetings with recordings or two with transcripts only.',
  'too-long': 'The result exceeds 24 hours of audio or the note size limit.',
  failed: 'Could not save the edited meeting. Your originals are unchanged.',
}

function elapsed(ms: number) {
  const seconds = Math.floor(ms / 1000)
  return Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2, '0')
}

export function MeetingEdits(props: Props) {
  const [open, setOpen] = useState(false)
  return <>
    <button className="workspace-button" data-testid="meeting-edits" aria-haspopup="dialog" onClick={() => setOpen(true)}>Split or merge</button>
    {open && <EditDialog key={props.id} {...props} close={() => setOpen(false)} />}
  </>
}

function EditDialog({ id, go, beforeEdit, close }: Props & { close(): void }) {
  const [choices, setChoices] = useState<MeetingEditChoices | null>()
  const [split, setSplit] = useState(true)
  const [time, setTime] = useState<string>()
  const [nextId, setNextId] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string>()
  const [created, setCreated] = useState<string[]>()
  useEffect(() => {
    let seq = 0
    const load = () => {
      const current = ++seq
      void window.yogurt.meetingEdits.choices(id).then(result => {
        if (current !== seq) return
        setChoices(result)
        if (result && result.durationMs >= 2000) setTime(value => value ?? elapsed(result.durationMs / 2))
      }, () => { if (current === seq) setChoices(null) })
    }
    load()
    const off = window.yogurt.meetings.onChange(load)
    return () => { seq++; off() }
  }, [id])
  const atMs = parseEditTime(time ?? '')
  const valid = choices && (split ? atMs && (!choices.durationMs || atMs < choices.durationMs) : choices.others.some(m => m.id === nextId))
  const save = async () => {
    if (!valid || busy) return
    setBusy(true); setError(undefined)
    try {
      if (beforeEdit && !await beforeEdit()) { setError(t("Couldn't save your changes")); return }
      const result = await window.yogurt.meetingEdits.apply(id, split ? { kind: 'split', atMs: atMs! } : { kind: 'merge', nextId })
      if ('error' in result) setError(messages[result.error])
      else setCreated(result.ids)
    } catch { setError(messages.failed) }
    finally { setBusy(false) }
  }
  return <Modal title={created ? split ? 'Two meetings created' : 'Meetings merged' : 'Split or merge'}
    testId="meeting-edit-dialog" busy={busy} onCancel={close}
    description={created ? 'The original meetings are still in your library.' :
      'Creates new meetings and keeps the originals. My notes and edited summaries carry over in full. You can generate a fresh summary for each result.'}>
    {created ? <div className="modal-actions">
      {created.map((out, i) => <button key={out} className="modal-button primary" onClick={() => { close(); go('/note/' + out) }}>
        {split ? 'Open part ' + (i + 1) : 'Open merged meeting'}
      </button>)}
      <ModalClose data-dialog-cancel className="workspace-button">{t('Close')}</ModalClose>
    </div> : <>
      <fieldset className="edit-meeting-fields" disabled={busy}>
        <div className="flex gap-2">
          <button type="button" className="ghost-btn" aria-pressed={split} onClick={() => { setSplit(true); setError(undefined) }}>Split</button>
          <button type="button" className="ghost-btn" aria-pressed={!split} onClick={() => { setSplit(false); setError(undefined) }}>Merge</button>
        </div>
        {choices === undefined ? <p role="status">{t('Loading…')}</p> : !choices ? <p role="alert">{messages.unavailable}</p>
          : split ? <>
            <label>Split at (mm:ss){choices.durationMs > 0 && <span> · {elapsed(choices.durationMs)} total</span>}
              <input data-dialog-focus data-testid="meeting-edit-time" value={time ?? ''} placeholder="12:30" dir="ltr"
                onChange={event => { setTime(event.target.value); setError(undefined) }} />
            </label>
            <p>{!valid && time ? 'Enter a time between the start and end.' : 'A line that crosses the split stays in the first part.'}</p>
          </> : !choices.others.length ? <p role="status">No other finished meetings available.</p>
            : <label>Append after this meeting
              <select data-testid="meeting-edit-next" value={nextId} onChange={event => { setNextId(event.target.value); setError(undefined) }}>
                <option value="">Select a meeting…</option>
                {choices.others.map(m => <option key={m.id} value={m.id}>
                  {m.title || t('Untitled meeting')} · {new Date(m.startedAt).toLocaleString(language(), { dateStyle: 'medium', timeStyle: 'short' })}
                </option>)}
              </select>
            </label>}
      </fieldset>
      {error && <p className="modal-error" role="alert">{error}</p>}
      <div className="modal-actions">
        <button data-testid="meeting-edit-save" className="modal-button primary" disabled={!valid || busy} onClick={() => void save()}>
          {busy ? t('Preparing…') : split ? 'Create two meetings' : 'Create merged meeting'}
        </button>
        <ModalClose data-dialog-cancel disabled={busy} className="workspace-button">{t('Cancel')}</ModalClose>
      </div>
    </>}
  </Modal>
}
