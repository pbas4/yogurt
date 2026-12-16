import { aliases, blankRule, clean, localDay, seriesKey, type Recap, type Rule } from './assistant'
import type { Meeting } from './types'

type Metadata = Pick<Recap, 'title' | 'series' | 'attendees' | 'calendar' | 'durationMs'>

export function ruleMetadata(m: Meeting): Metadata {
  return {
    title: m.title,
    series: seriesKey(m.eventId),
    attendees: m.attendees,
    calendar: m.eventCalendarName || '',
    durationMs: Math.max(
      0,
      m.durationMs ??
        (m.endedAt ?? m.eventEndedAt ?? 0) - (m.endedAt != null ? m.startedAt : (m.eventStartedAt ?? m.startedAt)),
    ),
  }
}

// A comma in an older saved title was part of the literal search.
export const keywords = (r: Rule) => (r.multiple ? aliases(r.title) : [clean(r.title)].filter(Boolean))
export function hasConditions(r: Rule) {
  return !!(
    keywords(r).length ||
    aliases(r.exclude || '').length ||
    r.person.trim() ||
    r.calendar.trim() ||
    r.series ||
    r.minMinutes
  )
}
export function hasResult(r: Rule) {
  return !!(r.ignore?.length || [r.template, r.folder, r.words, r.role, r.focus].some((x) => x.trim()))
}

/** Used for both live selection and the unsaved preview. Do not copy attendee addresses into explanations. */
export function matchReasons(m: Metadata, r: Rule): string[] | undefined {
  const title = clean(m.title)
  const terms = keywords(r)
  const term = terms.find((t) => title.includes(t))
  const excluded = aliases(r.exclude || '')
  if ((terms.length && !term) || excluded.some((t) => title.includes(t))) return
  const reasons: string[] = []
  if (term) reasons.push('title contains “' + term + '”')
  if (excluded.length) reasons.push('no excluded title terms')
  if (r.person.trim()) {
    if (!m.attendees.some((p) => [p.name, p.email || ''].some((x) => clean(x) === clean(r.person)))) return
    reasons.push('attendee matched')
  }
  if (r.calendar.trim()) {
    if (clean(m.calendar) !== clean(r.calendar)) return
    reasons.push('calendar matched')
  }
  if (r.series) {
    if (r.series !== m.series) return
    reasons.push('recurring series matched')
  }
  if (r.minMinutes) {
    if (m.durationMs < r.minMinutes * 60000) return
    reasons.push('at least ' + r.minMinutes + ' min')
  }
  return reasons.length ? reasons : undefined
}

export function previewRules(meetings: Recap[], list: Rule[]) {
  const results = list.map(() => [] as { meeting: Recap; winner: number; reasons: string[] }[])
  for (const meeting of meetings) {
    let winner = -1
    list.forEach((rule, i) => {
      const reasons = matchReasons(meeting, rule)
      if (!reasons) return
      if (winner === -1 && hasResult(rule)) winner = i
      results[i].push({ meeting, winner, reasons })
    })
  }
  return results
}

type History = Pick<
  Recap,
  'title' | 'series' | 'startedAt' | 'calendar' | 'projects' | 'template' | 'durationMs' | 'attendees'
>
export function suggestRules(meetings: History[], list: Rule[]) {
  const groups = new Map<string, History[]>()
  for (const m of meetings) {
    const title = clean(m.title)
    if (!title || /^(untitled( meeting)?|new (meeting|note)|meeting|recording)$/.test(title)) continue
    const key = m.series ? 'series:' + m.series : JSON.stringify([title, clean(m.calendar)])
    if (!groups.has(key)) groups.set(key, [])
    groups.get(key)!.push(m)
  }
  return [...groups.values()]
    .flatMap((group) => {
      const first = group[0]
      const days = new Set(group.map((m) => localDay(m.startedAt))).size
      if (days < 2 || group.every((m) => list.some((r) => hasResult(r) && matchReasons(m, r)))) return []
      if (first.series.length > 200 || (!first.series && (first.title.length > 200 || first.calendar.length > 200)))
        return []
      const folder = first.projects.find((f) => group.every((m) => m.projects.includes(f)))
      const template = group.every((m) => m.template === first.template) ? first.template : ''
      const rule: Rule = {
        ...blankRule,
        series: first.series,
        title: first.series ? '' : first.title,
        multiple: false,
        calendar: first.series ? '' : first.calendar,
        template,
        folder: folder || first.title.trim().slice(0, 200),
      }
      return [{ rule, title: first.title, count: group.length, days, existingFolder: !!folder }]
    })
    .sort((a, b) => b.count - a.count)
}
