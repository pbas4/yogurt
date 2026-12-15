import { _electron as electron, expect, test } from '@playwright/test'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { wavHeader } from '../src/main/asr/cleanMic'

const launch = (profile: string) => electron.launch({
  args:[join(import.meta.dirname,'../out/main/index.js')],
  env:{...process.env,YOGURT_FAKE:'1',YOGURT_FAKE_OPEN_LINKS:'0',YOGURT_USER_DATA:profile},
})

test('split and reassemble a finished recording without changing its original', async () => {
  const profile = mkdtempSync(join(tmpdir(),'yogurt-edit-'))
  const app = await launch(profile)
  try {
    const page = await app.firstWindow()
    const byId = (name:string) => page.getByTestId(name)
    await expect(byId('home')).toBeVisible()
    const id = await app.evaluate(() => (globalThis as any).__fake__.bigMeeting(8) as string)
    // bigMeeting uses tiny 4 kHz test tracks. Supply canonical four-second PCM like an actual upload.
    const audio = Buffer.concat([wavHeader(64000), Buffer.alloc(128000)])
    for (const track of ['me','them']) writeFileSync(join(profile,'meetings',id,track + '.wav'),audio)
    await page.evaluate(id => window.yogurt.nav.go('/note/' + id),id)
    await byId('meeting-edits').click()
    await byId('meeting-edit-time').fill('0:02')
    await byId('meeting-edit-save').click()
    await page.getByRole('button',{name:'Open part 1'}).click()
    await expect(byId('note-title')).toHaveText('Long meeting · 1')
    const second = await page.evaluate(async () => (await window.yogurt.meetings.cards({limit:10})).find(m => m.title === 'Long meeting · 2')!.id)
    await byId('meeting-edits').click()
    await page.getByRole('button',{name:'Merge',exact:true}).click()
    await byId('meeting-edit-next').selectOption({value:second})
    await byId('meeting-edit-save').click()
    await page.getByRole('button',{name:'Open merged meeting'}).click()
    await expect(byId('note-title')).toHaveText('Long meeting · 1 + Long meeting · 2')
    const result = await page.evaluate(async id => {
      const y = window.yogurt
      const merged = (await y.meetings.cards({limit:10})).find(m => m.title.includes(' + '))!
      const lines = async (id:string) => (await y.transcript.get(id)).map(s => [s.text,s.startMs,s.endMs])
      return {original:await lines(id), edited:await lines(merged.id), tracks:await y.audio.tracks(merged.id)}
    },id)
    expect(result.original).toHaveLength(8)
    expect(result.edited).toEqual(result.original)
    expect(result.tracks).toEqual(['me','them'])
  } finally { await app.close(); rmSync(profile,{recursive:true,force:true}) }
})

test('accepted action previews a Jira draft locally and can be closed without sending it', async () => {
  const profile = mkdtempSync(join(tmpdir(),'yogurt-draft-'))
  const app = await launch(profile)
  try {
    const page = await app.firstWindow()
    await expect(page.getByTestId('home')).toBeVisible()
    await app.evaluate(() => (globalThis as any).__fake__.manyMeetings({n:1,clean:true}))
    const id = await page.evaluate(async () => {
      const y = window.yogurt
      const {id} = (await y.meetings.cards({limit:1}))[0]
      await y.publish.configure({author:'Ava',jira:'https://jira.example.test',projectId:'101',issueType:'12'})
      await y.notes.setEnhanced(id,'## My action items\n- [ ] Review CRM-42',1)
      return id
    })
    await page.getByTestId('nav-actions').click()
    await page.getByRole('button',{name:'Accept',exact:true}).first().click()
    await page.getByRole('button',{name:'Draft Jira issue'}).first().click()
    const preview = page.getByTestId('publish-preview')
    await expect(preview).toContainText('https://jira.example.test')
    await expect(preview).toContainText('Review CRM-42')
    await expect(preview).toContainText('yogurt://meeting/' + id)
    await preview.getByRole('button',{name:'Close',exact:true}).click()
    await expect(preview).not.toBeVisible()
  } finally { await app.close(); rmSync(profile,{recursive:true,force:true}) }
})
