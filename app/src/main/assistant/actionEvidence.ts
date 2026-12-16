import { clean } from '../../shared/assistant'
import { AUDIO_SPEAKER } from '../../shared/audioUpload'
import { isMine } from '../../shared/micVoice'
import type { Meeting } from '../store'

type Line = { speaker?: string | null; track: string; text: string; startMs: number; endMs?: number }
export const commitment = /^(?:(?:yes|okay|ok|sure)[,!.]?\s+)?(?:i['’]ll|i will|i commit to|i am going to|i['’]m going to)\s+/i

// Prefer missing a weak candidate over turning conversation into work. Require
// an identifiable deliverable, recipient, ticket or concrete scheduling detail.
const verbs = new Set(
  `
  add address agree align analyse analyze approve arrange ask assign audit book build call change check clarify clean
  close collect compare complete confirm contact coordinate create deliver deploy design discuss document draft email
  escalate estimate evaluate export file finalize finalise finish fix follow gather implement inform install investigate
  invite link merge migrate notify open organize organise plan post prepare prioritize provide publish push raise reach record
  refactor release remove reply report request resolve review run schedule send set share ship submit summarize sync
  test update upload validate verify write
`
    .trim()
    .split(/\s+/),
)
const filler = new Set(
  `
  a an the of to on at with for and by in from about up out into over back through that this these those here there
  then it its something everything anything things thing stuff one some you your we us our them their me my him her
  everyone all later soon again now quickly just once more after before meeting call next week today tomorrow monday
  tuesday wednesday thursday friday saturday sunday
`
    .trim()
    .split(/\s+/),
)
const uncertain =
  /\?|\b(?:maybe|possibly|probably|hopefully|might|could|should|would|perhaps|unless|if|i (?:think|guess|suppose)|never mind|someday|sometime|eventually|already|completed|cancelled|canceled|never|not|instead)\b|n['’]t\b/
const live =
  /\b(?:now|in (?:a|one|a few) (?:seconds?|moments?)|during this (?:call|meeting)|as we speak|in the chat|on (?:my|the) screen)\b|^share\b.*\b(?:screen|window|tab)\b/

export function concrete(text: string, personal = false) {
  const value = clean(text)
  if (value.length > 200 || uncertain.test(value) || live.test(value) || /[.!;]\s/.test(value)) return false
  const [verb, ...rest] = value.split(' ')
  if (!verbs.has(verb)) return false
  const body = rest.join(' ')
  // Opening a window or document is usually part of the call.
  if (verb === 'open' && !/^(?:(?:a|an|the) )?(?:pull request|merge request|pr|issue|ticket)\b/.test(body)) return false
  const words = new Set((body.match(/[\p{L}\p{N}]+/gu) || []).filter((w) => !filler.has(w) && /\p{L}/u.test(w)))
  if (!words.size) return false
  return (
    personal ||
    words.size >= 2 ||
    /^(?:send|share|deliver|email|publish) (?:the )?(?:report|agenda|slides|roadmap|proposal|contract|invoice)[.!]?$/.test(value) ||
    /\b[a-z][a-z0-9_]+-\d+\b|\b(?:today|tomorrow|(?:by|before|on) (?:next )?\w+day)\b/.test(body)
  )
}

export function ownerNames(owner: string, m: Meeting) {
  const full = clean(owner)
  if (!full) return []
  const first = full.split(' ')[0]
  const collision = m.attendees.some(
    (p) => clean(p.name).split(' ')[0] === first && !(m.ownEmail && p.email && clean(p.email) === clean(m.ownEmail)),
  )
  return collision ? (full === first ? [] : [full]) : [...new Set([full, first])]
}

// A summary may repeat a promise or a request addressed to the owner. Never
// treat a mention, another speaker's promise or a partial quote as evidence.
const wording = (text: string) => clean(text).replace(/[.!]+$/, '')

// Resolve only direct corrections in the next breath. Another voice or an
// unrelated change of plan cannot withdraw the owner's promise.
function retracted(line: Line, next?: Line) {
  if (!next || next.speaker === AUDIO_SPEAKER || !isMine(next)) return false
  const gap = next.startMs - (line.endMs ?? line.startMs)
  if (next.startMs < line.startMs || gap > 8000) return false
  const correction = wording(next.text).replace(/^(?:actually|wait|sorry)[,.:]?\s+/, '')
  if (/^(?:never ?mind|scratch that|forget (?:it|that)|i (?:won['’]t|will not) do (?:it|that))$/.test(correction)) return true
  return /^[\p{L}'’-]+(?: [\p{L}'’-]+)? will (?:do|handle|take care of) (?:it|that) instead$/u.test(correction)
}

export function spokenEvidence(lines: Line[], names: string[]) {
  const evidence = new Map<string, { line: Line; promise: boolean; action: string }>()
  for (const [index, line] of lines.entries()) {
    if (line.speaker === AUDIO_SPEAKER) continue
    const raw = line.text.trim()
    const promise = isMine(line) && commitment.test(raw)
    let action = ''
    if (promise) action = raw.replace(commitment, '').trim()
    else if (!isMine(line)) {
      const match = /^([^,:]+)[,:]\s*please\s+(.+)$/i.exec(raw)
      if (match && names.includes(clean(match[1]))) action = match[2]
    }
    if (!action || !concrete(action)) continue
    const key = wording(action)
    if (promise && retracted(line, lines[index + 1])) {
      // Clear any earlier repetition too, so a matching summary cannot revive it.
      evidence.delete(key)
      continue
    }
    if (!evidence.has(key) || promise) evidence.set(key, { line, promise, action })
  }
  return { entries: evidence.values(), find: (text: string) => evidence.get(wording(text)) }
}
