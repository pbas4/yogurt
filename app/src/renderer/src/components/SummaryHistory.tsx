import { useEffect, useState } from 'react'
import { language, t } from '../../../shared/i18n'
import type { SummaryVersion } from '../../../shared/types'
import { Modal, ModalClose } from './Modal'
import { comparedLines } from '../summaryComparison'

function versionLabel(version: SummaryVersion) {
  const kind = version.preview ? 'Preview' : version.edited ? 'Edited' : 'Generated'
  return kind + ' · ' + new Date(version.at).toLocaleString(language())
}

/** Keep the exact Markdown visible. The same text is used as the restore precondition in main. */
export function SummaryHistory({ id, current, edited, previewId, beforeApply, close }: {
  id: string; current: string; edited: boolean; previewId: number; beforeApply: () => Promise<boolean>; close: (applied: boolean) => void
}) {
  const [versions, setVersions] = useState<SummaryVersion[]>()
  const [selection, select] = useState(previewId)
  const [loaded, setLoaded] = useState<{ id: number; text: string }>()
  const [failed, setFailed] = useState(false)
  const [saving, setSaving] = useState(false)
  const selected = versions?.find(v => v.id === selection)
  const text = loaded?.id === selection ? loaded.text : undefined
  useEffect(() => {
    let alive = true
    void window.yogurt.notes.versions(id).then(list => {
      if (!alive) return
      setVersions(list)
      if (!previewId && list.length) select(list[0].id)
      if (previewId && !list.some(v => v.id === previewId)) setFailed(true)
    }, () => { if (alive) setFailed(true) })
    return () => { alive = false }
  }, [id, previewId])
  useEffect(() => {
    if (!selected) return
    let alive = true
    setFailed(false)
    void window.yogurt.notes.version(id, selected.id).then(value => {
      if (!alive) return
      if (value === undefined) setFailed(true)
      else setLoaded({ id: selected.id, text: value })
    }, () => { if (alive) setFailed(true) })
    return () => { alive = false }
  }, [id, selected])
  const apply = async () => {
    if (saving || !selected || text === undefined) return
    setSaving(true)
    try {
      if (await beforeApply() && await window.yogurt.notes.applyVersion(id, selected.id, current)) {
        close(true)
        return
      }
    } catch { /* a failed write rolls back the archive and the active text together */ }
    setSaving(false)
    setFailed(true)
  }
  return <Modal title={previewId ? 'Compare summaries' : 'Summary history'} testId="summary-history-dialog"
    description="The latest 20 versions and previews are saved with this meeting."
    className="summary-history" busy={saving} onCancel={() => close(false)}>
    <div className="mb-5 grid gap-3 px-5 text-[13px]">
      {versions?.length === 0 && <p className="text-muted">No previous versions yet.</p>}
      {versions && versions.length > 0 && <>
        <select aria-label="Summary version" value={selection} disabled={saving} onChange={event => select(Number(event.target.value))}
          className="min-w-0 rounded-lg border border-line bg-bg px-2 py-1.5">
          {versions.map((v, i) => <option value={v.id} key={v.id}>{versions.length - i} · {versionLabel(v)}</option>)}
        </select>
        <div className="grid grid-cols-2 gap-3">
          {([['summary-current', 'Current summary', current], ['summary-preview', selected?.preview ? 'New summary' : 'Previous summary', text]] as const).map(([testId, label, content]) =>
            <section key={testId} className="min-w-0">
              <h3 className="mb-2 font-medium">{label}</h3>
              <div key={selection} tabIndex={0} role="region" aria-label={label} data-testid={testId} dir="auto" className="h-[44vh] select-text overflow-auto whitespace-pre-wrap rounded-lg border border-line bg-bg p-3 leading-relaxed [overflow-wrap:anywhere]">
                {content === undefined || text === undefined ? content ?? '…'
                  : comparedLines(content, testId === 'summary-current' ? text : current).map((line, i) =>
                    line.changed ? <mark key={i}>{line.text}</mark> : line.text)}
              </div>
            </section>)}
        </div>
        {current === text && <p className="text-muted">These summaries are identical.</p>}
        {edited && text !== undefined && current !== text && <p className="text-muted">{t('Your edits to the summary will be replaced.')} You can restore them from history.</p>}
      </>}
      {failed && <p role="alert" className="text-danger">Could not load or apply that version. Close history and try again.</p>}
    </div>
    <div className="modal-actions">
      <ModalClose data-dialog-cancel disabled={saving} className="workspace-button">{previewId ? 'Keep current' : t('Close')}</ModalClose>
      {selected && <button className="modal-button primary" data-testid="summary-version-apply" disabled={saving || text === undefined || text === current}
        onClick={() => void apply()}>{selected.preview ? 'Use new summary' : 'Restore version'}</button>}
    </div>
  </Modal>
}
