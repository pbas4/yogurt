import { expect, test } from 'vitest'
import { Store } from '../src/main/store'
import { blankRule, actionSources, type Rule } from '../src/shared/assistant'
import { previewRules, suggestRules } from '../src/shared/meetingRules'
import { configuration, matchingRule, restore, rules, setRules } from '../src/main/assistant/config'
import { changeItem, report, scan } from '../src/main/assistant/insights'

const meeting = {
  title: 'Team Standup',
  attendees: [{ name: 'Sam', email: 'sam@example.org' }],
  eventId: 'team:2026-03-16T08:00:00Z',
  state: 'recording' as const,
  app: null,
  startedAt: Date.parse('2026-03-16T08:00:00Z'),
  endedAt: null,
  eventCalendarName: 'Work',
}
const stop = { state: 'done' as const, endedAt: meeting.startedAt + 900000 }
const daily = {
  ...blankRule,
  multiple: true,
  title: 'Daily, Standup, Daily Scrum',
  exclude: 'Retro, Cancelled',
  template: 'Daily stand-up',
  folder: 'Daily',
}

test('previews use the same metadata, unrounded duration, exclusions and priority as recording', () => {
  const s = new Store(':memory:')
  const rule = { ...daily, person: 'Sam', calendar: 'work', series: 'team', minMinutes: 15 }
  const broad = { ...blankRule, title: 'Team', role: 'Lead' }
  const list = [rule, broad]
  for (const patch of [
    {},
    { durationMs: 899999 },
    { title: 'Team Daily Retro' },
    { title: 'Cancelled Team Standup' },
    { title: 'Team Daily Scrum' },
    { eventCalendarName: 'Elsewhere' },
    { eventId: null },
    { attendees: [] },
    { private: true },
    { trashedAt: 12 },
  ])
    s.createMeeting({ ...meeting, ...stop, ...patch })
  scan(s, 'Pol')
  const history = report(s).meetings
  const [hits, others] = previewRules(history, list)
  expect(history).toHaveLength(8)
  expect(hits).toHaveLength(2)
  expect(others.filter((x) => x.winner === 0)).toHaveLength(2)
  for (const hit of others) expect(matchingRule(s.meeting(hit.meeting.id)!, list)).toBe(list[hit.winner])
  expect(rules(s)).toEqual([])
  expect(s.folders()).toEqual([])
  expect(previewRules(history, [{ ...rule, multiple: undefined }])[0]).toHaveLength(0)
})

test('recurring suggestions require different days, use metadata only and never save themselves', () => {
  const s = new Store(':memory:')
  const folderId = s.createFolder('Project').id
  for (const days of [0, 1]) {
    const startedAt = meeting.startedAt + days * 86400000
    s.createMeeting({
      ...meeting,
      ...stop,
      title: 'Standup ' + days,
      folderId,
      startedAt,
      eventId: 'team:' + new Date(startedAt).toISOString(),
    })
    s.createMeeting({ ...meeting, ...stop, startedAt, eventId: null, title: 'Same title' })
    s.createMeeting({ ...meeting, ...stop, eventId: null, title: 'Same day' })
    s.createMeeting({
      ...meeting,
      ...stop,
      startedAt,
      eventId: null,
      title: 'Different calendar',
      eventCalendarName: String(days),
    })
  }
  scan(s, 'Pol')
  const history = report(s).meetings
  const suggestions = suggestRules(history, [])
  expect(suggestions).toHaveLength(2)
  expect(suggestions.find((x) => x.rule.series)?.rule).toMatchObject({ series: 'team', folder: 'Project', title: '' })
  expect(suggestions.find((x) => !x.rule.series)?.rule).toMatchObject({ calendar: 'Work', title: 'Same title' })
  expect(rules(s)).toEqual([])
  expect(
    suggestRules(
      history,
      suggestions.map((s) => s.rule),
    ),
  ).toEqual([])
})

test('sources filter cached actions independently, preserve decisions and never revive dismissed actions', () => {
  const s = new Store(':memory:')
  const { id } = s.createMeeting({ ...meeting, ...stop })
  s.addSegments([
    {
      meetingId: id,
      speaker: 'Sam',
      track: 'them',
      startMs: 3500,
      endMs: 5500,
      text: 'Pol, please check the release checklist.',
    },
    { meetingId: id, speaker: 'me', track: 'me', startMs: 0, endMs: 3000, text: "I'll share the release report." },
  ])
  s.setNotes(id, {
    mine: '- [ ] Book a room',
    enhanced:
      '## Action items\n- Pol: Check the release checklist\n- Pol: Share the release report.\n## Decisions\n- Ship today',
  })
  scan(s, 'Pol')
  const actions = () => report(s).items.filter((i) => i.kind === 'action')
  expect(actions()).toHaveLength(3)
  expect(actions().find((i) => i.text.includes('report'))?.sources).toHaveLength(1)
  setRules(s, [{ ...daily, ignore: ['Transcript', 'My notes'] }])
  expect(actions().map((i) => i.text)).toEqual(['Check the release checklist', 'Share the release report.'])
  setRules(s, [{ ...daily, ignore: ['Summary', 'My notes'] }])
  expect(actions().map((i) => i.text)).toEqual(['share the release report.'])
  setRules(s, [{ ...daily, ignore: ['Transcript', 'Summary'] }])
  expect(actions().map((i) => i.text)).toEqual(['Book a room'])
  changeItem(s, actions()[0].key, 'Dismissed')
  setRules(s, [{ ...blankRule, title: 'Standup', ignore: [...actionSources] }])
  expect(report(s).items.map((i) => i.kind)).toEqual(['decision'])
  setRules(s, [])
  expect(actions()).toHaveLength(2)
  expect(s.db.prepare('select count(*) as n from assistant_tracked').get()?.n).toBe(1)
})

test('the note remembers why the template and folder were chosen across rule edits and manual overrides', () => {
  const s = new Store(':memory:')
  s.saveSummaryTemplate({ name: daily.template, instructions: 'List updates' })
  setRules(s, [daily])
  const { id } = s.createMeeting(meeting)
  const why = () => s.templateChoices(id).explanation!.join(' ')
  expect(why()).toContain('Rule 1 · title contains “standup”')
  expect(why()).toContain('Planned folder “Daily”')
  s.updateMeeting(id, stop)
  setRules(s, [])
  expect(why()).toContain('Folder “Daily” · Rule 1')
  expect(why()).toContain('Summary · Rule 1')
  s.chooseSummaryTemplate('', id)
  expect(why()).toContain('Manual selection')
  s.removeFromFolder(s.foldersOf(id)[0].id, id)
  expect(why()).not.toContain('Daily')
  expect(s.templateChoices(s.createMeeting(meeting).id).explanation).toEqual(['Summary · Automatic title match'])
})

test('legacy rules remain literal, extended rules round trip and invalid settings cannot replace them', () => {
  const s = new Store(':memory:')
  const legacy = { ...blankRule, title: 'Team, Product', folder: 'Team' }
  const list: Rule[] = [legacy, { ...daily, ignore: ['Transcript'] }]
  setRules(s, list)
  const fresh = new Store(':memory:')
  restore(fresh, configuration(s))
  expect(rules(fresh)).toEqual(list)
  for (const patch of [{ ignore: ['all'] }, { exclude: 3 }, { multiple: 'yes' }, { title: ' , ', exclude: '' }])
    expect(() => setRules(s, [{ ...daily, ...patch } as Rule])).toThrow()
  expect(rules(s)).toEqual(list)
})
