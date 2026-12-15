import { useEffect, useState } from 'react'
import type { AssistantState } from '../../../shared/assistant'
import type { Access } from '../../../shared/access'
import '../assistant.css'

const fields = {
  titles: 'Meeting titles',
  summaries: 'Summaries',
  notes: 'Personal notes',
  transcripts: 'Transcripts',
  people: 'Participant names',
  emails: 'Participant emails',
  live: 'Live meetings',
  audio: 'Saved audio paths',
  trash: 'Move to Trash and restore',
} as const

export function AccessSettings() {
  const [data, setData] = useState<AssistantState>()
  const [draft, setDraft] = useState<Access>()
  const [message, setMessage] = useState('')
  const [busy, setBusy] = useState(false)
  const refresh = (clear = false) =>
    window.yogurt
      .assistant({ type: clear ? 'clearAudit' : 'access' })
      .then((next) => {
        setData(next)
        setDraft((old) => old ?? next.access)
      })
      .catch(() => setMessage('Could not read permissions.'))
  useEffect(() => {
    void refresh()
  }, [])
  if (!data || !draft) return <p role="status">{message}</p>
  const patch = (changes: Partial<Access>) => {
    setDraft({ ...draft, ...changes })
    setMessage('Unsaved changes')
  }
  const save = async () => {
    setBusy(true)
    try {
      const next = await window.yogurt.assistant({ type: 'permissions', value: draft })
      setData(next)
      setMessage('Permissions saved')
    } catch {
      setMessage('Unable to save. Check the date range.')
    } finally {
      setBusy(false)
    }
  }
  return (
    <section className="ya-access">
      <h3>Access for all MCP clients</h3>
      <p>
        These controls apply to every connected app. Private meetings are always excluded. Apps with their own file access
        can still read local files.
      </p>
      <fieldset disabled={busy}>
        <div className="ya-grid">
          {(Object.keys(fields) as (keyof typeof fields)[]).map((k) => (
            <label key={k}>
              <input
                type="checkbox"
                checked={draft[k]}
                disabled={k === 'emails' && !draft.people}
                onChange={(e) =>
                  patch({ [k]: e.target.checked, ...(k === 'people' && !e.target.checked ? { emails: false } : {}) })
                }
              />
              {fields[k]}
            </label>
          ))}
        </div>
        <p>
          Names and emails can still appear in the text you share. Live transcripts require transcripts, titles and
          participant names. Ask requires all text and live access with no date or folder limits. Trash also requires changes
          to be enabled.
        </p>
        <div className="ya-grid">
          <label>
            From
            <input type="date" value={draft.from} onChange={(e) => patch({ from: e.target.value })} />
          </label>
          <label>
            Through
            <input type="date" value={draft.until} onChange={(e) => patch({ until: e.target.value })} />
          </label>
        </div>
        {!!data.folders.length && (
          <details>
            <summary>Exclude folders · {draft.excluded.length}</summary>
            {data.folders.map((f) => (
              <label key={f.id}>
                <input
                  type="checkbox"
                  checked={draft.excluded.includes(f.id)}
                  onChange={(e) =>
                    patch({
                      excluded: e.target.checked ? [...draft.excluded, f.id] : draft.excluded.filter((x) => x !== f.id),
                    })
                  }
                />
                {f.name}
              </label>
            ))}
          </details>
        )}
        <div className="ya-line">
          <button className="workspace-button primary" onClick={() => void save()}>
            Save permissions
          </button>
          <span role="status">{message}</span>
        </div>
      </fieldset>
      <details
        onToggle={(e) => {
          if (e.currentTarget.open) void refresh()
        }}
      >
        <summary>Recent access · {data.audit.length}</summary>
        <p>Last 200 calls. Clients report their own names. Arguments and meeting text are omitted.</p>
        <button className="workspace-button" onClick={() => void refresh()}>
          Refresh
        </button>{' '}
        <button className="workspace-button" onClick={() => void refresh(true)}>
          Clear history
        </button>
        {data.audit.map((a, i) => (
          <p key={i}>
            {new Date(a.at).toLocaleString()} · {a.client} · {a.tool} · {a.allowed ? 'Allowed' : 'Denied'} {a.meeting}
          </p>
        ))}
      </details>
    </section>
  )
}
