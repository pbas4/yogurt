import { dialog, ipcMain, type BrowserWindow } from 'electron'
import type { PublishApi } from '../../shared/publish'
import type { Store } from '../store'
import { chooseVault, publishSettings, configurePublish, publishPreview, publishNote, acceptAction } from './exports'
import { PublishError } from './vault'

export function hookPublish(store: Store, window: () => BrowserWindow | null | undefined, me: () => string) {
  function handle<K extends keyof PublishApi>(key: K, action: PublishApi[K]) {
    ipcMain.handle('publish:' + key, async (event, ...values: Parameters<PublishApi[K]>) => {
      const web = window()?.webContents
      if (!web || web !== event.sender || web.mainFrame !== event.senderFrame) throw new Error('Main window only')
      try {
        return await (action as (...args: Parameters<PublishApi[K]>) => Promise<unknown>)(...values)
      } catch (error) {
        throw new Error(
          error instanceof PublishError
            ? error.message
            : 'Could not complete the export. Check your settings and folder permissions.',
        )
      }
    })
  }
  handle('settings', async () => publishSettings(store, me()))
  handle('configure', async (fields) => {
    configurePublish(store, fields)
    window()?.webContents.send('meetings:changed')
    return publishSettings(store, me())
  })
  handle('vault', async (choose) => {
    if (choose === false) chooseVault(store, '')
    else if (choose === true) {
      const result = await dialog.showOpenDialog(window()!, {
        title: 'Choose an Obsidian vault',
        properties: ['openDirectory'],
      })
      if (!result.canceled && result.filePaths[0]) chooseVault(store, result.filePaths[0])
    }
    return publishSettings(store, me())
  })
  handle('preview', (target) => publishPreview(store, target, me()))
  handle('save', (target, hash) => publishNote(store, target, hash, me()))
  handle('accept', async (key, choice) => {
    const result = await acceptAction(store, key, me(), choice)
    if ('notice' in result) window()?.webContents.send('meetings:changed')
    return result
  })
}
