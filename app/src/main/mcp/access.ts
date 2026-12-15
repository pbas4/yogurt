import type { McpDeps } from './server'
import type { Meeting, Person } from '../store'
import { Refusal, type Args } from './args'
import { clean, localDay } from '../../shared/assistant'
import { defaultAccess, type Access, type Audit, validAccess } from '../../shared/access'
import { put, read } from '../assistant/config'
import { meetingLink } from '../meetingLink'
import { isId } from '../ipcArgs'
import { isMine } from '../../shared/micVoice'
import { AUDIO_SPEAKER } from '../../shared/audioUpload'

export const denied = 'This tool or meeting is unavailable under Yogurt’s AI app permissions.'
export function policy(d: McpDeps) {
  const db = d.store.db
  const p = read<Access>(db, 'access', defaultAccess)
  if (!validAccess(p)) throw Error('Invalid AI permissions')
  const scoped = !!(p.excluded.length || p.from || p.until)
  const full = p.people && p.emails && p.titles && p.notes && p.summaries && p.transcripts
  // The original full-text handlers (including indexed search) can only run when
  // every text field and meeting is in scope. Audio and Trash still have separate gates.
  const unrestrictedText = full && !scoped && p.live
  const allowed = (name: string, change: boolean) => {
    if (change) {
      if (!d.changesEnabled()) return false
      switch (name) {
        case 'trash_meeting':
        case 'restore_meeting':
          return p.trash && p.titles
        case 'delete_folder':
          return !scoped && p.trash && full
        case 'set_summary':
          return p.summaries
        case 'rewrite_summary':
          return full
        case 'set_my_notes':
          return p.notes
        case 'rename_meeting':
          return p.titles
        case 'add_to_folder':
        case 'remove_from_folder':
        case 'accept_folder_suggestion':
        case 'dismiss_folder_suggestion':
          return !scoped
        case 'set_attendees':
          return p.people && p.emails
        default:
          return full && !scoped && p.live
      }
    }
    switch (name) {
      case 'get_audio':
        return p.audio
      case 'get_transcript':
        return p.transcripts
      case 'live_transcript':
        return p.transcripts && p.live && p.titles && p.people
      case 'list_people':
        return p.people
      case 'list_folders':
      case 'get_meeting':
      case 'list_meetings':
      case 'search':
        return true
      case 'export_meeting':
        return p.people && p.titles && p.notes && p.summaries && p.transcripts
      case 'list_trash':
        return p.titles && p.trash
      case 'ask':
        return full && !scoped && p.live
      case 'upcoming_meetings':
      case 'calendar_day':
      case 'get_settings':
        return full && !scoped
      default:
        return false
    }
  }
  const visible = (m: Meeting) =>
    !m.private &&
    (m.state !== 'recording' || p.live) &&
    (!p.from || localDay(m.startedAt) >= p.from) &&
    (!p.until || localDay(m.startedAt) <= p.until) &&
    (!p.excluded.length || !d.store.foldersOf(m.id).some((f) => p.excluded.includes(f.id)))
  const check = (id: unknown, trash = false) => {
    const m = isId(id) && d.store.meeting(id)
    if (!m || !visible(m) || (!trash && m.trashedAt != null)) throw new Refusal(denied)
    return m
  }
  const person = (a: Person) => ({
    name: !p.emails && a.name.includes('@') ? 'Participant' : a.name,
    email: p.emails ? a.email : null,
  })
  const people = (m: Meeting) => (p.people ? m.attendees.map(person) : [])
  const summary = (m: Meeting) => ({
    id: m.id,
    link: meetingLink(m.id),
    ...(p.titles ? { title: m.title } : {}),
    start: new Date(m.startedAt).toISOString(),
    end: m.endedAt == null ? null : new Date(m.endedAt).toISOString(),
    recording: m.state === 'recording',
    attendees: people(m),
    people: people(m).map((x) => x.name),
    folders: d.store.foldersOf(m.id).map(({ id, name }) => ({ id, name })),
  })
  const redact = (value: string) => (p.emails && p.people ? value : value.replace(/[^\s<>"\\]+@[^\s<>"\\]+/g, '[email]'))
  const lines = (m: Meeting) =>
    d.store
      .segments(m.id)
      .map((l) => ({
        start_ms: l.startMs,
        end_ms: l.endMs,
        speaker: l.speaker === AUDIO_SPEAKER ? 'Audio' : isMine(l) ? 'You' : p.people ? l.speaker || 'Them' : 'Them',
        is_me: l.speaker !== AUDIO_SPEAKER && isMine(l),
        text: l.text,
      }))
  // Search only the fields we can actually return. Do not query the full index and redact hits afterwards.
  const projected = (name: string, a: Args): string | undefined => {
    if (name === 'get_meeting') {
      const m = check(a.id),
        n = d.store.notes(m.id)
      return JSON.stringify({
        ...summary(m),
        ...(p.titles ? { calendar_event: m.eventId ? { title: m.eventTitle ?? null } : null } : {}),
        ...(p.notes ? { myNotes: n.mine } : {}),
        ...(p.summaries ? { summary: n.enhanced } : {}),
      })
    }
    if (name === 'get_transcript') {
      const rows = lines(check(a.id))
      return a.format === 'lines'
        ? JSON.stringify(rows)
        : rows
            .map(
              (l) =>
                '[' +
                String(Math.floor(l.start_ms / 60000)).padStart(2, '0') +
                ':' +
                String(Math.floor(l.start_ms / 1000) % 60).padStart(2, '0') +
                '] ' +
                l.speaker +
                ': ' +
                l.text,
            )
            .join('\n')
    }
    if (name === 'list_trash')
      return JSON.stringify(
        d.store
          .trashed()
          .filter(visible)
          .map((m) => ({ ...summary(m), trashed_at: new Date(m.trashedAt!).toISOString() })),
      )
    if (!['list_meetings', 'search', 'list_people', 'list_folders'].includes(name)) return
    const limit = Math.min(
      name === 'list_people' ? 1000 : 100,
      typeof a.limit === 'number' && a.limit >= 1 ? Math.floor(a.limit) : name === 'list_people' ? 200 : 20,
    )
    const q = typeof a.query === 'string' ? clean(a.query) : ''
    if (!q && name === 'search') throw new Refusal('Search needs a query.')
    const before = typeof a.before === 'string' ? Date.parse(a.before) : undefined
    const all = d.store
      .meetings({ limit: -1, searchable: true, before: Number.isFinite(before) ? before : undefined })
      .filter(visible)
    if (name === 'list_people')
      return JSON.stringify([...new Map(all.flatMap(people).map((p) => [p.email || p.name, p])).values()].slice(0, limit))
    if (name === 'list_folders') {
      const counts = new Map<string, { name: string; id: string; meetings: number }>()
      for (const m of all)
        for (const { id, name } of d.store.foldersOf(m.id))
          counts.set(id, { id, name, meetings: (counts.get(id)?.meetings || 0) + 1 })
      return JSON.stringify([...counts.values()])
    }
    const result = []
    for (const m of all) {
      if (
        typeof a.folder === 'string' &&
        !d.store.foldersOf(m.id).some((f) => f.id === a.folder || clean(f.name) === clean(String(a.folder)))
      )
        continue
      if (
        typeof a.person === 'string' &&
        !people(m).some((x) => [x.name, x.email || ''].some((y) => y && clean(y) === clean(String(a.person))))
      )
        continue
      let snippet = ''
      if (q) {
        const n = d.store.notes(m.id)
        const fields = [
          p.titles && m.title,
          p.notes && n.mine,
          p.summaries && n.enhanced,
          ...(p.transcripts ? lines(m).map((l) => l.text) : []),
        ]
        const hit = fields.find((x): x is string => !!x && clean(redact(x)).includes(q))
        if (!hit) continue
        const at = clean(redact(hit)).indexOf(q)
        snippet = redact(hit).slice(Math.max(0, at - 96), at + q.length + 96)
      }
      result.push(
        name === 'search'
          ? {
              meeting_id: m.id,
              link: meetingLink(m.id),
              ...(p.titles ? { title: m.title } : {}),
              start: new Date(m.startedAt).toISOString(),
              snippet,
            }
          : summary(m),
      )
      if (result.length >= limit) break
    }
    return JSON.stringify(result)
  }
  function audit(client: string, name: string, a: Args, ok: boolean) {
    const row: Audit = {
      at: Date.now(),
      client: client.slice(0, 60),
      tool: name,
      allowed: ok,
      ...(isId(a.id) && ok ? { meeting: a.id } : {}),
    }
    put(db, 'audit', [row, ...read<Audit[]>(db, 'audit', [])].slice(0, 200))
  }
  return { allowed, check, summary, redact, projected, audit, p, unrestrictedText }
}
