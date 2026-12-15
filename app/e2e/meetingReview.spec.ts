import { _electron as electron, expect, test } from '@playwright/test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

test('live bookmarks survive a reload, and regenerated summaries require a choice and can be restored', async () => {
  test.setTimeout(90_000)
  const profile = mkdtempSync(join(tmpdir(), 'yogurt-review-'))
  const app = await electron.launch({ args: [join(import.meta.dirname, '../out/main/index.js')], env: {
    ...process.env, YOGURT_FAKE: '1', YOGURT_USER_DATA: profile, YOGURT_FAKE_LLM_MS: '2',
  } })
  try {
    const page = await app.firstWindow()
    const byId = (name: string) => page.getByTestId(name)
    await expect(byId('home')).toBeVisible()
    const id = await page.evaluate(async () => {
      const id = await window.yogurt.meetings.createFolderNote()
      window.yogurt.nav.go('/note/' + id)
      return id
    })
    await byId('note-start').click()
    await byId('bookmark-add').click()
    await page.keyboard.press(process.platform === 'darwin' ? 'Meta+Shift+b' : 'Control+Shift+b')
    await expect(byId('bookmarks-open')).toContainText('2')
    await expect.poll(() => page.evaluate(id => window.yogurt.transcript.get(id), id), { timeout: 20_000 }).not.toHaveLength(0)
    await byId('note-stop').click()
    await expect(byId('note-enhanced')).toHaveAttribute('data-status', 'done', { timeout: 30_000 })
    await page.reload()
    await byId('bookmarks-open').click()
    await expect(byId('bookmark-jump')).toHaveCount(2)
    await byId('bookmark-jump').first().click()
    await expect(byId('note-transcript-toggle')).toHaveAttribute('aria-selected', 'true')
    await byId('note-summary-tab').click()
    const editor = byId('note-enhanced-editor')
    const edit = 'My handwritten correction'
    await editor.fill(edit)
    await expect(byId('note-save-status')).toHaveAttribute('data-state', 'saved')
    await byId('note-menu-button').click()
    await byId('note-write-again').click()
    await byId('note-write-again-confirm').click()
    await expect(byId('summary-preview')).toContainText('Launch plan', { timeout: 20_000 })
    expect(await page.evaluate(async id => (await window.yogurt.notes.get(id)).enhanced, id)).toContain(edit)
    await byId('summary-version-apply').click()
    await expect(editor).toContainText('Launch plan')
    await byId('summary-history').click()
    await expect(byId('summary-preview')).toContainText(edit)
    await byId('summary-version-apply').click()
    await expect(editor).toHaveText(edit)
  } finally { await app.close(); rmSync(profile, { recursive: true, force: true }) }
})
