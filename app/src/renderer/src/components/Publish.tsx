import { useEffect, useState } from 'react'
import type { PublishPreview, PublishSettingsValue, PublishTarget } from '../../../shared/publish'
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
        const { author, jira } = values
        setValues(await window.yogurt.publish.configure({ author, jira }))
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
      <h2>Obsidian and issue links</h2>
      <p>Accept queues the selected action for Codex. Set up the local Codex approval check to file tasks in Obsidian.</p>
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
            Yogurt checks Work/Tasks for duplicates. Codex uses the selected vault’s personal follow-up template.
            Meeting and decision exports go to Wiki/Meetings and Wiki/Decisions.
          </p>
          <div className="ya-grid">
            {(
              [
                ['author', 'Your name', ''],
                ['jira', 'Jira site', 'https://team.atlassian.net'],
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
          <p>Your name also helps identify action items. The site enables Jira links.</p>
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

type Props = { id?: string; register?: boolean; beforePublish?: () => Promise<boolean> }
export function PublishButton({ id, register, beforePublish }: Props) {
  const [target, setTarget] = useState<PublishTarget>()
  const [error, setError] = useState('')
  const [progress, setProgress] = useState('')
  const [busy, setBusy] = useState(false)
  const [preview, setPreview] = useState<PublishPreview>()
  const review = async (target: PublishTarget) => {
    setBusy(true)
    setError('')
    setProgress('')
    setTarget(target)
    setPreview(undefined)
    try {
      if (beforePublish && !(await beforePublish())) {
        setError(t("Couldn't save your changes"))
        return
      }
      setPreview(await window.yogurt.publish.preview(target))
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
      if (preview) {
        const state = await window.yogurt.publish.save(target, preview.hash)
        setProgress(state === 'saved' ? 'Saved in the vault.' : 'The vault already has this version.')
      }
    } catch (e) {
      setError(message(e))
    } finally {
      setBusy(false)
    }
  }
  return (
    <>
      <button
        className="workspace-button"
        aria-haspopup="dialog"
        data-testid="publish-obsidian"
        disabled={busy}
        onClick={() => void review(register ? { kind: 'register' } : { kind: 'meeting', id: id! })}
      >
        {register ? 'Export decision register' : 'Export to Obsidian'}
      </button>
      {target && (
        <Modal
          title="Review Obsidian export"
          busy={busy}
          onCancel={() => setTarget(undefined)}
          testId="publish-preview"
          description={
            preview?.update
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
            {!progress && preview && (
              <button className="modal-button primary" disabled={busy} onClick={() => void submit()}>
                {preview?.update ? 'Refresh section' : 'Save to vault'}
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
