import type { SummaryTemplate } from '../shared/summaryTemplates'

const rules: [RegExp, string][] = [
  [/\b(?:stand ?up|daily (?:scrum|sync|meeting)|daily$)\b/, 'Daily stand-up'],
  [/\b(?:1(?: ?on ?| ?x ?| ?to ?)1|one (?:on|to) one)\b/, '1-on-1'],
  [/\b(?:refinement|backlog grooming)\b/, 'Technical refinement'],
  [/\b(?:retro|retrospective)\b/, 'Sprint retrospective'],
  [/\bleadership(?: (?:meeting|sync|team|weekly|forum)|$)\b/, 'Leadership meeting'],
]

/** A chapter can host another meeting type. Prefer that format, but don't guess between two formats. */
export function titleTemplate(title: string, templates: SummaryTemplate[]) {
  const clean = (text: string) => text.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim()
  // Recognize explicit one-on-one separators before stripping punctuation. Dates and versions also contain 1/1 or 1.1.
  const words = clean(title.normalize('NFKC')
    .replace(/\b1\s*[:\p{Pd}]\s*1\b/gu, '1on1')
    .replace(/^\s*daily\s*[:\p{Pd}]/iu, 'daily sync '))
  const matches = rules.filter(([pattern]) => pattern.test(words))
  if (matches.length > 1) return
  const name = matches[0]?.[1] ?? (/\b(?:fe|front ?end) chapter\b/.test(words) ? 'FE Chapter' : undefined)
  if (!name) return
  const candidates = templates.filter(template => clean(template.name) === clean(name))
  return candidates.length === 1 ? candidates[0] : undefined
}
