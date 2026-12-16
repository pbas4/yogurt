import { useEffect, useRef, useState } from 'react'
import { t } from '../../../shared/i18n'
import {
  AUTO_TEMPLATE, BUILTIN_TEMPLATE, TEMPLATE_INSTRUCTIONS_MAX, TEMPLATE_NAME_MAX, templateNameTaken, validTemplate,
  type TemplateChoices, type TemplateDraft,
} from '../../../shared/summaryTemplates'
import { SettingsLabel, SettingsSelect } from './SettingsKit'
import { ReadError } from './InlineError'

/** In Settings we edit the default. A note keeps its own selection while Settings is open over it. */
function useTemplates(meetingId?: string, title?: string, active = false) {
  const [choices, setChoices] = useState<TemplateChoices>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(false)
  const revision = useRef(0)
  const read = async () => {
    const request = ++revision.current
    try {
      const next = await window.yogurt.templates.get(meetingId)
      if (request === revision.current) { setChoices(next); setError(false) }
    } catch { if (request === revision.current) setError(true) }
  }
  useEffect(() => {
    const off = meetingId ? window.yogurt.templates.onChange(read) : undefined
    const folders = meetingId ? window.yogurt.folders.onChange(read) : undefined
    const meetings = meetingId ? window.yogurt.meetings.onChange(read) : undefined
    void read()
    return () => { revision.current++; off?.(); folders?.(); meetings?.() }
  }, [meetingId, title, active])
  const change = async (save: () => Promise<TemplateChoices>) => {
    if (busy) return false
    const request = ++revision.current
    setBusy(true); setError(false)
    try {
      const next = await save()
      if (request === revision.current) setChoices(next)
      return true
    } catch { setError(true); return false }
    finally { setBusy(false) }
  }
  const automatic = active && choices?.automatic
  const select = (id: string, disabled: boolean) => choices && (
    <SettingsSelect id={id} data-testid={id} disabled={disabled || busy}
      value={automatic ? AUTO_TEMPLATE : choices.selectedId}
      display={automatic ? <bdi className="break-all">{choices.templates.find(t => t.id === choices.selectedId)?.name ?? BUILTIN_TEMPLATE}</bdi> : undefined}
      onValueChange={value => { void change(() => window.yogurt.templates.choose(value, meetingId)) }}
      items={[...(active ? [{ value: AUTO_TEMPLATE, label: t('Auto') }] : []), { value: '', label: BUILTIN_TEMPLATE }, ...choices.templates.map(template => ({
        value: template.id, label: <bdi className="break-all">{template.name}</bdi>,
      }))]} />
  )
  const warning = error && (choices
    ? <p role="alert" className="text-[13px] text-danger">{t("Couldn't save your changes")}</p>
    : <ReadError testId="template-read-error" retry={read} />)
  return { choices, busy, change, select, warning }
}

export function NoteTemplate({ meetingId, title, active, disabled, hasSummary }: {
  meetingId: string; title: string; active: boolean; disabled: boolean; hasSummary: boolean
}) {
  const { choices, select, warning } = useTemplates(meetingId, title, active)
  const why = choices?.explanation?.length ? (
    <details className="text-[12px] text-muted">
      <summary className="cursor-pointer">Why these settings?</summary>
      {choices.explanation.map(line => <p key={line}>{line}</p>)}
    </details>
  ) : null
  if (!choices?.templates.length) return <>{why}{warning}</>
  return <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-[13px] text-muted">
    <span id="note-summary-template-label">{t('Summary template')}</span>
    {select('note-summary-template', disabled)}
    {active && choices.automatic && <span className="text-[12px]">{t('Auto')}</span>}
    {hasSummary && <span className="text-[12px]">{t('Existing summaries stay unchanged.')}</span>}
    {why}
    {warning}
  </div>
}

export function SummaryTemplates() {
  const { choices, busy, change, select, warning } = useTemplates()
  const [draft, setDraft] = useState<TemplateDraft>()
  const [deleting, setDeleting] = useState<string>()
  const taken = draft && templateNameTaken(choices?.templates ?? [], draft)
  const submit = async () => {
    if (!draft || taken || !validTemplate(draft)) return
    if (await change(() => window.yogurt.templates.save(draft))) setDraft(undefined)
  }
  const remove = async (id: string) => {
    if (await change(() => window.yogurt.templates.remove(id))) setDeleting(undefined)
  }
  return <div className="settings-group">
    <div className="settings-row">
      <div className="settings-row-copy">
        <SettingsLabel htmlFor="default-summary-template">{t('Summary template')}</SettingsLabel>
        <p className="settings-description">{t('Default for new meetings')}</p>
      </div>
      {select('default-summary-template', !choices?.templates.length || !!draft || !!deleting)}
      <button className="workspace-button" data-testid="template-add" disabled={!choices || busy || !!draft || !!deleting}
        onClick={() => setDraft({ name: '', instructions: '' })}>{t('New template')}</button>
    </div>
    {warning && <div className="settings-row">{warning}</div>}
    {draft && <form className="settings-row" onSubmit={event => { event.preventDefault(); void submit() }}>
      <fieldset disabled={busy} className="grid w-full min-w-0 gap-3 text-[13px]">
        <label className="grid gap-1">{t('Name')}
          <input autoFocus required data-testid="template-name" className="rounded-lg border border-line bg-bg px-3 py-2"
            maxLength={TEMPLATE_NAME_MAX} value={draft.name} aria-invalid={taken}
            onChange={event => setDraft({ ...draft, name: event.target.value })} />
        </label>
        {taken && <p role="alert" className="text-danger">{t('Use a different name.')}</p>}
        <label className="grid gap-1">{t('Instructions')}
          <textarea required data-testid="template-instructions" className="resize-y rounded-lg border border-line bg-bg px-3 py-2"
            rows={5} maxLength={TEMPLATE_INSTRUCTIONS_MAX} placeholder={t('Group decisions, questions and next steps separately.')}
            value={draft.instructions} onChange={event => setDraft({ ...draft, instructions: event.target.value })} />
        </label>
        <div className="flex flex-wrap items-center gap-2">
          <span className="me-auto text-[12px] text-muted">{draft.instructions.length} / {TEMPLATE_INSTRUCTIONS_MAX}</span>
          <button type="button" className="ghost-btn" onClick={() => setDraft(undefined)}>{t('Cancel')}</button>
          <button className="workspace-button primary" data-testid="template-save" disabled={taken || !validTemplate(draft)}>{t('Save')}</button>
        </div>
      </fieldset>
    </form>}
    {choices?.templates.map(template => <div key={template.id} className="settings-row">
      {deleting === template.id ? <>
        <div className="settings-row-copy">
          <span>{t('Delete “{name}”?', { name: template.name })}</span>
          <p className="settings-description">{t('Existing summaries stay unchanged.')}</p>
        </div>
        <button className="ghost-btn" disabled={busy} onClick={() => setDeleting(undefined)}>{t('Cancel')}</button>
        <button className="workspace-button" data-testid="template-delete" disabled={busy} onClick={() => void remove(template.id)}>{t('Delete')}</button>
      </> : <>
        <div className="settings-row-copy">
          <bdi className="text-[13px] font-medium">{template.name}</bdi>
          <p className="settings-description line-clamp-2" dir="auto">{template.instructions}</p>
        </div>
        <button className="ghost-btn" data-testid="template-edit" disabled={busy || !!draft || !!deleting}
          aria-label={t('Edit {name}', { name: template.name })} onClick={() => setDraft(template)}>{t('Edit')}</button>
        <button className="ghost-btn" data-testid="template-remove" disabled={busy || !!draft || !!deleting}
          aria-label={t('Remove {name}', { name: template.name })} onClick={() => setDeleting(template.id)}>{t('Remove')}</button>
      </>}
    </div>)}
  </div>
}
