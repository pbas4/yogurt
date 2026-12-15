import type { Store, Person } from '../store'
import { digest, monday } from '../../shared/assistant'
import { searchPersonKey } from '../../shared/searchPeople'
import { put, read } from './config'
import { scan, report } from './insights'

export function attendance(s: Store, id: string, p: Person, present: boolean) {
  const m = s.meeting(id)
  if (
    !m ||
    m.private ||
    m.trashedAt != null ||
    typeof present !== 'boolean' ||
    !m.attendees.some((a) => searchPersonKey(a) === searchPersonKey(p))
  )
    throw Error('Unknown attendee')
  const confirmed = read<Record<string, string[]>>(s.db, 'confirmed', {})
  const found = new Set(confirmed[id] ?? [])
  if (present) found.add(searchPersonKey(p))
  else found.delete(searchPersonKey(p))
  put(s.db, 'confirmed', { ...confirmed, [id]: [...found] })
}
/** Only the date is persisted. Rebuild on view so newly private or trashed notes never survive in an old report. */
export function tick(s: Store, owner: string, now: number) {
  const batch = scan(s, owner, 4)
  const date = new Date(now)
  const start = monday(now)
  if (batch === 4) return ''
  if (date.getDay() !== 0 && (date.getDay() < 5 || (date.getDay() === 5 && date.getHours() < 16))) return ''
  if (read<number>(s.db, 'digest', 0) === start) return ''
  const data = report(s)
  const summary = digest(data.meetings, data.items, now)
  put(s.db, 'digest', start)
  return summary
}
