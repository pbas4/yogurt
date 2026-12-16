import { defaultAccess } from '../../shared/access'
import type { DatabaseSync } from 'node:sqlite'
import {
  blankProfile,
  blankRule,
  clean,
  actionSources,
  type Profile,
  type Rule,
  type Contact,
} from '../../shared/assistant'
import { hasConditions, hasResult, matchReasons, ruleMetadata } from '../../shared/meetingRules'
import { validTemplate } from '../../shared/summaryTemplates'
import { savedPeople, savePerson } from '../people'
import type { Store, Meeting } from '../store'

export function assistantTables(db: DatabaseSync) {
  db.exec(
    'CREATE TABLE IF NOT EXISTS assistant_config (name TEXT PRIMARY KEY, value TEXT NOT NULL);' +
      'CREATE TABLE IF NOT EXISTS assistant_profiles (person TEXT PRIMARY KEY REFERENCES saved_people(id) ON DELETE CASCADE, data TEXT NOT NULL);' +
      'CREATE TABLE IF NOT EXISTS assistant_tracked (meeting_id TEXT NOT NULL REFERENCES meetings(id) ON DELETE CASCADE, key TEXT NOT NULL, data TEXT NOT NULL, PRIMARY KEY (meeting_id,key));' +
      'CREATE TABLE IF NOT EXISTS assistant_cache (meeting_id TEXT PRIMARY KEY REFERENCES meetings(id) ON DELETE CASCADE, data TEXT NOT NULL);',
  )
  db.exec(`
    CREATE TRIGGER IF NOT EXISTS invalidate_action_owners AFTER UPDATE OF attendees,own_email ON meetings
      BEGIN DELETE FROM assistant_cache WHERE meeting_id=new.id; END;
    CREATE TABLE IF NOT EXISTS assistant_template_reason (
      meeting_id TEXT PRIMARY KEY REFERENCES meetings(id) ON DELETE CASCADE,
      template_id TEXT REFERENCES summary_templates(id) ON DELETE CASCADE, reason TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS assistant_folder_reason (
      meeting_id TEXT PRIMARY KEY REFERENCES meetings(id) ON DELETE CASCADE, folder_id TEXT NOT NULL, reason TEXT NOT NULL,
      FOREIGN KEY(folder_id,meeting_id) REFERENCES folder_meetings(folder_id,meeting_id) ON DELETE CASCADE);
  `)
  // The read-only approval checker needs the same effective scope as the app,
  // even before the first visit to AI app permissions.
  db.prepare("INSERT OR IGNORE INTO assistant_config VALUES ('access', ?)").run(JSON.stringify(defaultAccess))
  // Older findings can contain unsupported actions from summaries or casual speech.
  // Refresh only derived data. Historical review decisions and receipts stay intact.
  if (read<number | boolean>(db, 'actionEvidenceIndexed', false) !== 2) {
    db.exec('DELETE FROM assistant_cache')
    put(db, 'actionEvidenceIndexed', 2)
  }
  // An edit to any source invalidates the derived text, including hidden transcript lines.
  for (const [table, id, events] of [
    ['segments', 'meeting_id', ['INSERT', 'UPDATE', 'DELETE']],
    ['notes', 'meeting_id', ['INSERT', 'UPDATE OF enhanced,mine', 'DELETE']],
    ['meetings', 'id', ['UPDATE OF state,started_at,ended_at']],
    ['private_meetings', 'meeting_id', ['INSERT']],
  ] as const) {
    for (const ev of events) {
      const name = 'invalidate_' + table + '_' + ev.split(' ')[0]
      db.exec(
        'CREATE TRIGGER IF NOT EXISTS ' +
          name +
          ' AFTER ' +
          ev +
          ' ON ' +
          table +
          ' BEGIN DELETE FROM assistant_cache WHERE meeting_id=' +
          (ev === 'DELETE' ? 'old' : 'new') +
          '.' +
          id +
          '; END',
      )
    }
  }
}
export function read<T>(db: DatabaseSync, key: string, fallback: T): T {
  const r = db.prepare('SELECT value FROM assistant_config WHERE name=?').get(key)
  return r ? JSON.parse(String(r.value)) : fallback
}
export function put(db: DatabaseSync, key: string, value: unknown) {
  db.prepare('INSERT OR REPLACE INTO assistant_config VALUES (?,?)').run(key, JSON.stringify(value))
}
export function rules(s: Store): Rule[] {
  return read(s.db, 'rules', [])
}
function strings<T extends Record<string, unknown>>(value: T, base: Record<string, unknown>) {
  for (const k of Object.keys(base)) {
    const v = value[k]
    if (
      typeof base[k] === 'string' &&
      (typeof v !== 'string' ||
        v.length > (k === 'notes' ? 30000 : k === 'words' || k === 'aliases' ? 4000 : 200) ||
        v.includes('\0'))
    )
      throw Error('Invalid ' + k)
  }
}
export function setRules(s: Store, list: Rule[]) {
  if (!Array.isArray(list) || list.length > 200) throw Error('Invalid rules')
  for (const r of list) {
    strings(r, blankRule)
    if (
      !Number.isInteger(r.minMinutes) ||
      r.minMinutes < 0 ||
      r.minMinutes > 1440 ||
      (r.multiple !== undefined && typeof r.multiple !== 'boolean') ||
      (r.exclude !== undefined &&
        (typeof r.exclude !== 'string' || r.exclude.length > 200 || r.exclude.includes('\0'))) ||
      (r.ignore !== undefined &&
        (!Array.isArray(r.ignore) ||
          r.ignore.length > actionSources.length ||
          r.ignore.some((v) => !actionSources.includes(v)))) ||
      !hasConditions(r) ||
      !hasResult(r)
    )
      throw Error('A rule needs a condition and a result')
  }
  put(s.db, 'rules', list)
}
export function ruleSelection(m: Meeting, list: Rule[]) {
  const metadata = ruleMetadata(m)
  for (const [i, rule] of list.entries()) {
    const reasons = matchReasons(metadata, rule)
    if (reasons) return { rule, reason: 'Rule ' + (i + 1) + ' · ' + reasons.join(', ') }
  }
}
export function matchingRule(m: Meeting, list: Rule[]) {
  return ruleSelection(m, list)?.rule
}
export function autoFile(s: Store, id: string) {
  const m = s.meeting(id)
  if (!m || m.trashedAt != null || m.private || s.foldersOf(id).length) return
  const selection = ruleSelection(m, rules(s))
  const name = selection?.rule.folder.trim()
  if (!name || !selection) return
  const folder = s.folders().find((f) => clean(f.name) === clean(name)) ?? s.createFolder(name)
  s.addToFolder(folder.id, id)
  s.db.prepare('INSERT OR REPLACE INTO assistant_folder_reason VALUES (?,?,?)').run(id, folder.id, selection.reason)
}
export function contacts(s: Store): Contact[] {
  const rows = new Map(
    s.db
      .prepare('SELECT * FROM assistant_profiles')
      .all()
      .map((row) => [String(row.person), JSON.parse(String(row.data)) as Profile]),
  )
  return savedPeople(s.db).map((p) => ({ ...p, ...(rows.get(p.id) ?? blankProfile) }))
}
export function profile(s: Store, id: string, p: Profile) {
  strings(p, blankProfile)
  const { team, role, aliases, notes } = p
  s.db
    .prepare('INSERT OR REPLACE INTO assistant_profiles VALUES (?,?)')
    .run(id, JSON.stringify({ team, role, aliases, notes }))
}
export function mergePeople(s: Store, keep: string, other: string) {
  const people = contacts(s),
    a = people.find((p) => p.id === keep),
    b = people.find((p) => p.id === other)
  if (!a || !b || a === b) throw Error('Select two people')
  s.writeAtomically(() => {
    const combine = (...values: (string | null)[]) => [...new Set(values.filter(Boolean))].join(', ')
    profile(s, keep, {
      team: combine(a.team, b.team),
      role: combine(a.role, b.role),
      notes: [a.notes, b.notes].filter(Boolean).join('\n\n'),
      aliases: combine(a.aliases, b.name, b.aliases, b.email),
    })
    s.db.prepare('DELETE FROM saved_people WHERE id=?').run(other)
    if (!a.email && b.email && savePerson(s.db, a.id, { name: a.name, email: b.email })) throw Error('Address conflict')
  })
}
export function configuration(s: Store) {
  const { templates, selectedId } = s.summaryTemplates()
  return {
    version: 1,
    people: contacts(s).map(({ id, ...p }) => p),
    templates: templates.map(({ id, ...t }) => t),
    defaultTemplate: templates.find((t) => t.id === selectedId)?.name || '',
    rules: rules(s),
  }
}
export function restore(s: Store, data: ReturnType<typeof configuration>) {
  if (data.version !== 1 || !Array.isArray(data.templates) || !Array.isArray(data.people))
    throw Error('Invalid configuration')
  s.writeAtomically(() => {
    for (const t of data.templates) {
      if (!validTemplate(t)) throw Error('Invalid template')
      const id = s.summaryTemplates().templates.find((x) => clean(x.name) === clean(t.name))?.id
      s.saveSummaryTemplate({ id, name: t.name, instructions: t.instructions })
    }
    const selected = s.summaryTemplates().templates.find((t) => t.name === data.defaultTemplate)
    if (!selected && data.defaultTemplate !== '') throw Error('Missing default')
    s.chooseSummaryTemplate(selected?.id ?? '')
    for (const p of data.people) {
      const same = (x: Contact) =>
        p.email && x.email ? clean(x.email) === clean(p.email) : clean(x.name) === clean(p.name)
      const existing = contacts(s).find(same)
      if (savePerson(s.db, existing?.id ?? null, { name: p.name, email: p.email || existing?.email }))
        throw Error('Invalid or ambiguous contact')
      profile(s, existing?.id ?? contacts(s).find(same)!.id, p)
    }
    setRules(s, data.rules)
  })
}
