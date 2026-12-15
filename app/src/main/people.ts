import { aliases } from '../shared/assistant'
import { randomUUID } from 'node:crypto'
import { publicMeeting } from './privateMeetings'
import type { DatabaseSync } from 'node:sqlite'
import type { Person, Store } from './store'
import type { AttendeeSuggestion, DirectoryProblem, SavedPerson } from '../shared/types'
import { attendeeMembership, companyDomain, isRoom, normalizedEmail, personEmail, resolvedPersonName } from '../shared/people'
import { searchPersonKey, uniqueSearchPeople } from '../shared/searchPeople'
import { genericTitle } from './titles'
import { norm } from './callNames/attribute'

export function savedPeople(db: DatabaseSync): SavedPerson[] {
  return db.prepare('SELECT id, name, email FROM saved_people ORDER BY name_key, email').all() as SavedPerson[]
}

export function savePerson(db: DatabaseSync, id: unknown, value: unknown): DirectoryProblem | null {
  if (!value || typeof value !== 'object' || !('name' in value) || typeof value.name !== 'string'
    || (id !== null && typeof id !== 'string')) return 'invalid'
  const name = value.name.trim().replace(/\s+/g, ' ')
  const raw = 'email' in value ? value.email : null
  const email = normalizedEmail(raw)
  if (!name || name.length > 200 || (email && email.length > 200) || isRoom({ name, email })
    || (raw != null && (typeof raw !== 'string' || (raw.trim() && !email)))) return 'invalid'
  if (id !== null && !db.prepare('SELECT 1 FROM saved_people WHERE id = ?').get(id)) return 'missing'
  const key = searchPersonKey({ name, email: null })
  if (db.prepare(`SELECT 1 FROM saved_people WHERE id IS NOT ? AND
    (email = ? OR (name_key = ? AND (email IS NULL OR ? IS NULL)))`).get(id, email, key, email)) return 'duplicate'
  db.prepare(`INSERT INTO saved_people (id, name, email, name_key) VALUES (?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET name = excluded.name, email = excluded.email, name_key = excluded.name_key`)
    .run(id ?? randomUUID(), name, email, key)
  return null
}

export function removePerson(db: DatabaseSync, id: unknown): boolean {
  return typeof id === 'string' && !!db.prepare('DELETE FROM saved_people WHERE id = ?').run(id).changes
}

/** Read the final list after call names settle. A later manual addition only contributes the new rows. */
export function saveMeetingPeople(store: Store, id: string, ownNames: string[], previous: Person[] = []): number {
  const meeting = store.meeting(id)
  if (!meeting || meeting.private || meeting.trashedAt != null || meeting.endedAt == null || meeting.endedAt < meeting.startedAt
    || meeting.endedAt > Date.now() || (meeting.state !== 'stopped' && meeting.state !== 'done')) return 0
  const before = new Set(previous.map(searchPersonKey))
  const added = meeting.attendees.filter(p => !before.has(searchPersonKey(p)) && !isRoom(p))
  if (!added.length) return 0

  const own = new Set(store.ownEmails())
  if (meeting.ownEmail) own.add(meeting.ownEmail)
  const self = new Set(ownNames.map(norm).filter(Boolean))
  const contacts = savedPeople(store.db)
  const alternate = new Set(store.db.prepare('SELECT data FROM assistant_profiles').all().flatMap(r=>aliases(JSON.parse(String(r.data)).aliases)))
  const names = new Set(contacts.map(p => norm(p.name)))
  const bare = new Set(contacts.filter(p => !p.email).map(p => norm(p.name)))
  let count = 0
  // Process addressed entries first. Two addresses may share a name, but a name alone
  // cannot distinguish them. Never replace an existing label or guess a missing address.
  for (const p of added.sort((a, b) => Number(!!b.email) - Number(!!a.email))) {
    const name = norm(p.name), email = normalizedEmail(p.email)
    if (email ? own.has(email) || (!own.size && self.has(name)) : self.has(name) || own.has(name)) continue
    if (alternate.has(email || name.toLowerCase())) continue
    if (email ? bare.has(name) : names.has(name)) continue
    const result = savePerson(store.db, null, p)
    if (!result) count++
    if (!result || result === 'duplicate') names.add(name)
  }
  return count
}

type PersonRow = { display_name: string | null; seen_names: string; first_seen: number; last_seen: number }
export function rememberPeople(db: DatabaseSync, people: Person[], at = Date.now()) {
  const get = db.prepare('SELECT * FROM people WHERE email = ?')
  const put = db.prepare(`INSERT INTO people (email, display_name, seen_names, first_seen, last_seen) VALUES (?, NULL, ?, ?, ?)
    ON CONFLICT(email) DO UPDATE SET seen_names = excluded.seen_names, first_seen = min(people.first_seen, excluded.first_seen), last_seen = max(people.last_seen, excluded.last_seen)`)
  for (const p of people) {
    if (!p.email?.trim()) continue
    const email = personEmail(p.email), old = get.get(email) as PersonRow | undefined
    const names = [...new Set([...(old ? JSON.parse(old.seen_names) as string[] : []), p.name].filter(Boolean))]
    put.run(email, JSON.stringify(names), at, at)
  }
}
/** Recompute the names learned for these addresses, without changing the person's explicit overrides. */
export function refreshVisibleNames(db: DatabaseSync, attendees: Person[]) {
  const names = new Map(attendees.flatMap(p => p.email ? [[personEmail(p.email), new Set<string>()] as const] : []))
  if (!names.size) return
  for (const row of db.prepare(`SELECT attendees FROM meetings WHERE ${publicMeeting('id')} ORDER BY started_at, id`).iterate()) {
    for (const p of JSON.parse(String(row.attendees)) as Person[]) if (p.email && p.name) names.get(personEmail(p.email))?.add(p.name)
  }
  const update = db.prepare('UPDATE people SET seen_names = ? WHERE email = ?')
  for (const [email, seen] of names) update.run(JSON.stringify([...seen]), email)
}

export function resolvePeople(db: DatabaseSync, people: Person[]): Person[] {
  const get = db.prepare('SELECT * FROM people WHERE email = ?')
  return people.map(p => {
    if (!p.email?.trim()) return p
    const email = personEmail(p.email), row = get.get(email) as PersonRow | undefined
    return { email, name: resolvedPersonName(email, row?.display_name ?? null, row ? [...JSON.parse(row.seen_names), p.name] : [p.name]) }
  })
}

// EventKit and linked calendars append the original occurrence time with ':' and '|' respectively.
// A moved EventKit instance may also carry an occurrence-specific /RID suffix.
function seriesKey(id: string | null) {
  const parts = id?.match(/^(.+)([:|])\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?Z$/)
  if (!parts) return null
  return parts[2] === ':' ? parts[1].replace(/\/RID=\d+$/, '') : parts[1]
}

function distinctiveTitle(title: string) {
  if (genericTitle(title)) return ''
  const key = title.normalize('NFKC').trim().replace(/\s+/g, ' ').toLowerCase()
  const words = key.replace(/[^\p{L}\p{N}]+/gu, ' ').trim()
  if (!words || /^(?:(?:daily|weekly|monthly|team|project|untitled|new|quick) )*(?:1 1|1 on 1|one on one|sync|stand ?up|catch ?up|check ?in|meeting|planning|review|call|demo|update|retro|retrospective)(?: meeting)?$/.test(words)) return ''
  return key
}

const recentMeetings = 5

/** Up to five completed meetings per signal. Only fetch attendee JSON for matching meetings. */
export function attendeeHistory(store: Store, id: string): AttendeeSuggestion[] {
  const current = store.meeting(id)
  if (!current || current.trashedAt != null) return []
  const series = seriesKey(current.eventId)
  const title = distinctiveTitle(current.eventTitle || current.title)
  if (!series && !title) return []
  const before = Math.min(Date.now(), current.eventStartedAt ?? current.startedAt)
  const sameSeries: string[] = []
  const sameTitle: { id: string; key: string | null }[] = []
  const occurrences = new Map<string, number>()
  // In manual-summary mode a finished call stays stopped. Live transcription clears its
  // pending flag, while transcription from a saved recording also sets its state to done.
  const rows = store.db.prepare(`SELECT id, event_id, title, event_title FROM meetings
    WHERE id <> ? AND trashed_at IS NULL AND ${publicMeeting('id')} AND started_at < ? AND ended_at BETWEEN started_at AND ?
      AND (state = 'done' OR (state = 'stopped' AND summary_manual = 1 AND transcription_pending = 0
        AND (transcription_state IS NULL OR transcription_state = 'done')))
      AND coalesce(event_started_at, started_at) < ? AND coalesce(event_ended_at, ended_at) <= ?
    ORDER BY coalesce(event_started_at, started_at) DESC, id DESC`).iterate(id, before, before, before, before)
  for (const row of rows) {
    const eventId = row.event_id as string | null
    if (eventId && eventId === current.eventId) continue
    const previousSeries = seriesKey(eventId)
    if (series && previousSeries === series) {
      if (sameSeries.length < recentMeetings) sameSeries.push(String(row.id))
    } else if (title && distinctiveTitle(String(row.event_title || row.title)) === title) {
      sameTitle.push({ id: String(row.id), key: previousSeries })
      if (previousSeries) occurrences.set(previousSeries, (occurrences.get(previousSeries) ?? 0) + 1)
    }
    if (!series && sameTitle.length === recentMeetings || !title && sameSeries.length === recentMeetings) break
  }
  // One-off invitations have dated IDs too. Exclude a different series only when it actually repeats.
  const matches = { series: sameSeries, title: sameTitle
    .filter(({ key }) => !series || !key || occurrences.get(key) === 1).slice(0, recentMeetings).map(row => row.id) }
  const get = store.db.prepare('SELECT attendees FROM meetings WHERE id = ?')
  return (['series', 'title'] as const).flatMap(source => {
    const meetings = matches[source].map(meetingId => {
      const people = JSON.parse(String(get.get(meetingId)!.attendees)) as Person[]
      return people.filter(p => !isRoom(p))
    })
    const { meetingCounts } = indexMeetingPeople(store.db, meetings)
    return [...meetingCounts].filter(([, listed]) => source === 'series' || listed >= 2)
      .map(([person, listed]) => ({ ...person, reason: { source, listed, total: meetings.length } }))
  })
}

/** The same search identity drives the meeting count and the meetings opened for that person. */
export function searchPeopleIndex(db: DatabaseSync) {
  const rows = db.prepare(`SELECT attendees FROM meetings WHERE trashed_at IS NULL AND ${publicMeeting('id')} ORDER BY started_at DESC, id DESC`).all()
  const meetings = rows.map(row => (JSON.parse(String(row.attendees)) as Person[]).filter(p => !isRoom(p)))
  return indexMeetingPeople(db, meetings)
}

function indexMeetingPeople(db: DatabaseSync, meetings: Person[][]) {
  const people = resolvePeople(db, uniqueSearchPeople(meetings.flat()))
  const byKey = new Map(people.map(p => [searchPersonKey(p), p]))
  const aliases = new Map<string, Person | null>()
  for (const person of people) {
    if (!person.email?.trim()) continue
    const name = searchPersonKey({ name: person.name, email: null })
    if (byKey.has(name)) aliases.set(name, aliases.has(name) ? null : person)
  }
  const resolve = (person: Person) => {
    const key = searchPersonKey(person)
    return aliases.get(key) ?? byKey.get(key) ?? person
  }
  const counts = new Map<Person, number>()
  const companies = new Map<string, number>()
  for (const attendees of meetings) {
    const present = new Set(attendees.map(resolve))
    for (const domain of new Set([...present].map(companyDomain).filter(Boolean))) companies.set(domain, (companies.get(domain) ?? 0) + 1)
    for (const person of present) {
      if (person.name.trim() || person.email?.trim()) counts.set(person, (counts.get(person) ?? 0) + 1)
    }
  }
  // The scan is newest first, so stable sorting breaks count ties by the latest meeting.
  return { resolve, meetingCounts: new Map([...counts].sort(([, a], [, b]) => b - a)),
    companies: [...companies].sort(([a, ac], [b, bc]) => bc - ac || a.localeCompare(b)).map(([domain, count]) => ({ domain, count })),
  }
}

export function backfillPeople(db: DatabaseSync) {
  db.exec('SAVEPOINT people_backfill')
  try {
    for (const row of db.prepare(`SELECT id, attendees, started_at FROM meetings WHERE ${publicMeeting('id')} ORDER BY started_at, id`).all()) {
      const people = JSON.parse(String(row.attendees)) as Person[]
      rememberPeople(db, people, Number(row.started_at))
      // Convert only a matching old baseline; a real membership change must keep its existing hint.
      db.prepare('UPDATE notes SET written_with = ? WHERE meeting_id = ? AND written_with = ?')
        .run(attendeeMembership(people), String(row.id), people.map(p => p.name).join(', '))
    }
    db.exec('RELEASE people_backfill')
  } catch (e) { db.exec('ROLLBACK TO people_backfill; RELEASE people_backfill'); throw e }
}
/** Existing local overrides win; older backups still backfill from their attendee JSON. */
export function mergePeople(into: DatabaseSync, from: DatabaseSync) {
  if (!from.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'people'").get()) return
  for (const row of from.prepare('SELECT * FROM people').all()) {
    const names = JSON.parse(String(row.seen_names)) as string[]
    rememberPeople(into, (names.length ? names : [String(row.email)]).map(name => ({ name, email: String(row.email) })), Number(row.first_seen))
    into.prepare('UPDATE people SET display_name = coalesce(display_name, ?), last_seen = max(last_seen, ?) WHERE email = ?')
      .run(row.display_name, row.last_seen, personEmail(String(row.email)))
  }
}
