import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { openStore, type Meeting, type Person } from '../src/main/store'
import { attendeeHistory, removePerson, savedPeople, saveMeetingPeople, savePerson } from '../src/main/people'
import { isAppRoute } from '../src/shared/routes'
import { sectionFor, settingsGroups } from '../src/renderer/src/settingsSections'
import { attendeeSuggestions } from '../src/shared/searchPeople'
import { attendeeReason } from '../src/renderer/src/components/People'

const alex = { name: 'Alex Lee', email: 'alex@example.test' }
const other = { ...alex, email: 'other@example.test' }
const dana = { name: 'Dana River', email: null }
const room = { name: 'Conference room', email: 'room@resource.calendar.google.com' }
const title = 'Orion launch review'
const setup = (file = ':memory:') => {
  const store = openStore(file)
  const meeting = (startedAt: number, attendees: Person[], patch: Partial<Meeting> = {}) => store.createMeeting({
    title, startedAt, endedAt: startedAt + 1, eventId: null, app: null, attendees, state: 'done', ...patch,
  })
  return { store, db: store.db, meeting }
}

it('saves final attendees once, preferring addresses and respecting existing contacts', () => {
  const { store, db, meeting } = setup()
  try {
    savePerson(db, null, dana)
    const original = savedPeople(db)[0]
    const first = meeting(1, [
      { name: 'Lee, Alex', email: null }, alex, { ...alex, email: ' ALEX@EXAMPLE.TEST ' }, other,
      { name: '  DANA    river ', email: 'dana@example.test' }, { name: 'River, Dana', email: null },
    ], { state: 'stopped', summaryManual: true, transcriptionPending: true })
    expect(saveMeetingPeople(store, first.id, [])).toBe(2)
    expect(saveMeetingPeople(store, first.id, [])).toBe(0)
    const entries = savedPeople(db)
    expect(entries).toEqual([{ ...alex, id: expect.any(String) }, { ...other, id: expect.any(String) }, original])
    expect(store.meeting(first.id)?.attendees).toEqual(first.attendees)
    const next = meeting(2, [{ ...alex, name: 'Other spelling' }, { name: '  Alex   lee ', email: null }, dana])
    expect(saveMeetingPeople(store, next.id, [])).toBe(0)
    expect(savedPeople(db)).toEqual(entries)
  } finally { store.close() }
})

it('ignores incomplete and trashed meetings, self, rooms and invalid contacts', () => {
  const { store, db, meeting } = setup()
  try {
    for (const patch of [{ state: 'prepared' }, { state: 'recording' }, { endedAt: null }, { trashedAt: 5 }] as const) {
      expect(saveMeetingPeople(store, meeting(1, [alex], patch).id, [])).toBe(0)
    }
    store.rememberOwnEmail('me@example.test')
    const m = meeting(3, [room, { name: 'Alias', email: 'ME@example.test' },
      { name: 'Rivera, Sam', email: null }, { name: 'Broken', email: 'bad@' }, dana])
    expect(saveMeetingPeople(store, m.id, ['Sam Rivera'])).toBe(1)
    expect(savedPeople(db)).toEqual([{ ...dana, id: expect.any(String) }])
    removePerson(db, savedPeople(db)[0].id)
    store.updateMeeting(m.id, { attendees: [...m.attendees, alex] })
    expect(saveMeetingPeople(store, m.id, ['Sam Rivera'], m.attendees)).toBe(1)
    expect(savedPeople(db)).toEqual([{ ...alex, id: expect.any(String) }])
  } finally { store.close() }
})

it('opens People as a searchable Settings section', () => {
  expect(isAppRoute('/settings/people')).toBe(true)
  expect(sectionFor('people')).toBe('people')
  expect(settingsGroups.flatMap(group => group.sections)).toContain('people')
})

it('explains suggestions as past listings or invitations', () => {
  expect(attendeeReason({ source: 'invite' })).toBe('On the calendar invite')
  expect(attendeeReason({ source: 'series', listed: 1, total: 1 })).toBe('Listed in the last meeting in this series')
  expect(attendeeReason({ source: 'series', listed: 3, total: 4 })).toBe('Listed in 3 of the last 4 meetings in this series')
  expect(attendeeReason({ source: 'title', listed: 2, total: 4 })).toBe('Listed in 2 of the last 4 meetings with this title')
})

it('keeps saved contacts across restarts without changing observed people or earlier meetings', () => {
  const dir = mkdtempSync(join(tmpdir(), 'yogurt-directory-'))
  const file = join(dir, 'test.sqlite')
  const { store, db, meeting } = setup(file)
  try {
    const note = meeting(10, [alex])
    expect(savedPeople(db)).toEqual([])
    expect(savePerson(db, null, { name: ' Local   Alex ', email: ' ALEX@EXAMPLE.TEST ' })).toBeNull()
    expect(savePerson(db, null, dana)).toBeNull()
    expect(store.searchPeople()).toEqual([alex])
    store.close()
    const reopened = openStore(file)
    try {
      const entries = savedPeople(reopened.db)
      expect(entries).toEqual([{ ...dana, id: expect.any(String) }, { ...alex, name: 'Local Alex', id: expect.any(String) }])
      expect(savePerson(reopened.db, entries[1].id, other)).toBeNull()
      expect(savedPeople(reopened.db)[0]).toEqual({ ...other, id: entries[1].id })
      expect(removePerson(reopened.db, entries[1].id)).toBe(true)
      expect(savedPeople(reopened.db)).toEqual([entries[0]])
      expect(reopened.meeting(note.id)?.attendees).toEqual([alex])
      expect(reopened.searchPeople()).toEqual([alex])
    } finally { reopened.close() }
  } finally { if (db.isOpen) store.close(); rmSync(dir, { recursive: true, force: true }) }
})

it('validates contact writes and rejects ambiguous duplicates, while allowing different addresses with one name', () => {
  const { store, db } = setup()
  try {
    for (const invalid of [null, {}, { name: ' ' }, { name: 'A', email: 123 }, { ...dana, email: 'x@' }, room]) {
      expect(savePerson(db, null, invalid)).toBe('invalid')
    }
    expect(savePerson(db, null, alex)).toBeNull()
    expect(savePerson(db, null, other)).toBeNull()
    expect(savePerson(db, null, { ...dana, email: '   ' })).toBeNull()
    expect(savePerson(db, null, { name: '  DANA   river ', email: null })).toBe('duplicate')
    expect(savePerson(db, null, { name: 'Alias', email: alex.email.toUpperCase() })).toBe('duplicate')
    const entries = savedPeople(db)
    expect(savePerson(db, entries.find(p => p.email === other.email)!.id, alex)).toBe('duplicate')
    expect(savePerson(db, 'gone', alex)).toBe('missing')
    expect(removePerson(db, 'gone')).toBe(false)
    expect(savedPeople(db)).toEqual(entries)
  } finally { store.close() }
})

it.each(['CAL:uid@calendar:', 'uid@calendar|'])('counts each person once per meeting for recurring ID %s, then uses repeated titles', prefix => {
  const { store, meeting } = setup()
  const slot = (day: number) => prefix + '2026-02-0' + day + 'T09:30:00.000Z'
  try {
    meeting(1, [alex, { ...alex, email: alex.email.toUpperCase() }], { eventId: slot(1), title: 'An older title' })
    meeting(2, [alex, other], { eventId: slot(2), title: 'Standup' })
    meeting(3, [dana, dana], { title: '  ORION   Launch review ' })
    meeting(4, [dana])
    meeting(5, [{ name: 'No match', email: null }], { title: 'Orion launch review follow-up' })
    const target = meeting(10, [], { eventId: slot(3) })
    expect(attendeeHistory(store, target.id)).toEqual([
      { ...alex, reason: { source: 'series', listed: 2, total: 2 } },
      { ...other, reason: { source: 'series', listed: 1, total: 2 } },
      { ...dana, reason: { source: 'title', listed: 2, total: 2 } },
    ])
  } finally { store.close() }
})

it('ignores future, unfinished, trashed and unrelated meetings, and counts a name only once per title match', () => {
  const { store, meeting } = setup()
  try {
    meeting(1, [alex, alex])
    meeting(2, [alex], { state: 'prepared' })
    meeting(3, [alex], { state: 'recording' })
    meeting(4, [alex], { endedAt: null })
    store.trashMeeting(meeting(5, [alex]).id)
    meeting(6, [alex], { eventStartedAt: 12, eventId: 'future' })
    meeting(7, [alex], { endedAt: 12 })
    meeting(11, [alex])
    const target = meeting(10, [])
    expect(attendeeHistory(store, target.id)).toEqual([])
    expect(attendeeHistory(store, 'gone')).toEqual([])
    meeting(8, [alex])
    expect(attendeeHistory(store, target.id)).toEqual([{ ...alex, reason: { source: 'title', listed: 2, total: 2 } }])
  } finally { store.close() }
})

it('counts finished live and saved transcriptions without requiring a manual summary', () => {
  const { store, meeting } = setup()
  const manual = { state: 'stopped', summaryManual: true } as const
  try {
    meeting(1, [alex], manual)
    meeting(2, [alex], { ...manual, transcriptionState: 'done' })
    const target = meeting(10, [])
    expect(attendeeHistory(store, target.id)).toEqual([{ ...alex, reason: { source: 'title', listed: 2, total: 2 } }])
  } finally { store.close() }
})

it('keeps waiting, unfinished and invalid recordings out of manual-summary history', () => {
  const { store, meeting } = setup()
  const manual = { state: 'stopped', summaryManual: true } as const
  try {
    meeting(1, [alex], manual)
    meeting(2, [alex], { ...manual, transcriptionPending: true, transcriptionState: 'manual' })
    meeting(3, [alex], { ...manual, transcriptionPending: true })
    meeting(4, [alex], { ...manual, transcriptionState: 'error' })
    meeting(5, [alex], { ...manual, endedAt: null })
    meeting(6, [alex], { ...manual, endedAt: 4 })
    meeting(7, [alex], { ...manual, endedAt: 12 })
    meeting(8, [alex], { state: 'stopped' })
    const target = meeting(10, [])
    expect(attendeeHistory(store, target.id)).toEqual([])
  } finally { store.close() }
})

it('allows a distinctive repeated title across separate calendar invitations but skips another recurring series', () => {
  const { store, meeting } = setup()
  const event = (key: string, day: number) => ({ eventId: key + '|2026-02-0' + day + 'T09:30:00Z' })
  try {
    meeting(1, [alex], event('standalone-one', 1))
    meeting(2, [alex], event('standalone-two', 2))
    meeting(3, [dana], event('unrelated-series', 3))
    meeting(4, [dana], event('unrelated-series', 4))
    const target = meeting(8, [], event('new-invite', 8))
    expect(attendeeHistory(store, target.id)).toEqual([{ ...alex, reason: { source: 'title', listed: 2, total: 2 } }])
  } finally { store.close() }
})

it('counts an unambiguous name and email once per meeting and does not guess between two email identities', () => {
  const { store, meeting } = setup()
  const bare = { name: alex.name, email: null }
  try {
    meeting(1, [bare])
    meeting(2, [alex, bare])
    const target = meeting(8, [])
    expect(attendeeHistory(store, target.id)).toEqual([{ ...alex, reason: { source: 'title', listed: 2, total: 2 } }])
    meeting(3, [other])
    expect(attendeeHistory(store, target.id)).toEqual([{ ...bare, reason: { source: 'title', listed: 2, total: 3 } }])
  } finally { store.close() }
})

it('uses only recent examples and never treats a generic title as a recurring meeting', () => {
  const { store, meeting } = setup()
  try {
    for (const title of ['New note', 'Meeting', 'Zoom meeting', 'Weekly sync', '1:1', 'Stand-up', 'Daily standup', 'Catch up', 'Daily team sync', 'Untitled meeting']) {
      meeting(1, [alex], { title }); meeting(2, [alex], { title })
      expect(attendeeHistory(store, meeting(3, [], { title }).id)).toEqual([])
    }
    meeting(1, [alex]); meeting(2, [alex])
    for (let i = 3; i <= 7; i++) meeting(i, [dana])
    expect(attendeeHistory(store, meeting(8, []).id)).toEqual([{ ...dana, reason: { source: 'title', listed: 5, total: 5 } }])
  } finally { store.close() }
})

it('does not re-offer a selected name-only guest through an earlier alias in the directory', () => {
  const alias = { ...alex, name: 'Local Name' }
  const context = { saved: [alias], history: [], ownEmails: [] }
  const events = [{ id: 'target', title, start: 5, end: 6, url: null, attendees: [alex, other] }]
  const selected = [{ name: alias.name, email: null }]
  expect(attendeeSuggestions('', [], selected, 'Me', events, 'target', context)).toEqual([{ ...other, reason: { source: 'invite' } }])
  expect(attendeeSuggestions('Alex', [alex], selected, 'Me', events, 'target', context)).toEqual([other])
})

it('keeps an invitee first when history supplies their address and remembers the owner’s alias', () => {
  const reason = { source: 'series', listed: 1, total: 1 } as const
  const owner = { name: 'Owner', email: 'owner@example.test' }
  const events = [{ id: 'target', title, start: 5, end: 6, url: null, attendees: [
    { ...owner, name: 'Other spelling' }, { ...alex, email: null },
  ] }]
  const guests = Array.from({ length: 5 }, (_, i) => ({ name: 'Guest ' + i, email: null, reason }))
  const context = { saved: [], history: [...guests, { ...alex, reason }], ownEmails: [] }
  expect(attendeeSuggestions('', [owner], [], owner.name, events, 'target', context)).toEqual([
    { ...alex, reason: { source: 'invite' } }, ...guests.slice(0, 4),
  ])
})

it('shows only missing invitees and relevant history on open, excluding rooms, self, duplicates and current attendees', () => {
  const owner = { name: 'Calendar alias', email: 'ME@example.test' }
  const events = [
    { id: 'target', aliases: ['alias'], title, start: 5, end: 6, url: null, attendees: [owner, room, alex, other] },
    { id: 'elsewhere', title, start: 7, end: 8, url: null, attendees: [dana] },
  ]
  const reason = { source: 'series', listed: 2, total: 4 } as const
  const history = [alex, other, room, owner, { name: 'Me', email: null }, ...Array.from({ length: 7 }, (_, i) =>
    ({ name: 'Guest ' + i, email: null }))].map(p => ({ ...p, reason }))
  const context = { saved: [dana], ownEmails: ['me@example.test'], history }
  const options = attendeeSuggestions('', [dana], [alex], 'Me', events, 'alias', context)
  expect(options).toEqual([{ ...other, reason: { source: 'invite' } }, ...history.slice(5, 9)])
  expect(attendeeSuggestions('Me', [], [], 'Me', events, 'alias', context)).toEqual([])
  expect(attendeeSuggestions('Conference', [], [], 'Me', events, 'alias', context)).toEqual([])
})

it('finds saved people without any meetings, searches by partial name and address, and preserves distinct emails', () => {
  const saved = [{ ...alex, name: 'Alejandra Lee' }, other, dana]
  const context = { saved, history: [], ownEmails: [] }
  expect(attendeeSuggestions('', [], [], 'Me', [], null, context)).toEqual([])
  expect(attendeeSuggestions('Da', [], [], 'Me', [], null, context)).toEqual([dana])
  expect(attendeeSuggestions('Alej', [alex], [], 'Me', [], null, context)).toEqual([saved[0]])
  expect(attendeeSuggestions('alex@', [alex], [], 'Me', [], null, context)).toEqual([saved[0]])
  expect(attendeeSuggestions('Lee', [alex], [], 'Me', [], null, context)).toEqual(saved.slice(0, 2))
})
