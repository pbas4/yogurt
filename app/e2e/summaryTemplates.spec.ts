import { _electron as electron, expect, test } from '@playwright/test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

test('a summary template follows a prepared note through recording, regeneration, editing and deletion', async () => {
  test.setTimeout(90_000)
  const profile = mkdtempSync(join(tmpdir(), 'yogurt-templates-'))
  const app = await electron.launch({ args: [join(import.meta.dirname, '../out/main/index.js')], env: {
    ...process.env, YOGURT_FAKE: '1', YOGURT_USER_DATA: profile, YOGURT_FAKE_LLM_MS: '2',
  } })
  try {
    const page = await app.firstWindow()
    await expect(page.getByTestId('home')).toBeVisible()
    const settings = () => page.evaluate(() => window.yogurt.nav.go('/settings/recording/summary-options'))
    const close = async () => {
      await page.getByTestId('settings-close').click()
      await expect(page.getByTestId('settings-dialog')).toHaveCount(0)
    }
    const choose = async (control: string, label: string) => {
      await page.getByTestId(control).click()
      await page.getByRole('option', { name: label, exact: true }).click()
      await expect(page.getByTestId(control)).toHaveText(label)
    }
    const prompts = () => app.evaluate(() => {
      const { __fake__ } = globalThis as unknown as { __fake__: { prompts(): { notes: string[] } } }
      return __fake__.prompts().notes.filter(p => p.includes('Write the notes for this meeting'))
    })
    const instructions = 'List each open question once.'
    await settings()
    await page.getByTestId('template-add').click()
    await page.getByTestId('template-name').fill('Review')
    await page.getByTestId('template-instructions').fill(instructions)
    await page.getByTestId('template-save').click()
    await choose('default-summary-template', 'Review')
    await close()
    const id = await page.evaluate(async () => {
      const id = await window.yogurt.meetings.createFolderNote()
      window.yogurt.nav.go('/note/' + id)
      return id
    })
    const picker = page.getByTestId('note-summary-template')
    await expect(page.getByTestId('note-state')).toHaveAttribute('data-state', 'prepared')
    await expect(picker).toHaveText('Review')
    await choose('note-summary-template', 'Yogurt')
    await page.reload()
    await expect(picker).toHaveText('Yogurt')
    await page.getByTestId('note-start').click()
    await expect(page.getByTestId('note-state')).toHaveAttribute('data-state', 'recording')
    await choose('note-summary-template', 'Review')
    await expect.poll(() => page.evaluate(id => window.yogurt.transcript.get(id), id), { timeout: 20_000 }).not.toHaveLength(0)
    await page.getByTestId('note-stop').click()
    await expect(page.getByTestId('note-enhanced')).toHaveAttribute('data-status', 'done', { timeout: 30_000 })
    expect((await prompts())[0]).toContain(instructions)

    await page.getByTestId('note-summary-tab').click()
    const editor = page.getByTestId('note-enhanced-editor')
    const manual = 'An important correction.'
    await editor.fill(manual)
    await expect(page.getByTestId('note-save-status')).toHaveAttribute('data-state', 'saved')
    await choose('note-summary-template', 'Yogurt')
    await expect(editor).toHaveText(manual)
    await choose('note-summary-template', 'Review')
    await expect(editor).toHaveText(manual)
    const revised = 'Write a short paragraph.'
    await settings()
    await page.getByTestId('template-edit').click()
    await page.getByTestId('template-instructions').fill(revised)
    await page.getByTestId('template-save').click()
    await expect(page.getByTestId('template-save')).toHaveCount(0)
    await close()
    await expect(editor).toHaveText(manual)
    await page.getByTestId('note-menu-button').click()
    await page.getByTestId('note-write-again').click()
    const rewrite = 'Use Dutch.'
    await page.getByTestId('note-regenerate-input').fill(rewrite)
    await page.getByTestId('note-write-again-confirm').click()
    await expect(page.getByTestId('summary-preview')).toContainText('Launch plan')
    await expect(editor).toHaveText(manual)
    await page.getByTestId('summary-version-apply').click()
    await expect(editor).toContainText('Launch plan')
    const prompt = (await prompts()).at(-1)!
    expect(prompt).toContain(revised)
    expect(prompt.indexOf(rewrite)).toBeGreaterThan(prompt.indexOf(revised))
    await expect(page.getByTestId('note-enhanced')).toHaveAttribute('data-status', 'done')
    const summary = await page.evaluate(id => window.yogurt.notes.get(id), id)
    await settings()
    await page.getByTestId('template-remove').click()
    await page.getByTestId('template-delete').click()
    await expect(page.getByTestId('default-summary-template')).toHaveText('Yogurt')
    await close()
    await expect(picker).toHaveCount(0)
    expect((await page.evaluate(id => window.yogurt.notes.get(id), id)).enhanced).toBe(summary.enhanced)
    expect((await page.evaluate(id => window.yogurt.templates.get(id), id)).selectedId).toBe('')
  } finally { await app.close(); rmSync(profile, { recursive: true, force: true }) }
})

test('the picker follows title changes, can resume Auto, and honors the final override at stop', async () => {
  const profile = mkdtempSync(join(tmpdir(), 'yogurt-title-'))
  const app = await electron.launch({ args: [join(import.meta.dirname, '../out/main/index.js')], env: {
    ...process.env, YOGURT_FAKE: '1', YOGURT_USER_DATA: profile, YOGURT_FAKE_LLM_MS: '2',
  } })
  try {
    const page = await app.firstWindow()
    await expect(page.getByTestId('home')).toBeVisible()
    const id = await page.evaluate(async () => {
      const api = window.yogurt
      const { templates } = await api.templates.save({ name: 'Structured meeting summary', instructions: 'Default outline.' })
      await api.templates.choose(templates[0].id)
      await api.templates.save({ name: 'FE Chapter', instructions: 'List chapter standards.' })
      await api.templates.save({ name: '1-on-1', instructions: 'Focus on feedback.' })
      const id = await api.meetings.createFolderNote()
      api.nav.go('/note/' + id)
      return id
    })
    const picker = page.getByTestId('note-summary-template')
    const rename = async (title: string) => {
      await page.getByTestId('note-title').getByRole('button').click()
      await page.getByTestId('note-title-input').fill(title)
      await page.getByTestId('note-title-input').press('Enter')
      await expect(page.getByTestId('note-title')).toHaveText(title)
    }
    const choose = async (name: string) => {
      await picker.click()
      await page.getByRole('option', { name, exact: true }).click()
    }
    await expect(picker).toHaveText('Structured meeting summary')
    await rename('FE chapter sync')
    await expect(picker).toHaveText('FE Chapter')
    await choose('Yogurt')
    await rename('Sam 1:1')
    await expect(picker).toHaveText('Yogurt')
    await choose('Auto')
    await expect(picker).toHaveText('1-on-1')
    await page.getByTestId('note-start').click()
    await expect(page.getByTestId('note-state')).toHaveAttribute('data-state', 'recording')
    await choose('FE Chapter')
    await expect(picker).toHaveText('FE Chapter')
    await rename('Weekly 1:1')
    await page.reload()
    await expect(picker).toHaveText('FE Chapter')
    await expect.poll(() => page.evaluate(id => window.yogurt.transcript.get(id), id), { timeout: 20_000 }).not.toHaveLength(0)
    await page.getByTestId('note-stop').click()
    await expect(page.getByTestId('note-enhanced')).toHaveAttribute('data-status', 'done', { timeout: 30_000 })
    const prompts = await app.evaluate(() => (globalThis as unknown as { __fake__: { prompts(): { notes: string[] } } }).__fake__.prompts().notes)
    expect(prompts.find(p => p.includes('Write the notes for this meeting'))).toContain('List chapter standards.')
  } finally { await app.close(); rmSync(profile, { recursive: true, force: true }) }
})
