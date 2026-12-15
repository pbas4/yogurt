import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mkdtempSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { wavHeader } from '../src/main/asr/cleanMic'
import { helperDecode } from '../src/main/asr/backfill'
import { openStore, type Store } from '../src/main/store'
import { createMeetingEdits } from '../src/main/meetingEdits'
import { parseEditTime } from '../src/shared/meetingEdits'
import { resumesNote } from '../src/shared/agendaNote'

let store: Store, root: string
const dir = (id: string) => join(root, id)
const wav = (id: string, track: string, ms: number, value: number) => {
  mkdirSync(dir(id), { recursive: true })
  const pcm = Buffer.alloc(ms * 32)
  for (let i = 0; i < pcm.length; i += 2) pcm.writeInt16LE(value, i)
  writeFileSync(join(dir(id), track + '.wav'), Buffer.concat([wavHeader(ms * 16), pcm]))
}
const bytes = (id: string, track: string) => readFileSync(join(dir(id), track + '.wav'))
const sample = (id: string, track: string, ms: number) => bytes(id, track).readInt16LE(44 + ms * 32)
const changed = vi.fn()
const setup = (decode: (file: string) => AsyncIterable<Float32Array> = async function* () { throw new Error('Unsupported codec') }) =>
  createMeetingEdits({ store, dir, decode, busy: () => false, ready: async () => {}, changed })
const split = { kind: 'split', atMs: 1000 } as const
const merge = { kind: 'merge', nextId: 'b' } as const

beforeEach(() => {
  changed.mockClear()
  root = mkdtempSync(join(tmpdir(), 'meeting-edits-'))
  store = openStore(':memory:')
  for (const id of ['a', 'b']) {
    const startedAt = id === 'a' ? 10000 : 40000
    store.createMeeting({ title: id.toUpperCase(), startedAt, endedAt: startedAt + 5000, durationMs: 2000, state: 'done',
      app: null, eventId: 'event-' + id, attendees: [{ name: 'Bo', email: 'bo@example.test' }, { name: id, email: null }] }, id)
    store.addSegments([
      { meetingId: id, track: 'them', startMs: 200, endMs: 1100, text: id + ' first', speaker: 'Bo' },
      { meetingId: id, track: 'me', startMs: 1000, endMs: 1600, text: id + ' next', speaker: 'me' },
      { meetingId: id, track: 'me', startMs: 1200, endMs: 1400, text: 'secretEcho', speaker: 'me', hidden: true, echoConfident: true },
    ])
    store.setNotes(id, { mine: 'my ' + id, enhanced: 'summary ' + id, edited: id === 'a' })
    store.addToFolder(store.createFolder('folder-' + id).id, id)
  }
})
afterEach(() => { store.close(); rmSync(root, { recursive: true, force: true }) })

describe('split and merge', () => {
  it('splits both tracks exactly, carries over manual edits, and retains each line once', async () => {
    wav('a', 'me', 2000, 17000)
    wav('a', 'them', 2000, -117)
    wav('a', 'me-clean', 2000, 10)
    const source = store.meeting('a'), lines = store.segments('a', { hidden: true }), notes = store.notes('a')
    const result = await setup().apply('a', split)
    if ('error' in result) throw new Error(result.error)
    const [a, b] = result.ids
    expect(result.ids).toHaveLength(2)
    expect(changed).toHaveBeenCalledOnce()
    for (const id of result.ids) {
      expect(store.meeting(id)).toMatchObject({ eventId: null, state: 'done', durationMs: 1000 })
      expect(resumesNote(store.meeting(id))).toBe(false)
      expect(store.foldersOf(id).map(f => f.name)).toEqual(['folder-a'])
      expect(store.notes(id)).toEqual(notes)
    }
    expect(store.meeting(a)).toMatchObject({ startedAt: 10000, endedAt: 11000 })
    expect(store.meeting(b)).toMatchObject({ startedAt: 11000, endedAt: 12000 })
    expect(store.segments(a)).toMatchObject([{ startMs: 200, endMs: 1000, text: 'a first', speaker: 'Bo' }])
    expect(store.segments(b)).toMatchObject([{ startMs: 0, endMs: 600, text: 'a next', track: 'me' }])
    expect(store.segments(b, { hidden: true })[1]).toMatchObject({ hidden: true, echoConfident: true, startMs: 200 })
    expect(store.search('secretEcho', 20)).toEqual([])
    for (const track of ['me', 'them', 'me-clean']) {
      expect(bytes(a, track).subarray(0,44).equals(wavHeader(16000))).toBe(true)
      expect(Buffer.concat([bytes(a, track).subarray(44), bytes(b, track).subarray(44)]).equals(bytes('a', track).subarray(44))).toBe(true)
    }
    expect(store.meeting('a')).toEqual(source)
    expect(store.notes('a')).toEqual(notes)
    expect(store.segments('a', { hidden: true })).toEqual(lines)
  })
  it('appends on the recorded timeline, padding missing sides and keeping only manually edited summaries', async () => {
    wav('a', 'me', 1900, -110)
    wav('b', 'them', 2000, 172)
    const result = await setup().apply('a', merge)
    if ('error' in result) throw new Error(result.error)
    const [id] = result.ids
    expect(result.ids).toHaveLength(1)
    expect(store.meeting(id)).toMatchObject({ startedAt: 10000, endedAt: 14000, durationMs: 4000, eventId: null })
    expect(store.meeting(id)?.attendees.map(p => p.name)).toEqual(['Bo', 'a', 'b'])
    expect(store.segments(id).map(s => [s.text, s.startMs])).toEqual([['a first', 200], ['a next', 1000], ['b first', 2200], ['b next', 3000]])
    expect(store.foldersOf(id).map(f => f.name).sort()).toEqual(['folder-a', 'folder-b'])
    expect(store.notes(id).mine).toMatch(/my a[\s\S]*my b/)
    expect(store.notes(id).enhanced).toContain('summary a')
    expect(store.notes(id).enhanced).not.toContain('summary b')
    expect(store.notes(id).edited).toBe(true)
    expect(sample(id, 'me', 1899)).toBe(-110)
    expect(sample(id, 'me', 1900)).toBe(0)
    expect(sample(id, 'me', 2000)).toBe(0)
    expect(sample(id, 'them', 1999)).toBe(0)
    expect(sample(id, 'them', 2000)).toBe(172)
    expect(bytes(id, 'them').length).toBe(44 + 4000 * 32)
    expect(store.notes('b').enhanced).toBe('summary b')
  })
  it('can edit two timed transcripts with no audio, without manufacturing recordings', async () => {
    const result = await setup().apply('a', merge)
    if ('error' in result) throw new Error(result.error)
    expect(store.segments(result.ids[0]).at(-1)?.startMs).toBe(3000)
    expect(readdirSync(root)).toEqual([])
  })
  it('uses the native decoder across chunk boundaries, preserving a longer actual recording', async () => {
    mkdirSync(dir('a'))
    writeFileSync(join(dir('a'), 'me.m4a'), 'synthetic')
    const result = await setup(async function* () {
      yield new Float32Array(15000).fill(0.1)
      yield new Float32Array(18000).fill(-0.2)
    }).apply('a', split)
    if ('error' in result) throw new Error(result.error)
    const [a,b] = result.ids
    expect(sample(a, 'me', 937)).toBeGreaterThan(0)
    expect(sample(a, 'me', 938)).toBeLessThan(0)
    expect(sample(b, 'me', 0)).toBeLessThan(0)
    expect(bytes(b, 'me').length).toBe(44 + 17000 * 2)
  })
  it('excludes private and unfinished meetings from choices and rechecks both inputs', async () => {
    const edit = setup()
    expect(edit.choices('a')?.others.map(m => m.id)).toEqual(['b'])
    store.setPrivate('b', true)
    expect(edit.choices('a')?.others).toEqual([])
    expect(edit.choices('b')).toBeNull()
    expect(await edit.apply('a', merge)).toHaveProperty('error')
    expect(await edit.apply('b', split)).toHaveProperty('error')
    store.setPrivate('b', false)
    store.updateMeeting('b', { transcriptionPending: true })
    expect(edit.choices('a')?.others).toEqual([])
    expect(await edit.apply('a', merge)).toHaveProperty('error')
    store.updateMeeting('a', { state: 'recording' })
    expect(await edit.apply('a', split)).toHaveProperty('error')
    store.updateMeeting('a', { state: 'done' })
    store.trashMeeting('a')
    expect(await edit.apply('a', split)).toHaveProperty('error')
    expect(changed).not.toHaveBeenCalled()
  })
  it('cancels if a source becomes private during decoding and cleans up audio', async () => {
    mkdirSync(dir('a'))
    writeFileSync(join(dir('a'), 'me.ogg'), 'synthetic')
    const result = await setup(async function* () {
      yield new Float32Array(32000)
      store.setPrivate('a', true)
    }).apply('a', split)
    expect(result).toHaveProperty('error')
    expect(readdirSync(root)).toEqual(['a'])
    expect(store.db.prepare('select count(*) as n from meetings').get()?.n).toBe(2)
    expect(changed).not.toHaveBeenCalled()
  })
  it('rejects invalid IPC values, out-of-range cuts, duplicate IDs and unsupported inputs', async () => {
    const edit = setup()
    for (const arg of [null, {}, false, { kind:'split', atMs: -1 }, { kind:'split', atMs: 2000 },
      { kind:'split', atMs: NaN }, { kind:'split', atMs: '1' }, { kind:'merge', nextId:'a' }, { kind:'merge', nextId:'../b' }]) {
      expect(await edit.apply('a', arg)).toHaveProperty('error')
    }
    expect(await edit.apply('../a', split)).toHaveProperty('error')
    wav('a', 'me', 2000, 4)
    expect(await edit.apply('a', merge)).toHaveProperty('error')
    writeFileSync(join(dir('a'), 'me.1.wav'), 'not joined')
    expect(await edit.apply('a', split)).toHaveProperty('error')
    rmSync(join(dir('a'), 'me.1.wav'))
    writeFileSync(join(dir('a'), 'me.wav'), 'invalid')
    expect(await edit.apply('a', split)).toHaveProperty('error')
    expect(readdirSync(root)).toEqual(['a'])
    expect(store.meetings({ limit: 5 })).toHaveLength(2)
    expect(changed).not.toHaveBeenCalled()
  })
  it('rolls back both outputs on failure and never removes a source file', async () => {
    wav('a', 'me', 2000, 41)
    store.db.exec("CREATE TRIGGER fail_second BEFORE INSERT ON meetings WHEN new.started_at = 11000 BEGIN SELECT RAISE(ABORT, 'full'); END;")
    expect(await setup().apply('a', split)).toHaveProperty('error')
    expect(store.meetings({ limit: 5 })).toHaveLength(2)
    expect(readdirSync(root)).toEqual(['a'])
    expect(sample('a', 'me', 1)).toBe(41)
    expect(changed).not.toHaveBeenCalled()
  })
  it('refuses a missing native decoder instead of crashing or leaving partial audio', async () => {
    mkdirSync(dir('a'))
    writeFileSync(join(dir('a'), 'me.m4a'), 'synthetic')
    const edit = setup(file => helperDecode(join(root, 'missing-decoder'), file))
    expect(await edit.apply('a', split)).toEqual({ error: 'audio' })
    expect(readdirSync(root)).toEqual(['a'])
  })
})

it('validates elapsed time, including optional hours and fractional seconds', () => {
  expect(parseEditTime('1:02:03.4')).toBe(3723400)
  expect(parseEditTime('04:02')).toBe(242000)
  for (const text of ['-2:00', '11:60', '0:00', '03:12:75', '07:1', '00:13x', 'ab']) expect(parseEditTime(text)).toBeNull()
})
