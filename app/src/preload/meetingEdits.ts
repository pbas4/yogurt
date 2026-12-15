import { ipcRenderer } from 'electron'
import type { MeetingEditsApi } from '../shared/meetingEdits'

export const meetingEdits: MeetingEditsApi = {
  choices: id => ipcRenderer.invoke('meeting-edits:choices', id),
  apply: (id, edit) => ipcRenderer.invoke('meeting-edits:apply', id, edit),
}
