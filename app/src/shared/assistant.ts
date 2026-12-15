import type { CalEvent, Person, SavedPerson } from './types'

export const blankRule = {
  title: '',
  person: '',
  calendar: '',
  series: '',
  minMinutes: 0,
  folder: '',
  template: '',
  words: '',
  role: '',
  focus: '',
}
export type Rule = typeof blankRule
export const blankProfile = { team: '', role: '', aliases: '', notes: '' }
export type Profile = typeof blankProfile
export type Contact = SavedPerson & Profile
export const states = ['Review', 'Open', 'Waiting', 'Done', 'Dismissed'] as const
export const decisions = ['Proposed', 'Recorded', 'Superseded', 'Dismissed'] as const
export type Status = (typeof states)[number] | (typeof decisions)[number]
export type Evidence = {
  id: string
  title: string
  startedAt: number
  at: number | null
  quote: string
  origin: 'Transcript' | 'Summary' | 'My notes' | 'Previously accepted'
}
export type Item = {
  key: string
  kind: 'action' | 'decision'
  text: string
  status: Status
  due: string
  sources: Evidence[]
  replaces?: string
}
export type Recap = {
  id: string
  title: string
  series: string
  startedAt: number
  minutes: number
  attendees: Person[]
  confirmed: string[]
  projects: string[]
  role: string
  questions: string[]
  blockers: string[]
  wins: string[]
  topics: string[]
  tickets: string[]
}

export function seriesKey(id: string | null) {
  const match = id?.match(/^(.+)([:|])\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?Z$/)
  return match ? (match[2] === ':' ? match[1].replace(/\/RID=\d+$/, '') : match[1]) : ''
}
export const clean = (s: string) => s.normalize('NFKC').trim().toLowerCase().replace(/\s+/g, ' ')
export const aliases = (s: string) => s.split(/[,\n]/).map(clean).filter(Boolean)
export function matches(contact: Contact, p: Person) {
  const names = aliases(contact.aliases)
  if (p.email && (contact.email || names.some((n) => n.includes('@'))))
    return clean(p.email) === clean(contact.email || '') || names.includes(clean(p.email))
  return !!p.name && [clean(contact.name), ...names].includes(clean(p.name))
}
export function localDay(timestamp: number) {
  const d = new Date(timestamp)
  return [d.getFullYear(), String(d.getMonth() + 1).padStart(2, '0'), String(d.getDate()).padStart(2, '0')].join('-')
}
export function monday(at: number) {
  const d = new Date(at)
  d.setDate(d.getDate() - ((d.getDay() + 6) % 7))
  return d.setHours(0, 0, 0, 0)
}
export function nextWeek(at: number, offset = 1) {
  const d = new Date(monday(at))
  return d.setDate(d.getDate() + offset * 7)
}
const unique = (values: string[]) => [...new Set(values)]
export const ongoing = (a: Item) => a.kind === 'action' && (a.status === 'Open' || a.status === 'Waiting')
export const forMeeting = (items: Item[], id: string) => items.filter((i) => i.sources.some((s) => s.id === id))
export function digest(meetings: Recap[], items: Item[], at: number) {
  const start = monday(at),
    end = nextWeek(start)
  const week = meetings.filter((m) => m.startedAt >= start && m.startedAt < end)
  const related = items.filter((i) => i.sources.some((s) => week.some((m) => m.id === s.id)))
  const outstanding = items.filter((i) => ongoing(i) && i.sources.some((s) => s.startedAt < end))
  const repeated = week.flatMap((m) => unique([...m.questions, ...m.blockers].map(clean)))
  const group = (label: string, values: string[]) => [
    '',
    '## ' + label,
    ...(values.length ? unique(values).map((v) => '- ' + v) : ['No items found.']),
  ]
  const lines = [
    '# Week of ' + localDay(start),
    week.length + ' meetings · ' + week.reduce((n, m) => n + m.minutes, 0) + ' minutes',
  ]
  for (const name of unique(week.map((m) => [m.role, ...m.projects].filter(Boolean).join(' / ') || 'Other meetings'))) {
    const members = week.filter((m) => ([m.role, ...m.projects].filter(Boolean).join(' / ') || 'Other meetings') === name)
    lines.push(
      ...group(
        name,
        members.map((m) => '[' + m.title + '](yogurt://meeting/' + m.id + ') · ' + m.minutes + ' min'),
      ),
    )
  }
  return [
    ...lines,
    ...group(
      'Accomplishments',
      week.flatMap((m) => m.wins),
    ),
    ...group(
      'Decisions',
      related.filter((i) => i.status === 'Recorded').map((i) => i.text),
    ),
    ...group(
      'Outstanding commitments · current status',
      outstanding.map((i) => i.text + (i.due ? ' · ' + i.due : '')),
    ),
    ...group(
      'Needs review',
      related.filter((i) => i.status === 'Review').map((i) => i.text),
    ),
    ...group(
      'Blockers and dependencies',
      week.flatMap((m) => m.blockers),
    ),
    ...group(
      'Repeated open topics',
      repeated.filter((v, i) => repeated.indexOf(v) !== i),
    ),
    ...group(
      'Suggested priorities',
      outstanding
        .slice()
        .sort((a, b) => (a.due || 'z').localeCompare(b.due || 'z'))
        .slice(0, 5)
        .map((i) => 'Follow up on ' + i.text)
        .concat(week.flatMap((m) => m.questions).slice(0, 3)),
    ),
  ].join('\n')
}

import type { Access, Audit } from './access'
export type AssistantCommand =
  | { type: 'load' | 'access' | 'clearAudit' | 'backup' | 'restore' | 'readDigest' }
  | { type: 'permissions'; value: Access }
  | { type: 'rules'; list: Rule[] }
  | { type: 'profile'; id: string; value: Profile }
  | { type: 'merge'; id: string; other: string }
  | { type: 'attendance'; id: string; person: Person; present: boolean }
  | { type: 'item'; key: string; status: Status; replaces?: string }
export type AssistantState = {
  contacts: Contact[]
  rules: Rule[]
  items: Item[]
  meetings: Recap[]
  folders: { name: string; id: string }[]
  templates: string[]
  access: Access
  audit: Audit[]
  digestAt: number
  unread: boolean
  notice?: string
  pending: boolean
}
