import { _electron as electron, expect, test } from '@playwright/test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

test('save a local contact, select invitees and historical attendees, and edit contacts independently', async () => {
  const profile = mkdtempSync(join(tmpdir(), 'yogurt-people-'))
  const app = await electron.launch({ args: [join(import.meta.dirname, '../out/main/index.js')], env: {
    ...process.env, YOGURT_FAKE: '1', YOGURT_USER_DATA: profile,
  } })
  try {
    const page = await app.firstWindow()
    await expect(page.getByTestId('home')).toBeVisible()
    const openDirectory = () => page.evaluate(() => window.yogurt.nav.go('/settings/people'))
    await openDirectory()
    const directory = page.getByTestId('settings-page-people')
    const name = directory.getByTestId('directory-name')
    const email = directory.getByTestId('directory-email')
    const rows = directory.getByTestId('directory-person')
    await name.fill('Saved Contact')
    await email.fill('saved@example.test')
    await email.press('Enter')
    await expect(rows).toHaveCount(1)
    await name.fill('Alias')
    await email.fill('SAVED@example.test')
    await email.press('Enter')
    await expect(directory.getByRole('alert')).toContainText('already saved')
    await name.fill('Name Only')
    await email.fill('')
    await name.press('Enter')
    await expect(rows).toHaveCount(2)
    await directory.getByRole('searchbox').fill('saved@')
    await expect(rows).toHaveCount(1)
    await expect(rows).toContainText('Saved Contact')
    await page.getByTestId('settings-close').click()

    await app.evaluate(() => (globalThis as any).__fake__.manyMeetings({ n: 5, clean: true }))
    const cards = await page.evaluate(() => window.yogurt.meetings.cards({ limit: 5 }))
    const events = cards.slice(0, 3).map((card, i) => ({
      id: 'orion|' + new Date(card.startedAt).toISOString(),
      title: i ? 'Earlier name' : 'Orion release planning',
      start: new Date(card.startedAt).toISOString(), end: new Date(card.startedAt + 1_800_000).toISOString(),
      attendees: [{ name: 'Invited Guest', email: 'invited@example.test' }],
    }))
    await app.evaluate((_e, events) => (globalThis as any).__fake__.calendarEvents(events), events)
    await page.evaluate(async ({ cards, events }) => {
      await window.yogurt.settings.setName('Owner Example')
      for (const [i, card] of cards.entries()) {
        if (events[i]) await window.yogurt.meetings.linkEvent(card.id, events[i].id, card.startedAt)
        else await window.yogurt.meetings.rename(card.id, events[0].title)
        await window.yogurt.meetings.setAttendees(card.id, i === 0 ? [] : [
          i < 3 ? { name: 'Series Guest', email: 'series@example.test' } : { name: 'Title Guest', email: null },
        ])
      }
      window.yogurt.nav.go('/note/' + cards[0].id)
    }, { cards, events })
    await page.getByTestId('note-attendees').click()
    const input = page.getByTestId('people-add')
    const options = page.getByTestId('people-card').getByRole('option')
    const attendees = page.getByTestId('people-list')
    await expect(options).toHaveCount(3)
    await expect(options.first()).toContainText('On the calendar invite')
    await expect(options.nth(1)).toContainText('Listed in 2 of the last 2 meetings in this series')
    await expect(options.last()).toContainText('Listed in 2 of the last 2 meetings with this title')
    await expect(attendees).not.toContainText('Guest')
    await input.press('ArrowDown')
    await input.press('ArrowDown')
    await input.press('Enter')
    await expect(attendees).toContainText('series@example.test')
    await expect(options).toHaveCount(2)
    await input.fill('saved@')
    await expect(options).toHaveCount(1)
    await input.press('ArrowDown')
    await input.press('Enter')
    await expect(attendees).toContainText('saved@example.test')
    await input.press('Escape')
    await openDirectory()
    await directory.getByRole('button', { name: 'Edit Saved Contact' }).click()
    await name.fill('Renamed Contact')
    await name.press('Enter')
    await directory.getByRole('button', { name: 'Remove Renamed Contact' }).click()
    await directory.getByRole('button', { name: 'Delete', exact: true }).click()
    await expect(rows).toHaveCount(1)
    await page.getByTestId('settings-close').click()
    await page.getByTestId('note-attendees').click()
    await expect(attendees).toContainText('Saved Contact')
  } finally {
    await app.close()
    rmSync(profile, { recursive: true, force: true })
  }
})
