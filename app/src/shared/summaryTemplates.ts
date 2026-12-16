export const TEMPLATE_NAME_MAX = 80
export const TEMPLATE_INSTRUCTIONS_MAX = 2000
export const AUTO_TEMPLATE = '@auto'
export const BUILTIN_TEMPLATE = 'Yogurt'

export type SummaryTemplate = { id: string; name: string; instructions: string }
export type TemplateDraft = Omit<SummaryTemplate, 'id'> & { id?: string }
/** An empty selection uses Yogurt's built-in format, even if a different default is set later. */
export type TemplateChoices = { templates: SummaryTemplate[]; selectedId: string; automatic?: boolean; explanation?: string[] }

export function templateNameTaken(templates: SummaryTemplate[], draft: TemplateDraft) {
  const key = (name: string) => name.trim().normalize('NFKC').toLowerCase()
  const name = key(draft.name)
  return name === key(BUILTIN_TEMPLATE) || templates.some(t => t.id !== draft.id && key(t.name) === name)
}

export function validTemplate(draft: unknown): draft is TemplateDraft {
  if (!draft || typeof draft !== 'object') return false
  const { id, name, instructions } = draft as Partial<SummaryTemplate>
  return (id === undefined || (typeof id === 'string' && /^[\w-]{1,64}$/.test(id)))
    && typeof name === 'string' && name.length <= TEMPLATE_NAME_MAX && !!name.trim() && !/[\r\n\0]/.test(name)
    && typeof instructions === 'string' && instructions.length <= TEMPLATE_INSTRUCTIONS_MAX && !!instructions.trim() && !instructions.includes('\0')
}
