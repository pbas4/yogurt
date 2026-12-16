import { createHash } from 'node:crypto'
import { casual } from 'chrono-node/en'
import { commitment, concrete, ownerNames, spokenEvidence } from './actionEvidence'
import {
  localDay,
  type ActionSource,
  decisions,
  clean,
  type Status,
  type Item,
  type Evidence,
  type Recap,
} from '../../shared/assistant'
import { ruleMetadata } from '../../shared/meetingRules'
import type { Store, Meeting } from '../store'
import { publicMeeting } from '../privateMeetings'
import { matchingRule, rules, put, read } from './config'

// Evidence may be a transcript quote even when the summary was the source of the suggestion.
type Candidate = Item & { detectedBy?: ActionSource }
type Findings = Pick<Recap, 'topics' | 'questions' | 'blockers' | 'wins' | 'tickets'> & { candidates: Candidate[] }
const identity = (s: string) =>
  clean(s)
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
const hash = (text: string) => createHash('sha256').update(text).digest('hex')
const placeholder = /^(?:not specified|none|none recorded|no (?:actions?|decisions?|blockers?)\b.*|n\/a|tbd)[.!]?$/i
function deadline(text: string, start: number) {
  const cue = text.match(
    /\b(?:by|before|due(?: on)?|on|until)\s*:?\s+(.{2,48})|\b(today|tomorrow|next (?:monday|tuesday|wednesday|thursday|friday|saturday|sunday))\b/i,
  )
  const date = cue && casual.parse(cue[1] || cue[2], new Date(start), { forwardDate: true })[0]
  return date && date.index === 0 && (date.start.isCertain('day') || date.start.isCertain('weekday'))
    ? localDay(+date.start.date())
    : ''
}
function analyze(s: Store, m: Meeting, owner: string): Findings {
  const { enhanced, mine } = s.notes(m.id)
  const candidates = new Map<string, Candidate>()
  const findings: Findings = { questions: [], blockers: [], topics: [], wins: [], tickets: [], candidates: [] }
  const transcript = s.segments(m.id)
  const names = ownerNames(owner, m)
  const spoken = spokenEvidence(transcript, names)
  const normalized = transcript.map((l) => ' ' + identity(l.text) + ' ')
  const checked = new Set<string>()
  const keys = new Set<string>()
  const collect = (text: string) => {
    for (const t of text.match(/\b[A-Z][A-Z0-9_]+-\d+\b/g) ?? []) keys.add(t)
  }
  const add = (kind: Item['kind'], raw: string, quote: string, origin: ActionSource, at: number | null = null) => {
    const text = raw.trim().replace(commitment, '').trim()
    if (text.length < 3 || placeholder.test(text) || !identity(text)) return
    const key = hash(kind + ':' + identity(text))
    const detectedBy = origin
    let reason: Evidence['reason']
    if (kind === 'action') {
      if (origin === 'My notes') {
        if (!concrete(text, true)) return
        reason = 'Your unchecked note'
      } else {
        const match = spoken.find(text)
        if (!match) return
        reason = match.promise ? 'Your spoken commitment' : 'Request addressed to you'
        origin = 'Transcript'
        quote = match.line.text
        at = match.line.startMs
      }
    }
    const index = kind === 'action' ? key + detectedBy : key
    // Prefer a verbatim transcript passage, but don't infer evidence from fuzzy or ambiguous matches.
    if (kind === 'decision' && at === null && text.length >= 12) {
      const needle = ' ' + identity(text) + ' '
      const match = normalized.findIndex((line) => line.includes(needle))
      if (match >= 0 && !normalized.slice(match + 1).some((line) => line.includes(needle))) {
        const line = transcript[match]
        origin = 'Transcript'
        quote = line.text
        at = line.startMs
      }
    }
    const source = { id: m.id, title: m.title, startedAt: m.startedAt, at, quote, origin, reason }
    if (!candidates.has(index))
      candidates.set(index, {
        detectedBy,
        kind,
        text,
        key,
        status: kind === 'decision' ? 'Recorded' : 'Review',
        due: kind === 'action' ? deadline(text, m.startedAt) : '',
        sources: [source],
      })
  }
  for (const seg of transcript) collect(seg.text)
  for (const { line, promise, action } of spoken.entries) {
    if (promise) add('action', action, line.text, 'Transcript', line.startMs)
  }
  const owners = ['you', 'me', ...names]
  for (const [origin, md] of [
    ['Summary', enhanced || ''],
    ['My notes', mine],
  ] as const) {
    let section = ''
    collect(md)
    for (const raw of md.split('\n')) {
      const line = raw.trim().replace(/\*\*/g, '')
      if (/^#+\s/.test(line)) {
        section = clean(line.replace(/^#+\s+/, ''))
        if (/^###/.test(line)) findings.topics.push(line.replace(/^#+\s+/, ''))
        continue
      }
      const body = line
        .replace(/^([-*+]|\d+[.)])\s+/, '')
        .replace(/^\[ \]\s*/, '')
        .trim()
      if (origin === 'My notes' && /^\[x\] /i.test(body)) {
        const done = body.slice(4).trim()
        const label = done.match(/^([^:]{1,80}):\s+(.+)/)
        const text = label && owners.includes(clean(label[1])) ? label[2] : done
        checked.add(hash('action:' + identity(text.replace(commitment, ''))))
      }
      if (!body || placeholder.test(body) || /^\[x\]/i.test(body)) continue
      const label = body.match(/^([^:]{1,80}):\s+(.+)/)
      const task = /^[-*+] \[ \]/.test(line)
      const table = body
        .split('|')
        .map((v) => v.trim())
        .filter(Boolean)
      if (origin === 'Summary' && body.startsWith('|') && owners.includes(clean(table[1] || ''))) {
        add('action', table[0] + (table[2] && !placeholder.test(table[2]) ? ' by ' + table[2] : ''), raw, origin)
      } else if (
        label &&
        owners.includes(clean(label[1])) &&
        (task ||
          (origin === 'Summary' &&
            /action|follow.up|next step|commitment|agreement|accountability|after stand/.test(section)))
      ) {
        add('action', label[2], raw, origin)
      } else if (
        task &&
        !label &&
        (origin === 'My notes' || /^(my|your) (?:actions?|follow.ups?|next steps?|tasks?|commitments?)\b/.test(section))
      ) {
        add('action', body, raw, origin)
      } else if (
        !body.endsWith('?') &&
        /decision|agreed standards/.test(section) &&
        !/\b(propos\w*|tentative|maybe|undecided|considering|no decision|pending)\b/i.test(body)
      ) {
        add('decision', body, raw, origin)
      } else if (/question|revisit|next 1-on-1/.test(section) || body.endsWith('?')) findings.questions.push(body)
      else if (/risk|blocker|dependencies|got in the way/.test(section)) findings.blockers.push(body)
      else if (
        /progress|wins|worked|accomplish|completed|updates/.test(section) &&
        !/\b(will|plan to|next)\b/i.test(body)
      )
        findings.wins.push(body)
      else if (/topic|discussion|scope|knowledge sharing/.test(section)) findings.topics.push(body)
    }
  }
  return { ...findings, candidates: [...candidates.values()].filter((i) => !checked.has(i.key)), tickets: [...keys] }
}
const eligible = "m.trashed_at IS NULL AND m.state IN ('stopped','done') AND " + publicMeeting('m.id')
export function scan(s: Store, owner: string, limit = 20, id?: string) {
  const pending = s.db
    .prepare(
      'SELECT m.id FROM meetings m LEFT JOIN assistant_cache c ON c.meeting_id=m.id WHERE c.meeting_id IS NULL AND ' +
        eligible +
        ' AND (? IS NULL OR m.id=?) ORDER BY m.started_at DESC LIMIT ?',
    )
    .all(id ?? null, id ?? null, limit)
  for (const { id } of pending) {
    const m = s.meeting(String(id))!
    const data = analyze(s, m, owner)
    s.db.prepare('INSERT OR REPLACE INTO assistant_cache VALUES(?,?)').run(m.id, JSON.stringify(data))
  }
  return pending.length
}
export function report(s: Store) {
  const items = new Map<string, Item>(),
    meetings: Recap[] = []
  const list = rules(s)
  const confirmed = read<Record<string, string[]>>(s.db, 'confirmed', {})
  for (const row of s.db
    .prepare(
      'SELECT m.id,c.data FROM meetings m JOIN assistant_cache c ON c.meeting_id=m.id WHERE ' +
        eligible +
        ' ORDER BY m.started_at DESC,m.id',
    )
    .all()) {
    const m = s.meeting(String(row.id))!
    const { candidates, ...facts } = JSON.parse(String(row.data)) as Findings
    const handled = new Set<string>()
    for (const old of s.db.prepare('SELECT key,data FROM assistant_tracked WHERE meeting_id=?').all(m.id)) {
      const saved = JSON.parse(String(old.data))
      if (saved.handled) handled.add(String(old.key))
      // Older versions kept snapshots of accepted tasks. Offer unfinished work for filing once.
      else if (!candidates.some((item) => item.key === old.key)) candidates.push(saved)
    }
    const rule = matchingRule(m, list)
    const seen = new Set<string>()
    for (const { detectedBy, ...item } of candidates) {
      if (item.kind === 'action' && rule?.ignore?.length && (!detectedBy || rule.ignore.includes(detectedBy))) continue
      if (seen.has(item.key)) continue
      seen.add(item.key)
      const prior =
        item.kind === 'action'
          ? read<{ status?: Status | 'Open' | 'Waiting' | 'Done'; replaces?: string }>(s.db, 'status:' + item.key, {})
          : {}
      if (item.kind === 'action' && (handled.has(item.key) || prior.status === 'Done' || prior.status === 'Dismissed'))
        continue
      const existing = items.get(item.key)
      const source = item.sources[0]
      source.title = m.title
      if (existing) existing.sources.push(source)
      else if (item.kind === 'action') items.set(item.key, { ...item, status: 'Review' })
      else items.set(item.key, { ...item, ...read(s.db, 'status:' + item.key, {}) })
    }
    meetings.push({
      ...facts,
      id: m.id,
      ...ruleMetadata(m),
      template: s.summaryTemplate(m.id)?.name || '',
      startedAt: m.startedAt,
      minutes: Math.max(0, Math.round((m.durationMs ?? (m.endedAt ?? m.startedAt) - m.startedAt) / 60000)),
      confirmed: confirmed[m.id] ?? [],
      projects: s.foldersOf(m.id).map((f) => f.name),
      role: rule?.role || '',
    })
  }
  return { meetings, items: [...items.values()] }
}
// Old handled-only receipts never authorize filing. Only a new, explicit acceptance carries an approval.
type Resolution =
  | { decision: 'dismissed' | 'covered' }
  | {
      decision: 'approved'
      approvalId: string
      vault: string
      text: string
      sources: string[]
      distinctFrom: string[]
    }
export function clearSuggestion(s: Store, item: Item, resolution: Resolution) {
  const receipt = JSON.stringify({ handled: true, at: Date.now(), ...resolution })
  const save = s.db.prepare('INSERT OR REPLACE INTO assistant_tracked VALUES (?,?,?)')
  s.writeAtomically(() => {
    for (const source of item.sources) save.run(source.id, item.key, receipt)
    s.db.prepare('DELETE FROM assistant_config WHERE name=?').run('status:' + item.key)
  })
}

export function changeItem(s: Store, key: string, status: Status, replaces?: string) {
  const all = report(s).items
  const item = all.find((i) => i.key === key)
  if (item?.kind === 'action' && status === 'Dismissed' && !replaces)
    return clearSuggestion(s, item, { decision: 'dismissed' })
  if (item?.kind !== 'decision' || !([...decisions] as string[]).includes(status)) throw Error('Unknown item or status')
  if (replaces) {
    const prev = all.find((i) => i.key === replaces)
    if (
      !prev ||
      prev === item ||
      prev.kind !== 'decision' ||
      item.kind !== 'decision' ||
      prev.status !== 'Recorded' ||
      status !== 'Recorded'
    )
      throw Error('Invalid decision')
    put(s.db, 'status:' + prev.key, { status: 'Superseded', replaces: prev.replaces })
  }
  put(s.db, 'status:' + key, { status, replaces: replaces || item.replaces })
}
