import { expect, it } from 'vitest'
import { Library } from '../src/main/library/store'
import { paletteSearch } from '../src/main/searchThread'
import { setup, json, call, EVENT } from './mcpRig'
import { saveMeetingPeople, searchPeopleIndex } from '../src/main/people'
import { Store } from '../src/main/store'
import { join } from 'node:path'
import { existsSync, mkdirSync, readFileSync, readdirSync } from 'node:fs'
import { createAutoExporter } from '../src/main/autoExport'
import { exportBackup } from '../src/main/backup'
import { unpack } from '../src/main/zip'
import { applyOp, changesSince } from '../src/main/companion/records'

it('keeps private notes in the app and out of searches, including a separate read-only connection', () => {
  const { store, older, newer, dir } = setup()
  const folder = store.createFolder('Work')
  store.addToFolder(folder.id, older.id)
  const reader = new Store(join(dir, 'yogurt.db'), { readOnly: true })
  try {
    expect(reader.search('flat', 5)).toHaveLength(1)
    expect(store.setPrivate).toBeTypeOf('function')
    expect(store.setPrivate(older.id, true)).toBe(true)
    expect(store.meeting(older.id)?.private).toBe(true)
    expect(store.meetingCards({ limit: 5 })).toContainEqual(expect.objectContaining({ id: older.id, private: true }))
    expect(store.notes(older.id).mine).toContain('travel')
    expect(store.segments(older.id)).toHaveLength(3)
    expect(reader.search('flat', 5)).toEqual([])
    expect(store.search('Budget', 5, folder.id)).toEqual([])
    expect(store.folderMeetingChoices(folder.id).map(m => m.id)).toEqual([newer.id])
    expect(store.folderMeetingIds(folder.id)).toEqual([])
    expect(store.searchPage('', 5, undefined, {}, true)).toMatchObject({ total: 1, hits: [{ meetingId: newer.id }] })
    expect(store.searchPeople()).toEqual([])
    expect(searchPeopleIndex(store.db).meetingCounts.size).toBe(0)
    expect(saveMeetingPeople(store, older.id, [])).toBe(0)
    store.trashMeeting(older.id)
    store.restoreMeeting(older.id)
    expect(store.meeting(older.id)?.private).toBe(true)
    expect(store.setPrivate(older.id, false)).toBe(true)
    expect(reader.search('flat', 5)).toHaveLength(1)
    store.setPrivate(older.id, true)
    store.deleteMeeting(older.id)
    expect(store.setPrivate(older.id, true)).toBe(false)
    expect(store.db.prepare('SELECT * FROM private_meetings').all()).toEqual([])
  } finally { reader.close() }
})

it('respects privacy at creation and preserves private prepared notes during cleanup', () => {
  const { store, older } = setup()
  const m = store.createMeeting({ ...older, title: 'Undisclosed', titleSource: 'calendar', state: 'prepared', private: true })
  store.markPrepared(m.id, Date.now())
  expect(m.private).toBe(true)
  expect(store.search('Undisclosed', 5)).toEqual([])
  expect(store.tidyPrepared(Number.MAX_SAFE_INTEGER, () => false)).toBe(0)
  expect(store.meeting(m.id)?.private).toBe(true)
  store.setPrivate(m.id, false)
  expect(store.tidyPrepared(Number.MAX_SAFE_INTEGER, () => false)).toBe(1)
})

it('keeps new names in a private meeting out of a public meeting with the same attendee', async () => {
  const { store, older, newer, mcp } = setup()
  store.updateMeeting(newer.id, { attendees: [{ name: 'Ann', email: 'ann@acme.com' }] })
  store.setPrivate(older.id, true)
  expect((await json(mcp, 'get_meeting', { id: newer.id })).people).toEqual(['Ann'])
  store.updateMeeting(older.id, { attendees: [{ name: 'Confidential Alias', email: 'ann@acme.com' }] })
  expect(JSON.stringify(await json(mcp, 'get_meeting', { id: newer.id }))).not.toContain('Confidential')
  expect(store.renameAttendee(older.id, 0, 'Private Name')).toBe(true)
  expect(store.meeting(older.id)?.attendees[0].name).toBe('Private Name')
  expect(store.meeting(newer.id)?.attendees[0].name).not.toBe('Private Name')
})

it('omits private meetings from the palette, folder scope, Ask targets, indexed text, vectors and people', () => {
  const { store, older, newer } = setup()
  const folder = store.createFolder('Work')
  store.addToFolder(folder.id, older.id)
  const library = new Library(store.db)
  library.setChunks(older.id, 'x', ['Ann Lee'], [{ text: 'travel', speakers: ['Ann Lee'], startMs: 0, endMs: 7000 }])
  const [chunk] = library.chunksOf(older.id)
  library.setVector(chunk.id, 'model', Float32Array.of(1))
  store.setPrivate(older.id, true)
  expect(paletteSearch(store, '', undefined, [], {})).toMatchObject([{ meetingId: newer.id }])
  expect(library.targets('Budget')).toEqual([])
  expect(library.scope([{ kind: 'folder', id: folder.id }])).toEqual([])
  expect(library.scope([{ kind: 'meeting', id: older.id }])).toEqual([])
  expect(library.finished(true)).toMatchObject([{ id: newer.id }])
  expect(library.people()).toEqual([])
  expect(library.wordHits(['travel'])).toEqual([])
  expect(library.stale().map(m => m.meetingId)).toEqual([newer.id])
  expect(library.vectors('model')).toEqual([])
  expect(library.chunks([chunk.id])).toEqual([])
  expect(library.chunksOf(older.id)).toEqual([])
})

it('filters private meetings before MCP pagination, including folder counts, direct calls, Ask and trash', async () => {
  const { mcp, store, older, newer, calls } = setup({ changes: true })
  const folder = store.createFolder('Work')
  store.addToFolder(folder.id, older.id)
  store.addToFolder(folder.id, newer.id)
  store.updateMeeting(older.id, { startedAt: newer.startedAt + 1 })
  store.setPrivate(older.id, true)
  expect(await json(mcp, 'list_meetings', { limit: 1 })).toMatchObject([{ id: newer.id }])
  expect(await json(mcp, 'list_meetings', { folder: folder.id })).toMatchObject([{ id: newer.id }])
  expect(await json(mcp, 'list_folders')).toMatchObject([{ meetings: 1 }])
  expect(await json(mcp, 'search', { query: 'travel' })).toEqual([])
  expect(await json(mcp, 'list_people')).toEqual([])
  for (const name of ['get_meeting', 'get_transcript', 'get_audio', 'export_meeting', 'trash_meeting', 'set_my_notes']) {
    expect((await call(mcp, name, { id: older.id, markdown: 'new' })).isError).toBe(true)
  }
  expect((await call(mcp, 'ask', { question: 'travel', meeting_ids: [older.id] })).isError).toBe(true)
  expect(calls).toEqual([])
  // The Ask fixture deliberately returns a stale citation to the now private meeting.
  expect((await call(mcp, 'ask', { question: 'travel' })).isError).toBe(true)
  store.trashMeeting(older.id)
  expect(await json(mcp, 'list_trash')).toEqual([])
  expect((await call(mcp, 'restore_meeting', { id: older.id })).isError).toBe(true)
})

it('blocks MCP calendar reads, preparation, recording, and linking even when a private note is in Trash', async () => {
  const { store, older, newer, mcp, calls } = setup({ changes: true })
  store.updateMeeting(older.id, { eventId: EVENT.id })
  store.setPrivate(older.id, true)
  expect(await json(mcp, 'upcoming_meetings')).toEqual([])
  const args = { event_id: EVENT.id, id: newer.id }
  for (const tool of ['prepare_meeting', 'start_recording', 'link_calendar_event']) expect((await call(mcp, tool, args)).isError).toBe(true)
  expect(calls).toEqual([['comingUp']])
  store.trashMeeting(older.id)
  expect(await json(mcp, 'calendar_day', { date: '2026-11-21' })).toEqual([])
})

it('keeps already-running recordings and duplicate imports private through MCP', async () => {
  const { mcp, store } = setup({ changes: true })
  const { id } = await json(mcp, 'start_recording', { title: 'Confidential' })
  store.setPrivate(id, true)
  for (const tool of ['live_transcript', 'start_recording', 'pause_recording', 'resume_recording', 'stop_recording']) {
    const r = await call(mcp, tool)
    expect(r.text).not.toContain('Confidential')
    if (tool !== 'live_transcript') expect(r.isError).toBe(true)
  }
  const input = { title: 'Sensitive', source_id: 'src', my_notes: 'memo', started_at: '2026-11-21T15:00:00Z' }
  const imported = await json(mcp, 'create_meeting', input)
  store.setPrivate(imported.id, true)
  expect((await call(mcp, 'create_meeting', input)).isError).toBe(true)
})

it('still excludes private meetings when granular MCP permissions are enabled', async () => {
  const { store, older, newer, mcp } = setup({ access: 'defaults', changes: true })
  store.setPrivate(older.id, true)
  expect(await json(mcp, 'list_meetings')).toMatchObject([{ id: newer.id }])
  expect((await call(mcp, 'get_meeting', { id: older.id })).isError).toBe(true)
  expect(await json(mcp, 'search', { query: 'travel' })).toEqual([])
})

it.each([false, true])('omits private recordings, text, search terms, people and derived chats from backups (deleted = %s)', async deleted => {
  const { dir, store, older, newer } = setup()
  const library = new Library(store.db)
  const chat = library.createConversation('Discuss')
  library.setTurn(library.addTurn(chat, 'What?', 1), 'Leaked text', false, [
    { n: 1, title: older.title, startedAt: older.startedAt, meetingId: older.id, atMs: null },
  ])
  const direct = library.current([{ kind: 'meeting', id: older.id }])
  library.setDraft(direct, 'Another leak')
  store.addSegments([{ meetingId: older.id, track: 'me', startMs: 1, endMs: 2, speaker: null, text: 'supersecrettoken' }])
  store.setNotes(older.id, { mine: 'confidentialtoken' })
  store.setPrivate(older.id, true)
  if (deleted) store.deleteMeeting(older.id)
  expect(library.hasPrivateContext(chat)).toBe(true)
  const out = join(dir, 'copy.zip'), copy = join(dir, 'copy')
  expect(await exportBackup({ db: store.db, meetingsDir: join(dir, 'meetings'), out, appVersion: 'test' })).toEqual({ meetings: 1 })
  await unpack(out, copy)
  expect(existsSync(join(copy, 'meetings', older.id))).toBe(false)
  const bytes = readFileSync(join(copy, 'yogurt.db'))
  expect(bytes.includes(newer.id)).toBe(true)
  for (const secret of [older.id, older.title, 'Leaked text', 'Another leak', 'ann@acme.com', 'supersecrettoken', 'confidentialtoken']) {
    expect(bytes.includes(secret), secret).toBe(false)
  }
  expect(library.conversation(chat)).toBeDefined()
  if (!deleted) expect(store.notes(older.id).mine).toBe('confidentialtoken')
})

it('skips private notes for automatic exports and leaves any earlier copy unchanged', async () => {
  const { store, older, dir } = setup()
  const folder = join(dir, 'export')
  mkdirSync(folder)
  const exporter = createAutoExporter({ store, folder: () => folder, indexFile: join(dir, 'index'), credit: () => false,
    busy: () => false, audio: async () => [], quietMs: 0 })
  exporter.start()
  await exporter.saveEarlier()
  const file = join(folder, readdirSync(folder).find(name => name.includes('Budget'))!)
  const before = readFileSync(file, 'utf8')
  store.setPrivate(older.id, true)
  store.setNotes(older.id, { mine: 'Confidential' })
  await exporter.tick()
  expect(await exporter.saveEarlier()).toEqual({ saved: 1, failed: false })
  expect(readFileSync(file, 'utf8')).toBe(before)
  store.setPrivate(older.id, false)
  await exporter.tick()
  expect(readFileSync(file, 'utf8')).toContain('Confidential')
})

it('withdraws private notes from companion sync, rejects writes and resends after a switch back', () => {
  const { store, older } = setup()
  const folder = store.createFolder('Work')
  store.addToFolder(folder.id, older.id)
  const { cursor } = changesSince(store, 0, 100)
  store.setPrivate(older.id, true)
  const sync = changesSince(store, cursor, 100)
  expect(sync.changes).toContainEqual({ entity: 'meeting', id: older.id, deleted: true })
  expect(sync.changes).toContainEqual({ entity: 'folderMembers', id: folder.id, record: { folderId: folder.id, meetingIds: [] } })
  expect(JSON.stringify(changesSince(store, 0, 100))).not.toMatch(/Budget|Ann Lee|ann@acme|travel/i)
  expect(() => applyOp(store, { kind: 'trash', meetingId: older.id }, { notesRewrite() {}, nowMs: Date.now })).toThrow('gone')
  store.setPrivate(older.id, false)
  const restored = changesSince(store, sync.cursor, 100)
  expect(restored.changes.filter(c => c.record).map(c => c.entity)).toEqual(expect.arrayContaining(['meeting', 'notes', 'segments', 'folderMembers']))
})
