import { _electron as electron, expect, test } from '@playwright/test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

test('review personal actions, confirm attendance, add rules, and control AI access', async () => {
  const profile = mkdtempSync(join(tmpdir(), 'yogurt-assistant-'))
  const app = await electron.launch({
    args: [join(import.meta.dirname, '../out/main/index.js')],
    env: { ...process.env, YOGURT_FAKE: '1', YOGURT_USER_DATA: profile },
  })
  try {
    const page = await app.firstWindow()
    await expect(page.getByTestId('home')).toBeVisible()
    await app.evaluate(() => (globalThis as any).__fake__.manyMeetings({ n: 2, clean: true }))
    await page.evaluate(async () => {
      const y = window.yogurt
      const { id } = (await y.meetings.cards({ limit: 1 }))[0]
      await y.directory.save(null, { name: 'Sam Lee', email: 'sam@example.test' })
      await y.meetings.setAttendees(id, [{ name: 'Sam Lee', email: 'sam@example.test' }])
      await y.notes.setEnhanced(id, '## My action items\n- [ ] Send feedback by Friday\n## Decisions\n- Choose blue', 1)
    })
    await expect(page.getByTestId('nav-actions')).toBeVisible()
    await page.getByTestId('nav-actions').click()
    await expect(page.getByText('Send feedback by Friday', { exact: true }).first()).toBeVisible()
    await page.screenshot({ path: test.info().outputPath('actions.png') })
    await page.getByRole('button', { name: 'Accept', exact: true }).first().click()
    await expect(page.getByRole('alert')).toContainText('vault')
    await page.getByRole('button', { name: 'Dismiss', exact: true }).first().click()
    await expect(page.getByText('No suggestions to review.')).toBeVisible()
    await page.reload()
    await expect(page.getByText('No suggestions to review.')).toBeVisible()
    await expect(page.getByLabel('Show status')).toHaveCount(0)
    await page.getByRole('button', { name: 'Decisions', exact: true }).click()
    await expect(page.getByText('Choose blue', { exact: true }).first()).toBeVisible()
    await page.getByRole('button', { name: 'People', exact: true }).click()
    await page.getByTestId('attendance').first().click()
    await expect(page.getByTestId('attendance').first()).toBeChecked()
    await page.getByRole('button', { name: 'Rules', exact: true }).click()
    await page.getByText('Add rule', { exact: true }).click()
    await page.getByLabel('Title contains').fill('Review')
    await page.getByLabel('File in folder').fill('Team')
    await page.getByText('Save rules', { exact: true }).click()
    await expect(page.getByText('Rules saved')).toBeVisible()
    await page.evaluate(() => window.yogurt.nav.go('/settings/connections/ai-apps'))
    await expect(page.getByLabel('Saved audio paths')).not.toBeChecked()
    await page.screenshot({ path: test.info().outputPath('permissions.png') })
    await page.getByLabel('Personal notes').uncheck()
    await page.getByText('Save permissions', { exact: true }).click()
    await expect(page.getByText('Permissions saved')).toBeVisible()
    await page.reload()
    expect(await page.evaluate(async () => (await window.yogurt.assistant({ type: 'access' })).access.notes)).toBe(
      false,
    )
  } finally {
    await app.close()
    rmSync(profile, { recursive: true, force: true })
  }
})
