export const defaultAccess = {
  titles: true,
  summaries: true,
  transcripts: true,
  notes: true,
  people: true,
  emails: false,
  audio: false,
  live: false,
  trash: false,
  from: '',
  until: '',
  excluded: [] as string[],
}
export type Access = typeof defaultAccess
export type Audit = { at: number; client: string; tool: string; allowed: boolean; meeting?: string }
export function validAccess(value: Access) {
  return (
    Object.entries(defaultAccess).every(
      ([k, v]) => typeof v !== 'boolean' || typeof value[k as keyof Access] === 'boolean',
    ) &&
    [value.from, value.until].every(
      (d) => typeof d === 'string' && (!d || (/^\d{4}-\d\d-\d\d$/.test(d) && Number.isFinite(Date.parse(d)))),
    ) &&
    (!value.from || !value.until || value.from <= value.until) &&
    Array.isArray(value.excluded) &&
    value.excluded.every((id) => typeof id === 'string' && /^[\w-]{1,64}$/.test(id))
  )
}
