import { ipcRenderer } from 'electron'
import type { PublishApi } from '../shared/publish'

export const publish: PublishApi = {
  settings: () => ipcRenderer.invoke('publish:settings'),
  configure: fields => ipcRenderer.invoke('publish:configure', fields),
  vault: choose => ipcRenderer.invoke('publish:vault', choose),
  preview: target => ipcRenderer.invoke('publish:preview', target),
  save: (target, hash) => ipcRenderer.invoke('publish:save', target, hash),
  accept: (key, choice) => ipcRenderer.invoke('publish:accept', key, choice),
}
