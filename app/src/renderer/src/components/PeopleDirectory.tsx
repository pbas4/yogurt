import { useEffect, useRef, useState } from 'react'
import type { SavedPerson } from '../../../shared/types'
import { t } from '../../../shared/i18n'
import { initials } from '../../../shared/people'
import { ActionTooltip } from './ActionTooltip'
import { Pencil, Trash2 } from './Icons'
import { SettingsStatus, titleOnOverflow } from './SettingsKit'

const blank = { id: null as string | null, name: '', email: '' }
const normalize = (text: string) => text.trim().replace(/\s+/g, ' ').toLocaleLowerCase()

export function PeopleDirectory() {
  const [people, setPeople] = useState<SavedPerson[]>()
  const [draft, setDraft] = useState(blank)
  const [query, setQuery] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [removing, setRemoving] = useState<string>()
  const nameInput = useRef<HTMLInputElement>(null)
  const load = () => window.yogurt.directory.list().then(setPeople, () => setError(t("Couldn't load settings.")))
  useEffect(() => {
    void load()
    return window.yogurt.meetings.onChange(load)
  }, [])
  const reset = () => { setError(''); setRemoving(undefined); setDraft(blank) }
  const change = async (remove?: string) => {
    if (busy) return
    setBusy(true); setError('')
    try {
      if (remove) {
        if (!await window.yogurt.directory.remove(remove)) throw new Error('Missing contact')
      } else {
        const problem = await window.yogurt.directory.save(draft.id, { name: draft.name, email: draft.email || null })
        if (problem === 'duplicate') { setError(t('This person is already saved.')); return }
        if (problem === 'invalid') { setError(t('Enter a valid email address.')); return }
        if (problem) throw new Error('Missing contact')
      }
      setPeople(await window.yogurt.directory.list())
      reset()
      if (!remove) setQuery('')
    } catch { setError(t("Couldn't save your changes")) }
    finally { setBusy(false) }
  }
  if (!people) return <SettingsStatus>{error || t('Loading…')}
    {error && <button className="text-action" onClick={() => { setError(''); void load() }}>{t('Try again')}</button>}
  </SettingsStatus>
  const term = normalize(query)
  const editing = !!(draft.id || draft.name || draft.email)
  const shown = people.filter(p => normalize(p.name).includes(term) || p.email?.includes(term))
  return <>
    <p className="settings-intro mb-4">{t('New attendees are saved here automatically after each meeting.')}</p>
    <form className="settings-group settings-group-content" onSubmit={e => { e.preventDefault(); void change() }}
      onKeyDown={e => {
        if (e.key === 'Escape' && !e.nativeEvent.isComposing && editing && !busy) {
          e.preventDefault(); e.stopPropagation(); reset()
        }
      }}>
      <div className="settings-personal">
        <label className="settings-row"><span className="settings-label">{t('Name')}</span>
          <input ref={nameInput} data-testid="directory-name" className="settings-name-field" value={draft.name} required
            pattern={'.*\\S.*'} maxLength={200} disabled={busy} dir="auto" autoComplete="off"
            onChange={e => { setDraft({ ...draft, name: e.target.value }); setError(''); setRemoving(undefined) }} />
        </label>
        <label className="settings-row"><span className="settings-label">{t('Email (optional)')}</span>
          <input data-testid="directory-email" className="settings-name-field" value={draft.email} type="email"
            pattern={'.+@.+\\..+'} maxLength={200} disabled={busy} autoComplete="off" spellCheck={false}
            onChange={e => { setDraft({ ...draft, email: e.target.value }); setError(''); setRemoving(undefined) }} />
        </label>
      </div>
      {error && <SettingsStatus role="alert">{error}</SettingsStatus>}
      <div className="settings-actions justify-end">
        {editing && <button type="button" className="workspace-button" disabled={busy} onClick={reset}>{t('Cancel')}</button>}
        <button type="submit" className="workspace-button primary" disabled={busy || !draft.name.trim()}>{t('Save')}</button>
      </div>
    </form>
    {people.length > 0 && <div className="mt-5">
      <input type="search" aria-label={t('Search')} placeholder={t('Name or email')} value={query} className="settings-name-field mb-3"
        onChange={e => { setQuery(e.target.value); setRemoving(undefined) }} />
      {shown.length === 0 ? <SettingsStatus>{t('No matches')}</SettingsStatus> :
        <ul className="settings-group" data-settings-skip="" aria-label={t('People')}>
          {shown.map(p => <li key={p.id} data-testid="directory-person" className="settings-row settings-row-inline">
            <span className="person-initials" aria-hidden="true">{initials(p.name)}</span>
            <div className="settings-row-copy">
              <p className="settings-label truncate" dir="auto" onMouseEnter={titleOnOverflow}>{p.name}</p>
              {p.email && <p className="settings-description truncate" onMouseEnter={titleOnOverflow}>{p.email}</p>}
            </div>
            <div className="settings-row-actions">
              {removing === p.id ? <>
                <button className="workspace-button" disabled={busy} onClick={() => setRemoving(undefined)}>{t('Cancel')}</button>
                <button className="workspace-button danger" disabled={busy} onClick={() => void change(p.id)}>{t('Delete')}</button>
              </> : <>
                <ActionTooltip><button className="ghost-btn workspace-icon" disabled={busy || editing}
                  aria-label={t('Edit {name}', { name: p.name })} onClick={() => {
                    setRemoving(undefined); setError(''); setDraft({ ...p, email: p.email ?? '' }); nameInput.current?.focus()
                  }}><Pencil size={14} aria-hidden="true" /></button></ActionTooltip>
                <ActionTooltip><button className="ghost-btn workspace-icon" disabled={busy || editing}
                  aria-label={t('Remove {name}', { name: p.name })} onClick={() => setRemoving(p.id)}><Trash2 size={14} aria-hidden="true" /></button></ActionTooltip>
              </>}
            </div>
          </li>)}
        </ul>}
    </div>}
  </>
}
