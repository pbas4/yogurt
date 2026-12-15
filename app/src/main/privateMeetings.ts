import type { DatabaseSync } from 'node:sqlite'
import { matchesEvent } from '../shared/calendarIdentity'

/** Apply before limiting or counting results. The column is always a SQL identifier supplied by the caller. */
export const publicMeeting = (column: string) => `${column} NOT IN (SELECT meeting_id FROM private_meetings)`

export function isPrivate(db: DatabaseSync, id: string): boolean {
  return !!db.prepare('SELECT 1 FROM private_meetings WHERE meeting_id = ?').get(id)
}

/** A whole Ask thread may contain follow-ups to an earlier private answer. Older turns only kept citations. */
const mentionsMeeting = `conversations.legacy_meeting_id = p.meeting_id OR instr(conversations.chips, json_quote(p.meeting_id))
    OR instr(conversations.first_chips, json_quote(p.meeting_id)) OR instr(conversations.draft_chips, json_quote(p.meeting_id))
    OR EXISTS (
      SELECT 1 FROM conversation_turns t WHERE t.conversation_id = conversations.id AND (
        instr(t.used_meetings, json_quote(p.meeting_id)) OR instr(t.sources, json_quote(p.meeting_id))
        OR instr(t.scope, json_quote(p.meeting_id)) OR instr(t.steps, json_quote(p.meeting_id))
      )
    )`
export const privateConversation = `(conversations.private_context OR EXISTS (
  SELECT 1 FROM private_meetings p WHERE ${mentionsMeeting}
))`
export const privateConversationForDeletion = `EXISTS (
  SELECT 1 FROM private_meetings p WHERE p.meeting_id = ? AND (${mentionsMeeting})
)`

/** Match aliases, moved events, and private notes in the Trash too. Read once per calendar result. */
export function privateEvents(db: DatabaseSync) {
  const ids = db.prepare(`SELECT event_id FROM meetings JOIN private_meetings ON meeting_id = id
    WHERE event_id IS NOT NULL`).all().map(row => String(row.event_id))
  return (event: Parameters<typeof matchesEvent>[0]) => ids.some(id => matchesEvent(event, id))
}
