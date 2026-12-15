import { isDeepStrictEqual } from 'node:util'
import { lstatSync } from 'node:fs'
import { join } from 'node:path'
import { contacts, put, read } from './config'
import { report, scan } from './insights'
import { isId } from '../ipcArgs'
import type { Store } from '../store'
import { meetingLink } from '../meetingLink'
import { escapeText } from '../../shared/markdown'
import { searchPersonKey } from '../../shared/searchPeople'
import { clock } from '../../shared/transcript'
import type { Item, Evidence, Recap } from '../../shared/assistant'
import type { JiraDraft, PublishFields, PublishPreview, PublishSettingsValue, PublishTarget } from '../../shared/publish'
import { checksum, filename, findNote, managed, personResolver, PublishError, vaultRoot, wiki, writeNote } from './vault'

export function publishSettings(s: Store, name = ''): PublishSettingsValue {
  const values = read(s.db, 'publish', { jira: '', projectId: '', issueType: '' })
  return { ...values, author: read<string>(s.db, 'owner', '') || name, vault: read(s.db, 'vault', '') }
}

/** Only a path picked by the native folder chooser can reach this function. */
export function chooseVault(s: Store, root: string) {
  put(s.db, 'vault', root ? vaultRoot(root) : '')
}

export function configurePublish(s: Store, fields: PublishFields) {
  if (
    !fields ||
    ['author', 'jira', 'projectId', 'issueType'].some((k) => typeof fields[k as keyof PublishFields] !== 'string')
  )
    throw new PublishError('Invalid export settings.')
  const { projectId, issueType } = fields
  const author = fields.author.trim(),
    jira = fields.jira.trim().replace(/\/$/, '')
  if (author.length > 200 || /[\r\n\0]/.test(author)) throw new PublishError('Enter your name on one line.')
  if (
    jira &&
    (jira.length > 255 ||
      !/^https:\/\/[a-z\d][a-z\d.-]*\.[a-z]+$/i.test(jira) ||
      new URL(jira).origin !== jira.toLowerCase())
  ) {
    throw new PublishError('Use the HTTPS site address without a path, credentials or query.')
  }
  if ([projectId, issueType].some((n) => n && !/^[1-9]\d{0,14}$/.test(n)))
    throw new PublishError('Jira project and issue type IDs must be positive numbers.')
  s.writeAtomically(() => {
    if (read(s.db, 'owner', '') !== author) s.db.exec('DELETE FROM assistant_cache')
    put(s.db, 'owner', author)
    put(s.db, 'publish', { jira: jira.toLowerCase(), projectId, issueType })
  })
}

type Report = ReturnType<typeof report>
function accepted(data: Report, key: string) {
  const item = data.items.find((i) => i.key === key && i.kind === 'action' && ['Open', 'Waiting', 'Done'].includes(i.status))
  if (!item || !item.sources.length) throw new PublishError('Choose an accepted action from a public meeting.')
  return item
}

export function jiraDraft(s: Store, key: string): JiraDraft {
  const { jira, projectId, issueType } = publishSettings(s)
  if (!jira || !projectId || !issueType) throw new PublishError('Configure the Jira site and both numeric IDs first.')
  const item = accepted(report(s), key)
  return {
    site: jira,
    projectId,
    issueType,
    summary: Array.from(item.text.replace(/\s+/g, ' ')).slice(0, 255).join(''),
    description: [item.text, '', ...item.sources.map((e) => meetingLink(e.id))].join('\n'),
  }
}

/** The renderer can only open the reviewed draft, never supply a destination. Jira still requires manual submission. */
export function jiraLink(s: Store, key: string, reviewed: JiraDraft): string {
  const draft = jiraDraft(s, key)
  if (!isDeepStrictEqual(draft, reviewed)) throw new PublishError('The draft changed. Preview it again.')
  const url = new URL('/secure/CreateIssueDetails!init.jspa', draft.site)
  url.search = new URLSearchParams({
    pid: draft.projectId,
    issuetype: draft.issueType,
    summary: draft.summary,
    description: draft.description,
  }).toString()
  if (url.href.length > 8000) throw new PublishError('This draft is too long for a link. Copy the text into Jira instead.')
  return url.href
}

const amsterdamDay = (at: number) => new Date(at).toLocaleDateString('sv-SE', { timeZone: 'Europe/Amsterdam' })
const unique = (values: string[]) => [...new Set(values.filter(Boolean))]
const literal = (text: string) =>
  escapeText(text)
    .replace(/</g, '&lt;')
    .replace(/`/g, '&#96;')
    .replace(/[\r\n]+/g, ' ')
const sources = (items: Evidence[]) =>
  items
    .map(
      (e) =>
        '- [' +
        literal(e.title) +
        '](' +
        meetingLink(e.id) +
        ') · ' +
        amsterdamDay(e.startedAt) +
        ' · ' +
        e.origin +
        (e.at == null ? '' : ' ' + clock(e.at)),
    )
    .join('\n')
const links = (meetings: Recap[], site: string) =>
  [
    ...unique(meetings.flatMap((m) => m.projects.map((p) => wiki('Wiki/Initiatives', p)))),
    ...unique(meetings.map((m) => wiki('Wiki/Responsibilities', m.role))),
    ...unique(meetings.flatMap((m) => m.tickets))
      .filter((k) => /^[A-Z][A-Z0-9_]+-\d+$/.test(k))
      .map((k) => (site ? '[' + k + '](' + site + '/browse/' + k + ')' : k)),
  ].join(' · ')
const textSection = (title: string, value: string) =>
  value.trim()
    ? '## ' +
      title +
      '\n\n' +
      value
        .replace(/<\/?mine>/g, '')
        .split('\n')
        .map((line) => '> ' + literal(line))
        .join('\n')
    : ''

function decisions(items: Item[]) {
  return items
    .filter((i) => i.kind === 'decision' && i.status !== 'Dismissed')
    .map((i) => {
      const prev = items.find(
        (other) => other.kind === 'decision' && other.key === i.replaces && other.status !== 'Dismissed',
      )
      return ['### ' + i.status + ' · ' + literal(i.text), prev ? 'Replaces ' + literal(prev.text) : '', sources(i.sources)]
        .filter(Boolean)
        .join('\n\n')
    })
    .join('\n\n')
}

const directories = { meeting: 'Wiki/Meetings', action: 'Work/Tasks', register: 'Wiki/Decisions' }
type PersonLink = Awaited<ReturnType<typeof personResolver>>
function build(s: Store, target: PublishTarget, people: PersonLink, settings: PublishSettingsValue) {
  const data = report(s)
  if (target.kind === 'meeting') {
    const m = data.meetings.find((meeting) => meeting.id === target.id)
    if (!m || !isId(m.id)) throw new PublishError('This meeting is private, missing or still being indexed.')
    const { mine, enhanced } = s.notes(m.id)
    const present: string[] = [],
      invited: string[] = [],
      unresolved: string[] = []
    for (const person of m.attendees) {
      const match = people(person)
      const list = m.confirmed.includes(searchPersonKey(person)) ? present : invited
      if (match) list.push(match)
      else {
        list.push(literal(person.name))
        unresolved.push(literal(person.name))
      }
    }
    const body = [
      '# ' + literal(m.title),
      amsterdamDay(m.startedAt) + ' · [Open in Yogurt](' + meetingLink(m.id) + ')',
      present.length && '**Confirmed participants** ' + unique(present).join(', '),
      invited.length && '**Attendance unconfirmed** ' + unique(invited).join(', '),
      unresolved.length && '**Check names** ' + unique(unresolved).join(', '),
      links([m], settings.jira),
      textSection('Yogurt summary', enhanced ?? ''),
      textSection('My notes', mine),
    ]
    return {
      key: m.id,
      title: amsterdamDay(m.startedAt) + ' ' + m.title,
      header: ['---', 'type: meeting', 'yogurt-id: ' + m.id, '---'].join('\n'),
      body: body.filter(Boolean).join('\n\n'),
    }
  }
  if (target.kind === 'action') {
    const item = accepted(data, target.key)
    const meetings = data.meetings.filter((m) => item.sources.some((e) => e.id === m.id))
    const roles = unique(meetings.map((m) => m.role))
    const role = roles.length === 1 && ['FE Lead', 'Developer'].includes(roles[0]) ? roles[0] : ''
    const author = people({ name: settings.author, email: null })
    if (!author) throw new PublishError('Set your name to a unique existing Wiki/People note or alias.')
    const header = [
      '---',
      'type: task',
      'created_on: "' + amsterdamDay(Date.now()) + '"',
      'status: ' + item.status,
      'role: ' + role,
      'owner: ' + JSON.stringify(author),
      'requested_by: []',
      'raised_by: []',
      'people: []',
      'priority:',
      'follow_up_on:',
      item.due ? 'due: ' + item.due : 'due:',
      'done_date:',
      'waiting_on:',
      'initiative:',
      'yogurt-action: ' + item.key,
      '---',
      '',
      '# ' + literal(item.text),
      '',
      '## Next action',
      '',
      literal(item.text),
    ].join('\n')
    return {
      key: item.key,
      title: item.text,
      header,
      body: ['## Sources', sources(item.sources), links(meetings, settings.jira)].filter(Boolean).join('\n\n'),
    }
  }
  return {
    key: 'decisions',
    title: 'Yogurt decisions',
    header: '# Decision register',
    body: decisions(data.items) || 'No public decisions.',
  }
}

async function prepare(s: Store, target: PublishTarget, name: string) {
  if (!target || !['meeting', 'action', 'register'].includes(target.kind)) throw new PublishError('Invalid export.')
  if (target.kind === 'meeting' && !isId(target.id)) throw new PublishError('Invalid meeting.')
  const settings = publishSettings(s, name)
  const root = vaultRoot(settings.vault)
  if (target.kind === 'meeting') scan(s, settings.author, 1, target.id)
  else if (scan(s, settings.author, 20) === 20)
    throw new PublishError('Wait for older meetings to finish indexing and preview again.')
  const dir = directories[target.kind]
  const people = target.kind === 'register' ? () => '' : await personResolver(root, contacts(s))
  const initial = build(s, target, people, settings)
  const marker = '<!-- yogurt:' + target.kind + ':' + initial.key
  const old = await findNote(root, dir, target, marker, initial.title)
  const file =
    old?.file ??
    dir + '/' + filename(initial.title) + (target.kind === 'register' ? '' : ' - ' + initial.key.slice(0, 12)) + '.md'
  if (!old && lstatSync(join(root, file), { throwIfNoEntry: false }))
    throw new PublishError('A note already has this name. It was left unchanged.')
  // Vault reads can take time. Rebuild after the last await so a newly private meeting can never be published.
  const current = build(s, target, people, publishSettings(s, name))
  if (!isDeepStrictEqual(initial, current) || !isDeepStrictEqual(settings, publishSettings(s, name)))
    throw new PublishError('The export changed. Preview it again.')
  const section = managed(old?.text, marker, current.body)
  const next = old ? section : current.header + '\n\n' + section + (target.kind === 'action' ? '\n\n## Outcome' : '') + '\n'
  const hash = checksum(JSON.stringify([root, file, old?.text, next]))
  const preview: PublishPreview = { file, hash, update: !!old, text: old ? current.body : next }
  return { root, preview, next, old: old?.text }
}

export async function publishPreview(s: Store, target: PublishTarget, name = '') {
  return (await prepare(s, target, name)).preview
}
export async function publishNote(s: Store, target: PublishTarget, hash: string, name = '') {
  const { root, preview, next, old } = await prepare(s, target, name)
  if (preview.hash !== hash) throw new PublishError('The note changed. Preview it again.')
  if (next === old) return 'unchanged' as const
  writeNote(root, preview.file, old, next)
  return 'saved' as const
}
