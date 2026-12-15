import { afterEach, beforeEach, expect, it } from 'vitest'
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, readdirSync, renameSync, symlinkSync, rmSync } from 'node:fs'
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
  jiraDraft,
  jiraLink,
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
it('exports accepted personal follow-ups in template form and never overwrites user metadata, next action or outcome', async () => {
  const target = { kind: 'action' as const, key }
  await expect(publishPreview(s, target)).rejects.toThrow()
  changeItem(s, key, 'Open')
  const p = await publishPreview(s, target)
  expect(p.file).toMatch(/^Work\/Tasks\//)
  expect(await publishNote(s, target, p.hash)).toBe('saved')
  const note = get(p.file)
  for (const field of [
    'type: task',
    'role: Developer',
    'status: Open',
    'owner: "[[Wiki/People/Bo Doe]]"',
    'requested_by: []',
    'raised_by: []',
    '## Next action',
    '## Outcome',
    'yogurt://meeting/' + id,
  ])
    expect(note).toContain(field)
  expect(note).toMatch(/created_on: "\d{4}-\d{2}-\d{2}"/)
  file(
    p.file,
    note.replace('status: Open', 'status: Waiting').replace('## Next action', '## Next action\nCustom next action') +
      '\nResolved',
  )
  const next = await publishPreview(s, target)
  await publishNote(s, target, next.hash)
  expect(get(p.file)).toContain('status: Waiting')
  expect(get(p.file)).toContain('Custom next action')
  expect(get(p.file)).toContain('Resolved')
})
it('refuses duplicates of completed or manually filed tasks', async () => {
  changeItem(s, key, 'Open')
  file('Work/Tasks/Existing.md', '---\nstatus: Done\n---\n# Something\n## Next action\nCheck CRM-42 & CRM-21')
  await expect(publishPreview(s, { kind: 'action', key })).rejects.toThrow(/existing/i)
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
it('uses only configured HTTPS Jira sites and reviewed accepted actions, with no arbitrary renderer-supplied URL', () => {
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
  expect(() => jiraDraft(s, key)).toThrow()
  changeItem(s, key, 'Open')
  const draft = jiraDraft(s, key)
  const url = new URL(jiraLink(s, key, draft))
  expect(url.origin).toBe('https://acme.atlassian.net')
  expect(url.searchParams.get('summary')).toBe('Check CRM-42 & CRM-21')
  expect(url.searchParams.get('pid')).toBe('101')
  expect(url.searchParams.get('issuetype')).toBe('23')
  expect(url.searchParams.get('description')).toContain('yogurt://meeting/' + id)
  expect(() => jiraLink(s, key, { ...draft, summary: 'changed' })).toThrow()
  s.setPrivate(id, true)
  expect(() => jiraLink(s, key, draft)).toThrow()
})
