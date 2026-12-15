import { useEffect, useState } from 'react'
import type { JiraDraft, PublishPreview, PublishSettingsValue, PublishTarget } from '../../../shared/publish'
import { Modal, ModalClose } from './Modal'
import { t } from '../../../shared/i18n'
import './publish.css'

const message = (error: unknown) =>
  error instanceof Error ? error.message.replace(/^.*?Error: /, '') : 'Could not complete the export.'

export function PublishSettings() {
  const [values, setValues] = useState<PublishSettingsValue>()
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    void window.yogurt.publish
      .settings()
      .then(setValues)
      .catch((e) => setError(message(e)))
  }, [])
  const update = async (choice: 'choose' | 'remove' | 'save') => {
    if (!values || busy) return
    setBusy(true)
    setError('')
    setNotice('')
    try {
      if (choice === 'save') {
        const { author, jira, projectId, issueType } = values
        setValues(await window.yogurt.publish.configure({ author, jira, projectId, issueType }))
        setNotice('Export settings saved')
      } else {
        const { vault } = await window.yogurt.publish.vault(choice === 'choose')
        setValues({ ...values, vault })
      }
    } catch (e) {
      setError(message(e))
    } finally {
      setBusy(false)
    }
  }
  return (
    <section className="ya-box">
      <h2>Obsidian and Jira</h2>
      <p>Exports run only when you request them. Review each note or draft before it leaves Yogurt.</p>
      {values && (
        <fieldset disabled={busy}>
          <div className="ya-line">
            <button className="workspace-button" onClick={() => void update('choose')}>
              {values.vault ? 'Change vault' : 'Choose Obsidian vault'}
            </button>
            {values.vault && (
              <button className="workspace-button" onClick={() => void update('remove')}>
                Disconnect vault
              </button>
            )}
          </div>
          {values.vault && <p>{values.vault}</p>}
          <p>
            Meetings go to Wiki/Meetings, decisions to Wiki/Decisions and personal follow-ups to Work/Tasks. Use a unique
            name from Wiki/People for your task owner.
          </p>
          <div className="ya-grid">
            {(
              [
                ['author', 'Your name', ''],
                ['jira', 'Jira site', 'https://team.atlassian.net'],
                ['projectId', 'Numeric project ID', ''],
                ['issueType', 'Numeric issue type ID', ''],
              ] as const
            ).map(([k, label, placeholder]) => (
              <label key={k}>
                {label}
                <input
                  maxLength={k === 'author' ? 200 : k === 'jira' ? 255 : 15}
                  value={values[k]}
                  placeholder={placeholder}
                  onChange={(event) => {
                    setValues({ ...values, [k]: event.target.value })
                    setNotice('')
                  }}
                />
              </label>
            ))}
          </div>
          <p>Your name also helps identify action items. The site enables Jira links. Add both IDs for issue drafts.</p>
          <button className="workspace-button primary" onClick={() => void update('save')}>
            Save export settings
          </button>
        </fieldset>
      )}
      {error && <p role="alert">{error}</p>}
      {notice && <p role="status">{notice}</p>}
    </section>
  )
}

type Props = { id?: string; itemKey?: string; register?: boolean; beforePublish?: () => Promise<boolean> }
export function PublishButton({ id, itemKey, register, beforePublish }: Props) {
  const [target, setTarget] = useState<PublishTarget | 'jira'>()
  const [error, setError] = useState('')
  const [progress, setProgress] = useState('')
  const [busy, setBusy] = useState(false)
  const [preview, setPreview] = useState<PublishPreview>()
  const [draft, setDraft] = useState<JiraDraft>()
  const [copied, setCopied] = useState(false)
  const review = async (target: PublishTarget | 'jira') => {
    setBusy(true)
    setError('')
    setProgress('')
    setTarget(target)
    setPreview(undefined)
    setDraft(undefined)
    setCopied(false)
    try {
      if (beforePublish && !(await beforePublish())) {
        setError(t("Couldn't save your changes"))
        return
      }
      if (target === 'jira') setDraft(await window.yogurt.publish.draft(itemKey!))
      else setPreview(await window.yogurt.publish.preview(target))
    } catch (e) {
      setError(message(e))
    } finally {
      setBusy(false)
    }
  }
  const submit = async () => {
    if (!target || busy) return
    setBusy(true)
    setError('')
    try {
      if (target === 'jira' && draft && itemKey) {
        await window.yogurt.publish.open(itemKey, draft)
        setProgress('Review the fields in Jira. If they are blank, copy the draft below.')
      } else if (target !== 'jira' && preview) {
        const state = await window.yogurt.publish.save(target, preview.hash)
        setProgress(state === 'saved' ? 'Saved in the vault.' : 'The vault already has this version.')
      }
    } catch (e) {
      setError(message(e))
    } finally {
      setBusy(false)
    }
  }
  const jira = target === 'jira'
  return (
    <>
      <button
        className="workspace-button"
        aria-haspopup="dialog"
        data-testid="publish-obsidian"
        disabled={busy}
        onClick={() =>
          void review(
            register ? { kind: 'register' } : itemKey ? { kind: 'action', key: itemKey } : { kind: 'meeting', id: id! },
          )
        }
      >
        {register ? 'Export decision register' : itemKey ? 'Export follow-up' : 'Export to Obsidian'}
      </button>
      {itemKey && (
        <button className="workspace-button ms-2" aria-haspopup="dialog" disabled={busy} onClick={() => void review('jira')}>
          Draft Jira issue
        </button>
      )}
      {target && (
        <Modal
          title={jira ? 'Review Jira draft' : 'Review Obsidian export'}
          busy={busy}
          onCancel={() => setTarget(undefined)}
          testId="publish-preview"
          description={
            jira
              ? 'Opening Jira sends the fields below in a URL that may appear in browser history. You decide whether to create the issue in Jira.'
              : preview?.update
                ? 'Only the marked Yogurt section changes. Keep your own edits outside it.'
                : 'Review the new note before writing it to your selected vault.'
          }
        >
          {preview && (
            <div className="publish-copy">
              <strong>{preview.file}</strong>
              <pre>{preview.text}</pre>
            </div>
          )}
          {draft && (
            <div className="publish-copy">
              <strong>{draft.site}</strong> · Project {draft.projectId} · Issue type {draft.issueType}
              <pre>{draft.summary + '\n\n' + draft.description}</pre>
              <p>Some Jira sites ignore prefilled fields. You can paste the draft instead.</p>
            </div>
          )}
          {busy && (
            <p role="status" className="publish-copy">
              {t('Preparing…')}
            </p>
          )}
          {progress && (
            <p role="status" className="publish-copy">
              {progress}
            </p>
          )}
          {error && (
            <p role="alert" className="modal-error">
              {error}
            </p>
          )}
          <div className="modal-actions">
            {!progress && (preview || draft) && (
              <button className="modal-button primary" disabled={busy} onClick={() => void submit()}>
                {jira ? 'Open draft in Jira' : preview?.update ? 'Refresh section' : 'Save to vault'}
              </button>
            )}
            {draft && (
              <button
                className="workspace-button"
                disabled={busy}
                onClick={() => {
                  void navigator.clipboard.writeText(draft.summary + '\n\n' + draft.description).then(
                    () => setCopied(true),
                    () => setError('Select the text above to copy it.'),
                  )
                }}
              >
                {copied ? 'Copied' : 'Copy draft'}
              </button>
            )}
            <ModalClose data-dialog-cancel disabled={busy} className="workspace-button">
              {t('Close')}
            </ModalClose>
          </div>
        </Modal>
      )}
    </>
  )
}
