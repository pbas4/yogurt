export type MeetingEdit = { kind: 'split'; atMs: number } | { kind: 'merge'; nextId: string }
export type MeetingEditChoices = { durationMs: number; others: { id: string; title: string; startedAt: number }[] }
export type MeetingEditError = 'unavailable' | 'busy' | 'time' | 'audio' | 'mixed' | 'too-long' | 'failed'
export type MeetingEditResult = { ids: string[] } | { error: MeetingEditError }

export type MeetingEditsApi = {
  choices(id: string): Promise<MeetingEditChoices | null>
  apply(id: string, edit: MeetingEdit): Promise<MeetingEditResult>
}

/** Elapsed minutes and seconds, with optional hours and milliseconds. */
export function parseEditTime(input: string): number | null {
  const match = /^(?:(\d{1,2}):([0-5]\d)|(\d{1,4})):([0-5]\d)(?:[.,](\d{1,3}))?$/.exec(input.trim())
  if (!match) return null
  const minutes = Number(match[1] ?? 0) * 60 + Number(match[2] ?? match[3])
  return (minutes * 60 + Number(match[4])) * 1000 + Number((match[5] ?? '').padEnd(3, '0')) || null
}
