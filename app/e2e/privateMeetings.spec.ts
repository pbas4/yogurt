import { _electron as electron, expect, test } from '@playwright/test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

test('private notes stay available locally but leave search, Ask and sharing', async () => {
  const profile = mkdtempSync(join(tmpdir(), 'yogurt-private-meeting-'))
  const app = await electron.launch({ args: [join(import.meta.dirname, '../out/main/index.js')], env: {
    ...process.env, YOGURT_FAKE: '1', YOGURT_USER_DATA: profile,
  } })
  try {
    const page = await app.firstWindow()
    const byId = (name: string) => page.getByTestId(name)
    await expect(byId('home')).toBeVisible()
    const id = await page.evaluate(async () => {
      const id = await window.yogurt.meetings.createFolderNote()
      await window.yogurt.meetings.rename(id, 'Pineapple review')
      window.yogurt.nav.go('/note/' + id)
      return id
    })
    const discoverable = () => page.evaluate(async () => [
      (await window.yogurt.search.query('Pineapple')).map(m => m.meetingId),
      (await window.yogurt.conversations.targets('Pineapple')).map(m => m.id),
    ])
    await expect(byId('share-button')).toBeVisible()
    expect(await discoverable()).toEqual([[id], [id]])
    await byId('note-menu-button').click()
    await byId('note-private').click()
    await expect(byId('private-confirm')).toContainText('Existing copies')
    await byId('private-apply').click()
    await expect(byId('private-meeting')).toBeVisible()
    await page.reload()
    await expect(byId('private-meeting')).toBeVisible()
    await expect(byId('share-button')).toHaveCount(0)
    await expect(byId('chat-open')).toHaveCount(0)
    expect(await discoverable()).toEqual([[], []])
    expect(await page.evaluate(id => window.yogurt.meetings.get(id), id)).toMatchObject({ title: 'Pineapple review', private: true })
    await byId('note-menu-button').click()
    await expect(byId('note-private')).toHaveAttribute('aria-checked', 'true')
    await byId('note-private').click()
    await byId('private-apply').click()
    await expect(byId('share-button')).toBeVisible()
    expect(await discoverable()).toEqual([[id], [id]])
  } finally { await app.close(); rmSync(profile, { recursive: true, force: true }) }
})
