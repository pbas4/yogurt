import { _electron as electron, expect, test } from '@playwright/test'
import { mkdtempSync, rmSync, writeFileSync, mkdirSync, readdirSync } from 'node:fs'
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

test('Accept checks the vault, resolves possible duplicates and queues only distinct tasks for Codex', async () => {
  const profile = mkdtempSync(join(tmpdir(),'yogurt-draft-'))
  const app = await launch(profile)
  try {
    const page = await app.firstWindow()
    await expect(page.getByTestId('home')).toBeVisible()
    await app.evaluate(() => (globalThis as any).__fake__.manyMeetings({n:1,clean:true}))
    const vault=join(profile,'vault')
    mkdirSync(join(vault,'Wiki/People'),{recursive:true})
    mkdirSync(join(vault,'Work/Tasks'),{recursive:true})
    writeFileSync(join(vault,'Wiki/People/Ava.md'),'# Ava')
    writeFileSync(join(vault,'Work/Tasks/Release.md'),'# Deploy CRM-42')
    await app.evaluate(({dialog},path)=>{dialog.showOpenDialog=async()=>({canceled:false,filePaths:[path]})},vault)
    await page.evaluate(async () => {
      const y = window.yogurt
      const {id} = (await y.meetings.cards({limit:1}))[0]
      await y.publish.vault(true)
      await y.publish.configure({author:'Ava',jira:'https://jira.example.test'})
      await y.notes.setEnhanced(id,'## My action items\n- [ ] Review CRM-42\n- [ ] Send feedback',1)
      return id
    })
    await page.getByTestId('nav-actions').click()
    await page.getByRole('button',{name:'Accept',exact:true}).first().click()
    await expect(page.getByText('Possible matches in Obsidian')).toBeVisible()
    await page.getByRole('button',{name:'Already covered'}).click()
    await expect(page.getByText('Review CRM-42',{exact:true})).toHaveCount(0)
    await page.getByRole('button',{name:'Accept',exact:true}).click()
    await expect(page.getByText('No suggestions to review.')).toBeVisible()
    await expect(page.getByText(/Queued for Codex/)).toBeVisible()
    expect(readdirSync(join(vault,'Work/Tasks'))).toEqual(['Release.md'])
    await page.reload()
    await expect(page.getByText('No suggestions to review.')).toBeVisible()
  } finally { await app.close(); rmSync(profile,{recursive:true,force:true}) }
})
