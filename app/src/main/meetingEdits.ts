import { randomUUID } from 'node:crypto'
import { mkdir, rm } from 'node:fs/promises'
import { isDeepStrictEqual } from 'node:util'
import { publicMeeting } from './privateMeetings'
import { isId } from './ipcArgs'
import { NOTES_MAX } from './notes'
import { escapeText } from '../shared/markdown'
import type { Meeting, Notes, Segment, Store } from './store'
import type { MeetingEdit, MeetingEditChoices, MeetingEditResult } from '../shared/meetingEdits'
import { EditFailure, inspectAudio, renderAudio, type Decode } from './meetingEditAudio'

type Dependencies = {
  store: Store
  dir(id: string): string
  ready(id: string): Promise<void>
  busy(id: string): boolean
  changed(): void
  decode: Decode
}

function validEdit(edit: unknown): edit is MeetingEdit {
  if (!edit || typeof edit !== 'object' || !('kind' in edit)) return false
  if (edit.kind === 'merge') return 'nextId' in edit && isId(edit.nextId)
  return edit.kind === 'split' && 'atMs' in edit && typeof edit.atMs === 'number' && Number.isSafeInteger(edit.atMs) && edit.atMs > 0
}

// There is no word-level timing in the saved transcript. A line crossing a cut stays on its starting side.
function clips(lines: Segment[][], durations: number[], edit: MeetingEdit) {
  if (edit.kind === 'merge') {
    const shift = durations[0]
    return [{ start: 0, duration: shift + durations[1], lines: [
      ...lines[0], ...lines[1].map(s => ({ ...s, startMs: s.startMs + shift, endMs: s.endMs + shift })),
    ] }]
  }
  const at = edit.atMs
  if (at >= durations[0]) throw new EditFailure('time')
  return [
    { start: 0, duration: at, lines: lines[0].filter(s => s.startMs < at).map(s => ({ ...s, endMs: Math.min(at, s.endMs) })) },
    { start: at, duration: durations[0] - at, lines: lines[0].filter(s => s.startMs >= at).map(s => ({ ...s, startMs: s.startMs - at, endMs: s.endMs - at })) },
  ]
}

/** Untimed personal writing belongs to the whole source. A generated summary can be regenerated for the new transcript. */
function manualNotes(store: Store, sources: Meeting[]): Notes {
  const notes = sources.map(m => store.notes(m.id))
  const combine = (texts: string[]) => texts.map((text, i) => sources.length === 1 || !text ? text :
    '## ' + escapeText(sources[i].title.replace(/\s+/g, ' ')) + '\n\n' + text).filter(Boolean).join('\n\n')
  const mine = combine(notes.map(n => n.mine))
  const enhanced = combine(notes.map(n => n.edited ? n.enhanced ?? '' : ''))
  if (mine.length > NOTES_MAX || enhanced.length > NOTES_MAX) throw new EditFailure('too-long')
  return { mine, enhanced: enhanced || null, edited: !!enhanced }
}

const eligible = `state IN ('done','stopped') AND trashed_at IS NULL AND ${publicMeeting('id')}
  AND transcription_pending = 0 AND transcription_again = 0 AND transcription_spoken IS NULL
  AND (transcription_state IS NULL OR transcription_state = 'done')`

export function createMeetingEdits(d: Dependencies) {
  const { store } = d
  let working = false

  const read = (id: string) => {
    if (!store.db.prepare('SELECT 1 FROM meetings WHERE id = ? AND ' + eligible).get(id)) throw new EditFailure('unavailable')
    if (d.busy(id)) throw new EditFailure('busy')
    const m = store.meeting(id)!
    if (!m || m.private) throw new EditFailure('unavailable')
    return m
  }

  function choices(id: unknown): MeetingEditChoices | null {
    if (!isId(id)) return null
    try {
      const m = read(id)
      const end = store.db.prepare('SELECT MAX(end_ms) AS ms FROM segments WHERE meeting_id = ?').get(id)
      const durationMs = Math.max(Number(end?.ms ?? 0), m.durationMs ?? (m.endedAt ?? m.startedAt) - m.startedAt)
      const others = store.db.prepare('SELECT id,title,started_at FROM meetings WHERE id <> ? AND ' + eligible + ' ORDER BY started_at DESC, id').all(id)
        .map(row => ({ id: String(row.id), title: String(row.title), startedAt: Number(row.started_at) }))
      return { durationMs, others }
    } catch { return null }
  }

  const input = (id: string) => {
    const m = read(id), tracks = inspectAudio(d.dir(id))
    const lines = store.segments(id, { hidden: true })
    const recorded = !!(tracks.me || tracks.them)
    let durationMs = m.durationMs ?? (recorded ? 0 : (m.endedAt ?? m.startedAt) - m.startedAt)
    for (const line of lines) {
      if (!Number.isFinite(line.startMs) || !Number.isFinite(line.endMs) || line.startMs < 0 || line.endMs < line.startMs) throw new EditFailure('unavailable')
      durationMs = Math.max(durationMs, line.endMs)
    }
    if (!recorded && (!durationMs || !lines.some(line => !line.hidden && line.text.trim()))) throw new EditFailure('unavailable')
    return { tracks, recorded, durationMs }
  }

  async function apply(id: unknown, edit: unknown): Promise<MeetingEditResult> {
    if (!isId(id) || !validEdit(edit) || (edit.kind === 'merge' && edit.nextId === id)) return { error: 'unavailable' }
    if (working) return { error: 'busy' }
    const sourceIds = edit.kind === 'merge' ? [id, edit.nextId] : [id]
    const ids = edit.kind === 'merge' ? [randomUUID()] : [randomUUID(), randomUUID()]
    const dirs: string[] = []
    working = true
    try {
      sourceIds.forEach(read)
      await Promise.all(sourceIds.map(d.ready))
      const inputs = sourceIds.map(input)
      const recorded = inputs[0].recorded
      if (inputs.some(i => i.recorded !== recorded)) throw new EditFailure('mixed')
      if (recorded) {
        for (const out of ids) {
          const dir = d.dir(out)
          await mkdir(dir, { mode: 0o700 })
          dirs.push(dir)
        }
      }
      const durations = recorded
        ? await renderAudio(inputs, dirs, edit.kind === 'split' ? edit.atMs : undefined, d.decode)
        : inputs.map(i => i.durationMs)

      // Decoding may take minutes. Recheck privacy, recording identity and eligibility before publishing anything.
      store.writeAtomically(() => {
        if (!isDeepStrictEqual(sourceIds.map(input), inputs)) throw new EditFailure('unavailable')
        const sources = sourceIds.map(read)
        const lines = sourceIds.map(source => store.segments(source, { hidden: true }))
        const first = sources[0]
        const notes = manualNotes(store, sources)
        const folders = new Set(sourceIds.flatMap(source => store.foldersOf(source).map(f => f.id)))
        const people = sources.flatMap(source => source.attendees)
        const attendees = [...new Map(people.map(person => [person.email?.toLowerCase() || person.name, person])).values()]
        for (const [i, clip] of clips(lines, durations, edit).entries()) {
          if (!recorded && !clip.lines.some(s => !s.hidden && s.text.trim())) throw new EditFailure('time')
          const out = ids[i], startedAt = first.startedAt + clip.start
          const title = edit.kind === 'split' ? first.title + ' · ' + (i + 1) : sources.map(m => m.title).join(' + ')
          store.createMeeting({ title, titleSource: 'user', startedAt, endedAt: startedAt + clip.duration, durationMs: clip.duration,
            eventId: null, app: null, attendees, keepAttendees: true, source: 'meeting-edit', state: 'done',
            summaryManual: true, language: sources.every(m => m.language === first.language) ? first.language : null }, out)
          store.chooseSummaryTemplate(store.summaryTemplate(id)?.id ?? '', out)
          store.setNotes(out, notes)
          store.addSegments(clip.lines.map(line => ({ ...line, meetingId: out })))
          for (const folder of folders) store.addToFolder(folder, out)
        }
      })
    } catch (error) {
      await Promise.allSettled(dirs.map(dir => rm(dir, { recursive: true, force: true })))
      return { error: error instanceof EditFailure ? error.code : 'failed' }
    } finally { working = false }
    try { d.changed() } catch { console.warn('Meeting edits saved but the library could not refresh') }
    return { ids }
  }
  return { apply, choices }
}
