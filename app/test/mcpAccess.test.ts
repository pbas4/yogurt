import { test, expect } from 'vitest'
import { setup, call, json } from './mcpRig'
import { put, read } from '../src/main/assistant/config'
const safe = {
  titles: true,
  summaries: true,
  transcripts: true,
  notes: true,
  people: true,
  emails: false,
  audio: false,
  live: false,
  trash: false,
  from: '',
  until: '',
  excluded: [] as string[],
}
test('local MCP suppresses audio, live, emails, changes, trash, and logs access without contents', async () => {
  const { store, mcp, older } = setup({ access: 'defaults' })
  const list = JSON.stringify(await mcp.handle({ jsonrpc: '2.0', id: 1, method: 'tools/list' }))
  expect(list).not.toContain('get_audio')
  for (const name of ['get_audio', 'live_transcript', 'set_summary', 'trash_meeting', 'ask'])
    expect((await call(mcp, name, { id: older.id })).isError).toBe(true)
  expect(JSON.stringify(await json(mcp, 'get_meeting', { id: older.id }))).not.toContain('ann@')
  expect((await call(mcp, 'get_transcript', { id: older.id })).text).toContain('Travel spend')
  const history = JSON.stringify(read(store.db, 'audit', []))
  expect(history).toContain('get_transcript')
  expect(history).not.toContain('Travel spend')
})
test('content filtering also scopes search, folder counts, direct id, writes and indirect reads', async () => {
  const { store, mcp, older, newer } = setup({ access: 'defaults', changes: true })
  const f = store.createFolder('private folder')
  store.addToFolder(f.id, older.id)
  put(store.db, 'access', { ...safe, excluded: [f.id] })
  for (const name of ['get_meeting', 'get_transcript', 'rename_meeting', 'get_audio', 'ask'])
    expect((await call(mcp, name, { id: older.id, title: 'rename', question: 'what?' })).isError).toBe(true)
  for (const name of ['search', 'list_meetings', 'list_people', 'list_folders'])
    expect(await json(mcp, name, { query: 'travel' })).toEqual([])
  put(store.db, 'access', { ...safe, from: '2026-11-02', trash: true })
  expect((await json(mcp, 'list_meetings')).map((x: { id: string }) => x.id)).toEqual([newer.id])
  expect((await call(mcp, 'trash_meeting', { id: older.id })).isError).toBe(true)
  put(store.db, 'access', { ...safe, titles: false, transcripts: false, notes: false, people: false })
  expect(await json(mcp, 'search', { query: 'travel spend' })).toEqual([])
  expect(await json(mcp, 'search', { query: 'Budget review' })).toEqual([])
  const body = await json(mcp, 'get_meeting', { id: older.id })
  expect(body.summary).toContain('Travel stays')
  expect(JSON.stringify(body)).not.toMatch(/Ann Lee|Budget review|travel flat/)
  expect((await call(mcp, 'trash_meeting', { id: older.id })).isError).toBe(true)
  put(store.db, 'access', { ...safe, audio: true, people: false })
  expect((await call(mcp, 'get_audio', { id: older.id })).text).not.toContain('Sam Rivera')
  put(store.db, 'access', { ...safe, trash: true, audio: true })
  expect((await call(mcp, 'get_audio', { id: older.id })).text).toContain('me.m4a')
  expect((await call(mcp, 'trash_meeting', { id: older.id })).isError).toBe(false)
})

test('live is independent of email sharing and date and folder limits apply to generated Markdown', async () => {
  const { mcp, store, older } = setup({ access: 'defaults' })
  const live = store.createMeeting({
    title: 'Weekly',
    eventId: null,
    startedAt: Date.now(),
    endedAt: null,
    attendees: [],
    state: 'recording',
    app: null,
  })
  store.addSegments([{ meetingId: live.id, startMs: 10, endMs: 20, text: 'live text', track: 'me', speaker: 'me' }])
  expect((await call(mcp, 'get_transcript', { id: live.id })).isError).toBeTruthy()
  expect(await json(mcp, 'search', { query: 'live text' })).toEqual([])
  put(store.db, 'access', { ...safe, live: true })
  expect((await call(mcp, 'get_transcript', { id: live.id })).text).toContain('live text')
  expect((await call(mcp, 'live_transcript')).isError).toBe(false)
  expect((await call(mcp, 'export_meeting', { id: older.id })).text).toContain('Travel spend')
  put(store.db, 'access', { ...safe, live: true, emails: true, until: '2026-10-01' })
  expect((await call(mcp, 'export_meeting', { id: older.id })).isError).toBe(true)
  expect((await call(mcp, 'ask', { question: 'what?' })).isError).toBe(true)
  store.setPrivate(older.id, true)
  put(store.db, 'access', { ...safe, live: true, emails: true, audio: true, trash: true })
  for (const name of ['get_meeting', 'get_transcript', 'get_audio', 'export_meeting'])
    expect((await call(mcp, name, { id: older.id })).isError).toBeTruthy()
})

test('permission changes while a tool runs suppress the response and audit the refusal', async () => {
  const { store, mcp } = setup({
    app: {
      ask: async () => {
        put(store.db, 'access', safe)
        return { answer: 'never disclose this text', sources: [] }
      },
    },
  })
  put(store.db, 'access', { ...safe, live: true, emails: true })
  const result = await call(mcp, 'ask', { question: 'recap' })
  expect(result.isError).toBe(true)
  expect(result.text).not.toContain('never disclose')
  expect(read(store.db, 'audit', [])).toMatchObject([{ tool: 'ask', allowed: false }])
})
