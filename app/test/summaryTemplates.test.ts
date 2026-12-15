import { describe, expect, it } from 'vitest'
import { join } from 'node:path'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { openStore } from '../src/main/store'

const meeting = { title: 'Planning', state: 'prepared' as const, startedAt: 1, endedAt: null, app: null, eventId: null, attendees: [] }
const proposal = { name: 'Planning', instructions: 'List decisions and open questions.' }

describe('summary templates', () => {
  it('pins the default only at creation and remembers individual choices through recording and restart', () => {
    const dir = mkdtempSync(join(tmpdir(), 'yogurt-templates-'))
    const path = join(dir, 'yogurt.db')
    let s = openStore(path)
    try {
      const old = s.createMeeting(meeting)
      const planning = s.saveSummaryTemplate(proposal)
      s.chooseSummaryTemplate(planning.id)
      const prepared = s.createMeeting(meeting)
      const custom = s.createMeeting({ ...meeting, state: 'recording' })
      const builtin = s.createMeeting(meeting)
      const short = s.saveSummaryTemplate({ name: ' Brief ', instructions: ' One paragraph. ' })
      s.chooseSummaryTemplate(short.id)
      s.chooseSummaryTemplate(short.id, custom.id)
      s.chooseSummaryTemplate('', builtin.id)
      s.updateMeeting(prepared.id, { state: 'recording' })
      s.close()
      s = openStore(path)
      expect(s.summaryTemplates().selectedId).toBe(short.id)
      expect(s.summaryTemplates(old.id).selectedId).toBe('')
      expect(s.summaryTemplates(prepared.id).selectedId).toBe(planning.id)
      expect(s.summaryTemplate(custom.id)).toEqual({ id: short.id, name: 'Brief', instructions: 'One paragraph.' })
      expect(s.summaryTemplate(builtin.id)).toBeUndefined()
      s.chooseSummaryTemplate('')
      expect(s.summaryTemplate(s.createMeeting(meeting).id)).toBeUndefined()
      expect(s.summaryTemplate(custom.id)).toEqual(short)
    } finally { s.close(); rmSync(dir, { recursive: true, force: true }) }
  })

  it('edits and deletes only the template, falling back to built-in even with a different default', () => {
    const s = openStore(':memory:')
    try {
      const planning = s.saveSummaryTemplate(proposal)
      const short = s.saveSummaryTemplate({ name: 'Brief', instructions: 'One sentence.' })
      s.chooseSummaryTemplate(planning.id)
      const { id } = s.createMeeting(meeting)
      const saved = { mine: 'Draft', enhanced: 'Edited summary', edited: true }
      s.setNotes(id, saved)
      const edited = { ...planning, instructions: 'Decisions only.', name: 'Review' }
      s.saveSummaryTemplate(edited)
      expect(s.summaryTemplate(id)).toEqual(edited)
      expect(s.notes(id)).toEqual(saved)
      s.chooseSummaryTemplate(short.id)
      s.deleteSummaryTemplate(planning.id)
      expect(s.summaryTemplate(id)).toBeUndefined()
      expect(s.summaryTemplates(id)).toEqual({ templates: [short], selectedId: '', automatic: true })
      expect(s.summaryTemplates().selectedId).toBe(short.id)
      s.deleteSummaryTemplate(short.id)
      expect(s.summaryTemplates()).toEqual({ templates: [], selectedId: '' })
      expect(s.notes(id)).toEqual(saved)
      expect(() => s.saveSummaryTemplate(edited)).toThrow()
    } finally { s.close() }
  })

  it('rejects invalid names, instructions, stale choices and duplicates without losing saved choices', () => {
    const s = openStore(':memory:')
    try {
      const planning = s.saveSummaryTemplate(proposal)
      s.chooseSummaryTemplate(planning.id)
      const { id } = s.createMeeting(meeting)
      for (const name of ['', ' ', ' planning ', 'PLANNING', 'a'.repeat(81), 'Yogurt', 'two\nlines']) {
        expect(() => s.saveSummaryTemplate({ ...proposal, name })).toThrow()
      }
      for (const instructions of ['  ', 'a'.repeat(2001), '\0']) {
        expect(() => s.saveSummaryTemplate({ ...planning, instructions })).toThrow()
      }
      for (const invalid of [null, 1, [], { ...planning, name: true }, { ...planning, instructions: [] }, { ...planning, id: '' }]) {
        expect(() => s.saveSummaryTemplate(invalid)).toThrow()
      }
      expect(() => s.chooseSummaryTemplate('missing')).toThrow()
      expect(() => s.chooseSummaryTemplate('missing', id)).toThrow()
      expect(s.summaryTemplates()).toEqual({ templates: [planning], selectedId: planning.id })
      expect(s.summaryTemplate(id)).toEqual(planning)
    } finally { s.close() }
  })

  it('falls back to the built-in format for invalid saved instructions', () => {
    const s = openStore(':memory:')
    try {
      const { id } = s.saveSummaryTemplate(proposal)
      s.chooseSummaryTemplate(id)
      const m = s.createMeeting(meeting)
      s.db.prepare('UPDATE summary_templates SET instructions = ? WHERE id = ?').run(' ', id)
      expect(s.summaryTemplate(m.id)).toBeUndefined()
      expect(s.summaryTemplates(m.id)).toEqual({ templates: [], selectedId: '' })
      expect(s.summaryTemplates()).toEqual({ templates: [], selectedId: '' })
    } finally { s.close() }
  })
})

describe('automatic selection by meeting title', () => {
  const names = ['Structured meeting summary', 'Daily stand-up', '1-on-1', 'FE Chapter',
    'Technical refinement', 'Sprint retrospective', 'Leadership meeting']
  function setup() {
    const s = openStore(':memory:')
    const templates = names.map(name => s.saveSummaryTemplate({ name, instructions: name }))
    s.chooseSummaryTemplate(templates[0].id)
    return { s, templates }
  }

  it('recognizes the six meeting types and avoids partial words and ambiguous titles', () => {
    const { s } = setup()
    try {
      for (const [title, expected] of [
        ['CRM Daily Stand‑Up', 1], ['Team daily', 1], ['Daily Scrum', 1], ['Standup', 1],
        ['Pol / Sam 1:1', 2], ['One on one', 2], ['1-on-1 with Sam', 2], ['1x1', 2],
        ['FE Chapter sync', 3], ['Front-end chapter', 3], ['Frontend Chapter', 3],
        ['CRM – backlog refinement', 4], ['Technical Refinement', 4], ['Backlog grooming', 4],
        ['FE Chapter retro', 5], ['Sprint 22 Retrospective', 5], ['Leadership sync', 6],
        ['Leadership meeting', 6], ['Retrofitting UI', 0], ['11:15 review', 0], ['Weekly sync', 0],
        ['Review 1/1/2027', 0], ['Preview 1.1', 0], ['Daily – CRM', 1], ['Standup and refinement', 0], ['Daily metrics review', 0], ['Leadership development', 0],
      ] as const) {
        const { id } = s.createMeeting({ ...meeting, title, eventId: 'event' })
        expect(s.summaryTemplate(id)?.name, title).toBe(names[expected])
      }
    } finally { s.close() }
  })

  it('follows renames until stop, preserves the original fallback and lets the user pin or resume Auto', () => {
    const { s, templates } = setup()
    try {
      const { id } = s.createMeeting({ ...meeting, title: '1:1' })
      s.chooseSummaryTemplate(templates[6].id)
      s.updateMeeting(id, { title: 'Other' })
      expect(s.summaryTemplate(id)).toEqual(templates[0])
      s.updateMeeting(id, { title: 'Retro', state: 'recording' })
      expect(s.summaryTemplate(id)).toEqual(templates[5])
      s.chooseSummaryTemplate(templates[5].id, id)
      s.updateMeeting(id, { title: 'FE Chapter' })
      expect(s.summaryTemplate(id)).toEqual(templates[5])
      s.chooseSummaryTemplate('', id)
      s.updateMeeting(id, { title: 'Refinement' })
      expect(s.summaryTemplate(id)).toBeUndefined()
      s.chooseSummaryTemplate('@auto', id)
      expect(s.summaryTemplate(id)).toEqual(templates[4])
      s.updateMeeting(id, { state: 'stopped' })
      s.updateMeeting(id, { title: '1:1', titleSource: 'auto' })
      expect(s.summaryTemplate(id)).toEqual(templates[4])
      expect(() => s.chooseSummaryTemplate('@auto', id)).toThrow()
    } finally { s.close() }
  })

  it('handles a missing specialist, no custom default and calendar linking during recording', () => {
    const { s, templates } = setup()
    try {
      const retro = s.createMeeting({ ...meeting, title: 'Retro' })
      s.deleteSummaryTemplate(templates[5].id)
      expect(s.summaryTemplate(retro.id)).toEqual(templates[0])
      expect(s.summaryTemplate(s.createMeeting({ ...meeting, title: 'Retro' }).id)).toEqual(templates[0])
      s.chooseSummaryTemplate('')
      const { id } = s.createMeeting({ ...meeting, state: 'recording' })
      s.updateMeeting(id, { title: 'FE chapter', titleSource: 'calendar' })
      expect(s.summaryTemplate(id)).toEqual(templates[3])
      s.updateMeeting(id, { title: 'Other' })
      expect(s.summaryTemplate(id)).toBeUndefined()
    } finally { s.close() }
  })
})
