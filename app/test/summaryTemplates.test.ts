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
      expect(s.summaryTemplates(id)).toEqual({ templates: [short], selectedId: '' })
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
