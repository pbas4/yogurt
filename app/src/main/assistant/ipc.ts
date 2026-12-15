import { app, dialog, ipcMain, type BrowserWindow } from 'electron'
import { readFile, writeFile, stat } from 'node:fs/promises'
import type { AssistantCommand, AssistantState } from '../../shared/assistant'
import { defaultAccess, validAccess } from '../../shared/access'
import type { Store } from '../store'
import { contacts, configuration, mergePeople, profile, put, read, restore, rules, setRules } from './config'
import { report, scan, changeItem } from './insights'
import { attendance, tick } from './schedule'

async function transfer(s: Store, win: BrowserWindow, load: boolean) {
  const filters = [{ name: 'Yogurt Local configuration', extensions: ['json'] }]
  if (!load) {
    const file = await dialog.showSaveDialog(win, { defaultPath: 'Yogurt Local settings.json', filters })
    if (!file.filePath) return
    await writeFile(file.filePath, JSON.stringify(configuration(s), null, 2), { mode: 0o600 })
    return 'Configuration saved'
  }
  const file = await dialog.showOpenDialog(win, { properties: ['openFile'], filters })
  if (!file.filePaths[0]) return
  const path = file.filePaths[0]
  if ((await stat(path)).size > 16_000_000) throw Error('File too large')
  const data = JSON.parse(await readFile(path, 'utf8'))
  const confirm = await dialog.showMessageBox(win, {
    type: 'question',
    message: 'Restore this trusted configuration?',
    detail:
      'Replaces rules and the default template. Matching templates and people will be updated. Existing meetings stay in place.',
    buttons: ['Cancel', 'Restore'],
    defaultId: 0,
    cancelId: 0,
  })
  if (confirm.response !== 1) return
  restore(s, data)
  return 'Configuration restored'
}
export function hookAssistant(s: Store, window: () => BrowserWindow | undefined | null, me: () => string) {
  const owner = () => read<string>(s.db, 'owner', '') || me()
  function refresh() {
    try {
      const ready = tick(s, owner(), Date.now())
      if (ready) window()?.webContents.send('assistant:ready')
    } catch {
      console.warn('Yogurt could not refresh the weekly digest.')
    }
  }
  const first = setTimeout(refresh, 4000)
  const timer = setInterval(refresh, 30000)
  app.on('will-quit', () => {
    clearTimeout(first)
    clearInterval(timer)
  })
  ipcMain.handle('assistant:run', async (event, cmd: AssistantCommand): Promise<AssistantState> => {
    const win = window()
    if (!win || win.webContents !== event.sender || win.webContents.mainFrame !== event.senderFrame)
      throw Error('Main window only')
    let notice: string | undefined
    const db = s.db
    switch (cmd.type) {
      case 'load':
      case 'access':
        break
      case 'permissions':
        if (!validAccess(cmd.value)) throw Error('Check dates')
        put(db, 'access', cmd.value)
        notice = 'Permissions saved'
        break
      case 'clearAudit':
        put(db, 'audit', [])
        break
      case 'readDigest':
        put(db, 'readDigest', read(db, 'digest', 0))
        break
      case 'item':
        s.writeAtomically(() => changeItem(s, cmd.key, cmd.status, cmd.replaces))
        break
      case 'attendance':
        attendance(s, cmd.id, cmd.person, cmd.present)
        break
      case 'rules':
        setRules(s, cmd.list)
        notice = 'Rules saved'
        break
      case 'merge':
        mergePeople(s, cmd.id, cmd.other)
        notice = 'Profiles merged'
        break
      case 'profile':
        profile(s, cmd.id, cmd.value)
        notice = 'Profile saved'
        break
      case 'backup':
      case 'restore':
        notice = await transfer(s, win, cmd.type === 'restore')
        break
      default:
        throw Error('Unknown action')
    }
    const limited = cmd.type === 'access' || cmd.type === 'permissions' || cmd.type === 'clearAudit'
    const pending = !limited && scan(s, owner(), 12) === 12
    const digestAt = read<number>(db, 'digest', 0)
    return {
      notice,
      pending,
      ...(limited ? { items: [], meetings: [] } : report(s)),
      digestAt,
      unread: digestAt > read<number>(db, 'readDigest', 0),
      contacts: limited ? [] : contacts(s),
      templates: s.summaryTemplates().templates.map((t) => t.name),
      rules: rules(s),
      folders: s.folders().map(({ name, id }) => ({ name, id })),
      access: read(db, 'access', defaultAccess),
      audit: limited ? read(db, 'audit', []) : [],
    }
  })
}
