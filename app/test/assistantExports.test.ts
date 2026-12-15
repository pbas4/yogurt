import { afterEach, beforeEach, expect, it } from 'vitest'
import {
  mkdtempSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
  readdirSync,
  renameSync,
  symlinkSync,
  rmSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { Store } from '../src/main/store'
import { savePerson, savedPeople } from '../src/main/people'
import { profile, setRules } from '../src/main/assistant/config'
import { attendance } from '../src/main/assistant/schedule'
import { changeItem, report, scan } from '../src/main/assistant/insights'
import { blankRule } from '../src/shared/assistant'
import {
  chooseVault,
  publishSettings,
  configurePublish,
  publishPreview,
  publishNote,
  acceptAction,
} from '../src/main/assistant/exports'

let s: Store, root: string, id: string, key: string
const person = { name: 'Sammie', email: 'sam@example.test' }
const prefs = { author: 'Bo Doe', jira: 'https://acme.atlassian.net/', projectId: '101', issueType: '23' }
const get = (path: string) => readFileSync(join(root, path), 'utf8')
function file(path: string, text: string) {
  const full = join(root, path)
  mkdirSync(dirname(full), { recursive: true })
  writeFileSync(full, text)
}
beforeEach(() => {
  s = new Store(':memory:')
  root = mkdtempSync(join(tmpdir(), 'assistant-publish-'))
  file('Wiki/People/Sam Lee.md', '---\ntype: person\naliases: []\n---')
  file('Wiki/People/Bo Doe.md', '---\ntype: person\n---')
  file('Wiki/People/Paul Brown.md', '---\ntype: person\naliases:\n  - Paul\n---')
  file('Wiki/People/Paul Lee.md', '---\ntype: person\naliases: [Paul]\n---')
  chooseVault(s, root)
  configurePublish(s, prefs)
  savePerson(s.db, null, { name: 'Sam Lee', email: person.email })
  profile(s, savedPeople(s.db)[0].id, { role: '', team: '', aliases: 'Sammie', notes: 'private profile notes' })
  setRules(s, [{ ...blankRule, title: 'Review', role: 'Developer' }])
  id = s.createMeeting({
    title: 'Review',
    startedAt: 10000,
    endedAt: 70000,
    eventId: null,
    app: null,
    attendees: [person, { name: 'Paul', email: null }],
    state: 'done',
  }).id
  attendance(s, id, person, true)
  s.addToFolder(s.createFolder('Web Platform').id, id)
  s.setNotes(id, { enhanced: '## Decisions\n- Ship CRM-42', mine: '- [ ] Check CRM-42 & CRM-21' })
  scan(s, prefs.author)
  key = report(s).items.find((i) => i.kind === 'action')!.key
})
afterEach(() => {
  s.close()
  rmSync(root, { force: true, recursive: true })
})

it('exports links to confirmed people, projects, roles and Jira with no guessed identity or private profile notes', async () => {
  const target = { kind: 'meeting' as const, id }
  const preview = await publishPreview(s, target)
  expect(preview.text).toContain('[[Wiki/People/Sam Lee]]')
  expect(preview.text).not.toContain('[[Wiki/People/Paul')
  expect(preview.text).toContain('Paul')
  expect(preview.text).not.toContain('private profile notes')
  expect(preview.text).toContain('[[Wiki/Initiatives/Web Platform]]')
  expect(preview.text).toContain('[[Wiki/Responsibilities/Developer]]')
  expect(preview.text).toContain('https://acme.atlassian.net/browse/CRM-42')
  expect(preview.text).toContain('yogurt://meeting/' + id)
  expect(readdirSync(join(root, 'Wiki'))).toEqual(['People'])
  expect(await publishNote(s, target, preview.hash)).toBe('saved')
  const same = await publishPreview(s, target)
  expect(await publishNote(s, target, same.hash)).toBe('unchanged')
  const moved = 'Wiki/Meetings/My custom title.md'
  renameSync(join(root, preview.file), join(root, moved))
  file(moved, get(moved) + '\nManual writing')
  s.setNotes(id, { mine: 'revised' })
  scan(s, prefs.author)
  const next = await publishPreview(s, target)
  expect(next.file).toBe(moved)
  expect(await publishNote(s, target, next.hash)).toBe('saved')
  expect(get(moved)).toContain('Manual writing')
  expect(get(moved)).toContain('revised')
  expect(get(moved)).not.toContain('Check CRM-42')
})
it('records only the exact approval and source for Codex without writing to the vault', async () => {
  file('Wiki/Log.md', '# History')
  expect(await acceptAction(s, key)).toMatchObject({ notice: expect.stringMatching(/Queued for Codex/) })
  expect(report(s).items.some((i) => i.key === key)).toBe(false)
  expect(get('Wiki/Log.md')).toEqual('# History')
  await expect(acceptAction(s, key)).rejects.toThrow()
  expect(readdirSync(root)).toEqual(['Wiki'])
  const receipt = JSON.parse(String(s.db.prepare('SELECT data FROM assistant_tracked WHERE key=?').get(key)?.data))
  expect(receipt).toMatchObject({
    handled: true,
    decision: 'approved',
    text: 'Check CRM-42 & CRM-21',
    sources: [id],
    vault: publishSettings(s).vault,
    approvalId: expect.any(String),
    distinctFrom: [],
  })
})
it('recognizes completed tasks across roles and preserves the entire note', async () => {
  const path = 'Work/Tasks/Archive/Existing.md'
  const text =
    '---\nstatus: Done\nrole: FE Lead\n---\n# Something\n## Next action\nCheck [CRM-42](https://example.test) & CRM-21.\n## Outcome\nFinished'
  file(path, text)
  expect(await acceptAction(s, key)).toMatchObject({ notice: expect.stringContaining(path) })
  expect(get(path)).toBe(text)
  expect(readdirSync(join(root, 'Work/Tasks'))).toEqual(['Archive'])
  expect(report(s).items.some((i) => i.key === key)).toBe(false)
})
it('checks shared tickets again before creating a distinct follow-up', async () => {
  file('Work/Tasks/A.md', '# Deploy CRM-42')
  const result = await acceptAction(s, key)
  if (!('matches' in result)) throw Error('Expected review')
  expect(result.matches).toHaveLength(1)
  expect(report(s).items.some((i) => i.key === key)).toBe(true)
  file('Work/Tasks/A.md', '# Release CRM-42')
  await expect(acceptAction(s, key, '', { hash: result.hash, use: 'separate' })).rejects.toThrow(/changed/)
  const fresh = await acceptAction(s, key)
  if (!('matches' in fresh)) throw Error('Expected review')
  await acceptAction(s, key, '', { hash: fresh.hash, use: 'separate' })
  expect(readdirSync(join(root, 'Work/Tasks'))).toHaveLength(1)
  expect(
    JSON.parse(String(s.db.prepare('SELECT data FROM assistant_tracked WHERE key=?').get(key)?.data)),
  ).toMatchObject({ decision: 'approved', distinctFrom: ['Work/Tasks/A.md'] })
})
it('leaves a suggestion pending after errors and cannot file a dismissed or private one', async () => {
  chooseVault(s, '')
  await expect(acceptAction(s, key)).rejects.toThrow(/vault/)
  chooseVault(s, root)
  changeItem(s, key, 'Dismissed')
  await expect(acceptAction(s, key)).rejects.toThrow()
  expect(readdirSync(root)).toEqual(['Wiki'])
})
it('checks privacy after asynchronous vault reads', async () => {
  const save = acceptAction(s, key)
  s.setPrivate(id, true)
  await expect(save).rejects.toThrow()
  expect(readdirSync(root)).toEqual(['Wiki'])
})
it('rejects source or disk changes between preview and write, and skips private meetings in the register', async () => {
  const target = { kind: 'register' as const }
  const p = await publishPreview(s, target)
  expect(p.text).toContain('Ship CRM-42')
  file(p.file, 'Unrelated')
  await expect(publishNote(s, target, p.hash)).rejects.toThrow()
  expect(get(p.file)).toBe('Unrelated')
  rmSync(join(root, p.file))
  const initial = await publishPreview(s, { kind: 'meeting', id })
  s.setPrivate(id, true)
  await expect(publishNote(s, { kind: 'meeting', id }, initial.hash)).rejects.toThrow()
  await expect(publishNote(s, target, p.hash)).rejects.toThrow()
  expect((await publishPreview(s, target)).text).not.toContain('Ship CRM-42')
})
it('refuses symlink folders and invalid target paths', async () => {
  mkdirSync(join(root, 'outside'))
  symlinkSync(join(root, 'outside'), join(root, 'Wiki', 'Meetings'), 'dir')
  await expect(publishPreview(s, { kind: 'meeting', id })).rejects.toThrow()
  await expect(publishPreview(s, { kind: 'meeting', id: '../bad' })).rejects.toThrow()
  expect(readdirSync(join(root, 'outside'))).toEqual([])
})
it('indexes a just-saved note and refuses to replace manual edits inside a generated section', async () => {
  const target = { kind: 'meeting' as const, id }
  s.setNotes(id, { mine: 'Just saved' })
  const p = await publishPreview(s, target)
  expect(p.text).toContain('Just saved')
  await publishNote(s, target, p.hash)
  const manual = get(p.file).replace('Just saved', 'Edited by hand')
  file(p.file, manual)
  await expect(publishPreview(s, target)).rejects.toThrow(/edits outside/)
  expect(get(p.file)).toEqual(manual)
})
it('requires a new confirmation after the reviewed content changes', async () => {
  const target = { kind: 'meeting' as const, id }
  const p = await publishPreview(s, target)
  s.setNotes(id, { mine: 'Different' })
  await expect(publishNote(s, target, p.hash)).rejects.toThrow(/Preview it again/)
  expect(readdirSync(join(root, 'Wiki'))).toEqual(['People'])
})
it('uses only configured HTTPS Jira sites for issue links', () => {
  expect(publishSettings(s).jira).toBe('https://acme.atlassian.net')
  for (const jira of [
    'http://example.test',
    'https://me:password@example.test',
    'javascript:alert(1)',
    'https://example.test/path',
    'https://example.test/?x=1',
  ]) {
    expect(() => configurePublish(s, { ...prefs, jira })).toThrow()
  }
})

it('reviews similar wording without a ticket and rechecks after the vault changes', async () => {
  s.setNotes(id, { mine: '- [ ] Send feedback to the design team by Friday' })
  scan(s, prefs.author)
  const action = report(s).items.find((i) => i.kind === 'action')!
  file('Work/Tasks/Feedback.md', '# Send design team feedback')
  const result = await acceptAction(s, action.key)
  if (!('matches' in result)) throw Error('Expected review')
  file('Work/Tasks/Manually added.md', '# ' + action.text)
  const saved = await acceptAction(s, action.key, '', { hash: result.hash, use: 'separate' })
  expect(saved).toMatchObject({ notice: expect.stringContaining('Manually added.md') })
  expect(readdirSync(join(root, 'Work/Tasks'))).toHaveLength(2)
})

it('rejects concurrent acceptance and recognizes a renamed task by its identifier', async () => {
  file('Work/Tasks/Elsewhere.md', '---\nyogurt-action: ' + key + '\nstatus: Waiting\n---\n# Renamed')
  const first = acceptAction(s, key)
  await expect(acceptAction(s, key)).rejects.toThrow(/being checked/)
  expect(await first).toMatchObject({ notice: expect.stringContaining('Elsewhere.md') })
  expect(readdirSync(join(root, 'Work/Tasks'))).toEqual(['Elsewhere.md'])
})

it('keeps unresolved legacy work available and replaces snapshots with text-free receipts', () => {
  const item = report(s).items.find((i) => i.key === key)!
  s.db.prepare('INSERT INTO assistant_tracked VALUES (?,?,?)').run(id, key, JSON.stringify(item))
  s.db.prepare('INSERT INTO assistant_config VALUES (?,?)').run('status:' + key, JSON.stringify({ status: 'Waiting' }))
  s.setNotes(id, { mine: '' })
  scan(s, prefs.author)
  expect(report(s).items.find((i) => i.key === key)?.status).toBe('Review')
  changeItem(s, key, 'Dismissed')
  expect(report(s).items.some((i) => i.key === key)).toBe(false)
  expect(JSON.parse(String(s.db.prepare('SELECT data FROM assistant_tracked WHERE key=?').get(key)?.data))).toEqual({
    handled: true,
    decision: 'dismissed',
    at: expect.any(Number),
  })
})

it('fails closed on an unreadable task tree', async () => {
  mkdirSync(join(root, 'Work'))
  symlinkSync(join(root, 'Wiki'), join(root, 'Work/Tasks'), 'dir')
  await expect(acceptAction(s, key)).rejects.toThrow(/linked/)
  expect(report(s).items.some((i) => i.key === key)).toBe(true)
})
