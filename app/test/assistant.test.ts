import { expect, test } from 'vitest'
import { Store } from '../src/main/store'
import { saveMeetingPeople, savePerson, savedPeople } from '../src/main/people'
import { meetingWords } from '../src/main/vocab'

const event = {
  title: 'CRM standup',
  eventId: 'team:2026-03-16T08:00:00Z',
  state: 'recording' as const,
  startedAt: Date.parse('2026-03-16T08:00:00Z'),
  endedAt: null,
  app: null,
  attendees: [{ name: 'Sam Lee', email: 'sam@example.org' }],
  eventCalendarName: 'Team',
}
const rule = {
  title: 'CRM',
  person: 'sam@example.org',
  calendar: 'Team',
  series: 'team',
  minMinutes: 10,
  folder: 'Work',
  template: 'Project',
  words: 'Yogurt, OTel',
  role: 'Developer',
  focus: 'blockers',
}
const stop = { state: 'done' as const, endedAt: event.startedAt + 900000 }
function example() {
  const s = new Store(':memory:')
  s.saveSummaryTemplate({ name: 'Project', instructions: 'Outline' })
  s.saveSummaryTemplate({ name: 'Other', instructions: 'List' })
  return s
}
test('rules use all criteria, preserve manual choices and support vocabulary by folder', async () => {
  const s = example()
  const a = await import('../src/main/assistant/config')
  a.setRules(s, [rule])
  const m = s.createMeeting({ ...event, eventEndedAt: event.startedAt + 900000, eventStartedAt: event.startedAt })
  expect(s.summaryTemplate(m.id)?.name).toBe('Project')
  expect(meetingWords(s.meeting(m.id)!).jargon).toContain('OTel')
  const other = s.summaryTemplates().templates.find((t) => t.name === 'Other')!
  s.chooseSummaryTemplate(other.id, m.id)
  s.updateMeeting(m.id, stop)
  expect(s.summaryTemplate(m.id)?.id).toBe(other.id)
  expect(s.foldersOf(m.id).map((f) => f.name)).toEqual(['Work'])
  const n = s.createMeeting({ ...event, attendees: [] })
  s.updateMeeting(n.id, stop)
  expect(s.summaryTemplate(n.id)).toBeUndefined()
  const p = s.createMeeting(event)
  s.updateMeeting(p.id, stop)
  expect(s.summaryTemplate(p.id)?.name).toBe('Project')
})
test('review suggestions use exact evidence, exclude other people and group repeated actions before dismissal', async () => {
  const a = await import('../src/main/assistant/insights')
  const s = example()
  const make = () => {
    const m = s.createMeeting(event)
    s.addSegments([
      {
        meetingId: m.id,
        track: 'me',
        speaker: 'me',
        startMs: 1500,
        endMs: 3800,
        text: "I'll send the report by Friday.",
      },
      {
        meetingId: m.id,
        track: 'them',
        speaker: 'Sam',
        startMs: 4100,
        endMs: 5500,
        text: "I'll deploy the fix tomorrow.",
      },
    ])
    s.setNotes(m.id, {
      enhanced:
        '## Decisions made\n- Adopt blue\n## My action items\n- [ ] Send the report by Friday.\n## Risks and blockers\n- Budget\n## Open questions\n- Launch?\n## Progress\n- Shipped CRM-123',
    })
    s.updateMeeting(m.id, stop)
    return m
  }
  const m = make()
  a.scan(s, 'Pol')
  const first = a.report(s).items.find((x) => x.kind === 'action')!
  expect(first).toMatchObject({ status: 'Review', due: '2026-03-20' })
  expect(first.sources[0]).toMatchObject({ quote: "I'll send the report by Friday.", at: 1500, id: m.id })
  expect(() => a.changeItem(s, first.key, 'Waiting' as never)).toThrow()
  const n = make()
  a.scan(s, 'Pol')
  const { items, meetings } = a.report(s)
  expect(items.filter((x) => x.kind === 'action')).toHaveLength(1)
  expect(items.find((x) => x.kind === 'action')).toMatchObject({ status: 'Review', sources: [{}, {}] })
  expect(items.some((x) => x.kind === 'decision')).toBeTruthy()
  expect(meetings[0].questions).toContain('Launch?')
  const { digest } = await import('../src/shared/assistant')
  expect(digest(meetings, items, event.startedAt)).toContain('Shipped CRM-123')
  a.changeItem(s, first.key, 'Dismissed')
  expect(a.report(s).items.some((i) => i.kind === 'action')).toBe(false)
  expect(digest(meetings, a.report(s).items, event.startedAt)).not.toContain('send the report')
  s.trashMeeting(m.id)
  s.trashMeeting(n.id)
  expect(a.report(s).items).toEqual([])
})
test('merge aliases, retain personal notes, restore independently without recording content', async () => {
  const a = await import('../src/main/assistant/config')
  const s = example()
  savePerson(s.db, null, event.attendees[0])
  savePerson(s.db, null, { name: 'Samuel', email: null })
  const [p, q] = savedPeople(s.db)
  a.profile(s, p.id, { role: 'Lead', team: 'CRM', aliases: 'Sammie', notes: 'ask about training' })
  a.mergePeople(s, p.id, q.id)
  const m = s.createMeeting({ ...event, ...stop, attendees: [q] })
  expect(saveMeetingPeople(s, m.id, [])).toBe(0)
  a.setRules(s, [rule])
  const data = a.configuration(s)
  expect(JSON.stringify(data)).not.toContain('CRM standup')
  const fresh = new Store(':memory:')
  a.restore(fresh, data)
  expect(a.configuration(fresh)).toEqual(data)
  expect(() => a.restore(fresh, { ...data, rules: [{} as typeof rule] })).toThrow()
  expect(a.configuration(fresh)).toEqual(data)
})

test('refresh on Friday, invalidate on source edits and privacy, track confirmed attendance', async () => {
  const { tick, attendance } = await import('../src/main/assistant/schedule')
  const s = example()
  const m = s.createMeeting({ ...event, ...stop })
  s.setNotes(m.id, { enhanced: '## Decisions\n- Choose A' })
  const fri = +new Date(2026, 2, 20, 16)
  expect(tick(s, 'Pol', fri - 86400000)).toBe('')
  expect(tick(s, 'Pol', fri)).toContain('Choose A')
  expect(tick(s, 'Pol', fri)).toBe('')
  attendance(s, m.id, event.attendees[0], true)
  const { report } = await import('../src/main/assistant/insights')
  expect(report(s).meetings[0].confirmed).toHaveLength(1)
  s.setNotes(m.id, { enhanced: '## Decisions\n- Choose B' })
  tick(s, 'Pol', fri)
  expect(report(s).items.map((x) => x.text)).toEqual(['Choose B'])
  s.setPrivate(m.id, true)
  expect(report(s).meetings).toHaveLength(0)
  expect(() => attendance(s, m.id, event.attendees[0], false)).toThrow()
})

test('match a summary to the actual assigned transcript sentence, keep dismissed suggestions hidden after rewriting', async () => {
  const { scan, report, changeItem } = await import('../src/main/assistant/insights')
  const s = example()
  const m = s.createMeeting({ ...event, ...stop })
  const quote = 'Pol, please review the component guidelines by Thursday.'
  s.addSegments([{ meetingId: m.id, track: 'them', speaker: 'Dana', startMs: 8200, endMs: 12100, text: quote }])
  s.setNotes(m.id, {
    enhanced:
      '## Action items\n| Action | Owner | Deadline |\n| Review the component guidelines | Pol | Thursday |\n## My action items\n- [ ] Review the component guidelines by Thursday.\n- [ ] Draft a plan',
  })
  scan(s, 'Pol')
  const list = report(s).items
  expect(list).toHaveLength(2)
  expect(list[0].sources[0]).toMatchObject({ at: 8200, quote, origin: 'Transcript' })
  changeItem(s, list[1].key, 'Dismissed')
  s.setNotes(m.id, { enhanced: '## My action items\n- [ ] Draft a plan' })
  scan(s, 'Pol')
  expect(report(s).items.some((i) => i.text === 'Draft a plan')).toBe(false)
  s.setPrivate(m.id, true)
  expect(report(s).items).toHaveLength(0)
})
test('tentative statements, other owners, checked tasks and invented due dates do not become my commitments', async () => {
  const { scan, report } = await import('../src/main/assistant/insights')
  const s = example(),
    m = s.createMeeting({ ...event, ...stop })
  s.addSegments(
    ['I will not do the migration.', "I'll probably attend.", 'I will check if we can reschedule.'].map((text, i) => ({
      meetingId: m.id,
      track: 'me' as const,
      speaker: 'me',
      startMs: i * 100,
      endMs: 100 + i * 100,
      text,
    })),
  )
  s.setNotes(m.id, {
    enhanced:
      '## My action items\n- [x] Already done\n- [ ] Sam: Deploy code\n## Decisions\n- Proposed a new design\n- Approve the plan?',
  })
  scan(s, 'Pol')
  expect(report(s).items.map((i) => i.text)).toEqual(['check if we can reschedule.'])
  expect(report(s).items[0].due).toBe('')
})
