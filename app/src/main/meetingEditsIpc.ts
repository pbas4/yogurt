import { ipcMain, type BrowserWindow, type IpcMainInvokeEvent } from 'electron'
import { createMeetingEdits } from './meetingEdits'

export function hookMeetingEdits(d: Parameters<typeof createMeetingEdits>[0] & { window(): BrowserWindow | undefined }) {
  const edits = createMeetingEdits(d)
  const allowed = (e: IpcMainInvokeEvent) => {
    const web = d.window()?.webContents
    return !!web && e.sender === web && e.senderFrame === web.mainFrame
  }
  ipcMain.handle('meeting-edits:choices', (e, id: unknown) => allowed(e) ? edits.choices(id) : null)
  ipcMain.handle('meeting-edits:apply', (e, id: unknown, edit: unknown) => allowed(e) ? edits.apply(id, edit) : { error: 'unavailable' })
}
