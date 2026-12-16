import { hasConditions, hasResult, previewRules, suggestRules } from '../../../shared/meetingRules'
import { useState, useEffect, useRef, useMemo } from 'react'
import {
  blankRule,
  actionSources,
  clean,
  decisions,
  digest,
  forMeeting,
  localDay,
  matches,
  monday,
  nextWeek,
  type AssistantState,
  type AssistantCommand,
  type Contact,
  type Item,
  type Rule,
  type Status,
} from '../../../shared/assistant'
import type { Filing, TaskChoice } from '../../../shared/publish'
import type { CalEvent, LibrarySource } from '../../../shared/types'
import { searchPersonKey } from '../../../shared/searchPeople'
import { ArrowDown, ArrowUp, ChevronLeft, ChevronRight, Plus, Trash2 } from '../components/Icons'
import { PublishButton, PublishSettings } from '../components/Publish'
import '../assistant.css'

type Open = (source: LibrarySource, match?: string) => void
type View = { data: AssistantState; run: (cmd: AssistantCommand) => Promise<boolean>; open: Open }
const tabs = ['My actions', 'Decisions', 'People', 'Weekly digest', 'Rules', 'Connections'] as const
const stamp = (ms: number) => Math.floor(ms / 60000) + ':' + String(Math.floor(ms / 1000) % 60).padStart(2, '0')
const when = (ms: number) =>
  new Date(ms).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })

export function Assistant({ open }: { open: Open }) {
  const [data, setData] = useState<AssistantState>()
  const [tab, setTab] = useState<(typeof tabs)[number]>('My actions')
  const [notice, setNotice] = useState('')
  const [error, setError] = useState('')
  const request = useRef(0)
  async function run(cmd: AssistantCommand) {
    const seq = ++request.current
    try {
      const result = await window.yogurt.assistant(cmd)
      if (seq === request.current) {
        setData(result)
        setError('')
        if (cmd.type !== 'load') setNotice(result.notice ?? '')
      }
      return true
    } catch {
      setError('Could not complete the change. Check the values and try again.')
      return false
    }
  }
  useEffect(() => {
    const refresh = () => {
      void run({ type: 'load' })
    }
    refresh()
    const off = window.yogurt.meetings.onChange(refresh)
    const stop = window.yogurt.onDigest(refresh)
    return () => {
      off()
      stop()
    }
  }, [])
  useEffect(() => {
    if (!data?.pending) return
    const handle = setTimeout(() => void run({ type: 'load' }), 180)
    return () => clearTimeout(handle)
  }, [data])
  const view = data && { data, open, run }
  return (
    <main className="ya-scroll">
      <div className="ya">
        <h1>{tab}</h1>
        <nav>
          {tabs.map((name) => (
            <button
              key={name}
              aria-current={tab === name ? 'page' : undefined}
              onClick={() => {
                setTab(name)
                setError('')
                setNotice('')
                if (name === 'Weekly digest') void run({ type: 'readDigest' })
              }}
            >
              {name}
              {name === 'Weekly digest' && data?.unread && ' •'}
            </button>
          ))}
        </nav>
        {error && <p role="alert">{error}</p>}
        {notice && (
          <p role="status" className="ya-notice">
            {notice}
          </p>
        )}
        {!data && !error && <p>Loading meetings…</p>}
        {data?.pending && <p>Reviewing older meetings…</p>}
        {view &&
          (tab === 'My actions' || tab === 'Decisions' ? (
            <Register key={tab} {...view} actions={tab === 'My actions'} />
          ) : tab === 'People' ? (
            <People {...view} />
          ) : tab === 'Rules' ? (
            <Rules {...view} />
          ) : tab === 'Weekly digest' ? (
            <Weekly {...view} />
          ) : (
            <>
              <PublishSettings />
              <section className="ya-box">
                <h2>Configuration backup</h2>
                <p>
                  Save templates, people, private profile notes and automation rules as a local JSON file. Keep this
                  unencrypted file somewhere safe. No meeting content or audio is included.
                </p>
                <div className="ya-line">
                  <button className="workspace-button" onClick={() => void run({ type: 'backup' })}>
                    Save configuration
                  </button>
                  <button className="workspace-button" onClick={() => void run({ type: 'restore' })}>
                    Restore configuration…
                  </button>
                </div>
              </section>
              <button
                className="workspace-button"
                onClick={() => window.yogurt.nav.go('/settings/connections/ai-apps')}
              >
                AI app permissions
              </button>
            </>
          ))}
      </div>
    </main>
  )
}

function Register({ data, run, open, actions }: View & { actions: boolean }) {
  const [filter, setFilter] = useState('Active')
  const [q, setQ] = useState('')
  const all = data.items.filter((i) => i.kind === (actions ? 'action' : 'decision'))
  const active = (i: Item) => !['Dismissed', 'Superseded'].includes(i.status)
  const [busy, setBusy] = useState('')
  const [feedback, setFeedback] = useState('')
  const [failure, setFailure] = useState('')
  const [review, setReview] = useState<Extract<Filing, { hash: string }> & { key: string }>()
  async function resolve(key: string, action: 'accept' | 'dismiss', choice?: TaskChoice) {
    if (busy) return
    setBusy(key)
    setFeedback('')
    setFailure('')
    setReview(undefined)
    try {
      if (action === 'dismiss') {
        await run({ type: 'item', key, status: 'Dismissed' })
      } else {
        const result = await window.yogurt.publish.accept(key, choice)
        if ('matches' in result) setReview({ ...result, key })
        else {
          setFeedback(result.notice)
          await run({ type: 'load' })
        }
      }
    } catch (e) {
      setFailure(e instanceof Error ? e.message.replace(/^.*?Error: /, '') : 'Could not check Obsidian. Try again.')
    } finally {
      setBusy('')
    }
  }
  const items = all.filter(
    (i) =>
      (filter === 'Active' ? active(i) : filter === 'All' || i.status === filter) &&
      clean(i.text + ' ' + i.sources.map((s) => s.title).join(' ')).includes(clean(q)),
  )
  return (
    <>
      <p>
        {actions
          ? 'Check the quote or open the source. Accept checks Obsidian for duplicates and queues your approval for Codex. Dismiss clears the suggestion here only.'
          : 'Collected from decision sections in your summaries. Review the evidence and link changes to earlier decisions.'}
      </p>
      <div className="ya-line ya-controls">
        <input
          type="search"
          aria-label="Filter by text or meeting"
          placeholder="Filter by text or meeting"
          value={q}
          onChange={(e) => setQ(e.target.value)}
        />
        {!actions && (
          <select aria-label="Show status" value={filter} onChange={(e) => setFilter(e.target.value)}>
            {['Active', ...decisions, 'All'].map((o) => (
              <option key={o}>{o}</option>
            ))}
          </select>
        )}
        {!actions && <PublishButton register />}
      </div>
      {feedback && (
        <p role="status" className="ya-notice">
          {feedback}
        </p>
      )}
      {failure && <p role="alert">{failure}</p>}
      {!items.length && (
        <div className="ya-blank">
          {all.length ? 'No matches in this view.' : actions ? 'No suggestions to review.' : 'No decisions found yet.'}
        </div>
      )}
      {items.map((i) => {
        const change = (status: Status, replaces?: string) => void run({ type: 'item', key: i.key, status, replaces })
        const prior = all.find((p) => p.key === i.replaces)
        return (
          <article className="ya-row" key={i.key}>
            <div className="ya-line">
              <h3>{i.text}</h3>
              {actions ? (
                <>
                  <button
                    className="workspace-button primary"
                    disabled={!!busy || data.pending || review?.key === i.key}
                    onClick={() => void resolve(i.key, 'accept')}
                  >
                    {busy === i.key ? 'Working…' : 'Accept'}
                  </button>
                  <button className="workspace-button" disabled={!!busy} onClick={() => void resolve(i.key, 'dismiss')}>
                    Dismiss
                  </button>
                </>
              ) : (
                <select
                  data-testid="decision-status"
                  aria-label="Status"
                  value={i.status}
                  onChange={(e) => change(e.target.value as Status)}
                >
                  {decisions.map((o) => (
                    <option key={o}>{o}</option>
                  ))}
                </select>
              )}
            </div>
            {review?.key === i.key && (
              <section className="ya-box" aria-label="Possible duplicates">
                <strong>Possible matches in Obsidian</strong>
                <p>Nothing has been written. Is this action already covered?</p>
                {review.matches.map((m) => (
                  <p key={m.file}>
                    <strong>{m.file}</strong>
                    <br />
                    {m.action}
                  </p>
                ))}
                <div className="ya-line">
                  <button
                    className="workspace-button primary"
                    onClick={() => void resolve(i.key, 'accept', { hash: review.hash, use: 'existing' })}
                  >
                    Already covered
                  </button>
                  <button
                    className="workspace-button"
                    onClick={() => void resolve(i.key, 'accept', { hash: review.hash, use: 'separate' })}
                  >
                    Approve separate task
                  </button>
                  <button className="workspace-button" onClick={() => setReview(undefined)}>
                    Cancel
                  </button>
                </div>
              </section>
            )}
            {prior && <p>Replaces “{prior.text}”</p>}
            {i.status === 'Recorded' && !prior && all.some((p) => p !== i && p.status === 'Recorded') && (
              <select aria-label="Earlier decision" value="" onChange={(e) => change('Recorded', e.target.value)}>
                <option value="" disabled>
                  Mark an earlier decision as superseded…
                </option>
                {all
                  .filter((p) => p !== i && p.status === 'Recorded' && p.sources[0].startedAt <= i.sources[0].startedAt)
                  .map((p) => (
                    <option key={p.key} value={p.key}>
                      {p.text}
                    </option>
                  ))}
              </select>
            )}
            {i.sources.map((s) => (
              <div key={s.id}>
                <button
                  className="ya-link"
                  onClick={() =>
                    open({ n: 1, meetingId: s.id, title: s.title, startedAt: s.startedAt, atMs: s.at }, s.quote)
                  }
                >
                  {s.title} · {when(s.startedAt)} · {s.origin}
                  {s.at !== null ? ' ' + stamp(s.at) : ''}
                </button>
                {s.reason && <strong>{s.reason}</strong>}
                <blockquote>{s.quote}</blockquote>
              </div>
            ))}
          </article>
        )
      })}
    </>
  )
}

function People(view: View) {
  const [id, setId] = useState('')
  const [query, setQuery] = useState('')
  const [upcoming, setUpcoming] = useState<CalEvent[]>([])
  useEffect(() => {
    void window.yogurt.calendar
      .comingUp()
      .then((r) => setUpcoming(r.events))
      .catch(() => {})
  }, [])
  const filtered = view.data.contacts.filter((p) =>
    clean([p.name, p.email, p.aliases, p.role, p.team].join(' ')).includes(clean(query)),
  )
  const selected = filtered.find((p) => p.id === id) ?? filtered[0]
  return (
    <>
      <div className="ya-line ya-controls">
        <input
          type="search"
          placeholder="Search people and teams"
          aria-label="Search people and teams"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
        <select aria-label="Profile" value={selected?.id || ''} onChange={(e) => setId(e.target.value)}>
          {filtered.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
              {p.email ? ' · ' + p.email : ''}
            </option>
          ))}
        </select>
        <button className="workspace-button" onClick={() => window.yogurt.nav.go('/settings/people')}>
          Edit directory
        </button>
      </div>
      {selected ? (
        <PersonPage key={selected.id} {...view} person={selected} upcoming={upcoming} />
      ) : (
        <p>No saved people match.</p>
      )}
    </>
  )
}
function PersonPage({ person, upcoming, data, run, open }: View & { person: Contact; upcoming: CalEvent[] }) {
  const [value, setValue] = useState(person)
  useEffect(() => {
    setValue(person)
  }, [person.aliases, person.role, person.team, person.notes])
  const [other, setOther] = useState('')
  const history = data.meetings.filter((m) => m.attendees.some((a) => matches(person, a)))
  const upcomingWith = upcoming.filter((e) => e.attendees.some((a) => matches(person, a)))
  const related = data.items.filter((i) => history.some((m) => i.sources.some((s) => s.id === m.id)))
  const topics = [...new Set(history.flatMap((m) => (m.topics.length ? m.topics : [m.title])))].slice(0, 6)
  return (
    <>
      <h2>{person.name}</h2>
      <p>
        {[
          person.team,
          person.role,
          history.length + ' meetings listed',
          history[0] && 'Last listed ' + when(history[0].startedAt),
        ]
          .filter(Boolean)
          .join(' · ')}
      </p>
      <details className="ya-box">
        <summary>Profile and private notes</summary>
        <div className="ya-grid">
          {(['team', 'role', 'aliases', 'notes'] as const).map((k) => (
            <label key={k}>
              {k === 'aliases'
                ? 'Aliases and nicknames, comma-separated'
                : k === 'notes'
                  ? 'Private notes'
                  : k === 'team'
                    ? 'Team'
                    : 'Role'}
              <textarea
                rows={k === 'notes' ? 3 : 1}
                value={value[k]}
                onChange={(e) => setValue({ ...value, [k]: e.target.value })}
              />
            </label>
          ))}
        </div>
        <button
          className="workspace-button primary"
          onClick={() => void run({ type: 'profile', id: person.id, value })}
        >
          Save profile
        </button>
        <details>
          <summary>Merge a duplicate</summary>
          <p>
            Keeps this profile, combines notes and aliases, and removes the other contact. Saved attendee lists stay
            unchanged.
          </p>
          <select aria-label="Duplicate profile" value={other} onChange={(e) => setOther(e.target.value)}>
            <option value="">Select duplicate</option>
            {data.contacts
              .filter((p) => p !== person)
              .map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name} {p.email}
                </option>
              ))}
          </select>
          <button
            disabled={!other}
            className="workspace-button"
            onClick={async () => {
              if (await run({ type: 'merge', id: person.id, other })) setOther('')
            }}
          >
            Merge into {person.name}
          </button>
        </details>
      </details>
      {person.notes && <blockquote>{person.notes}</blockquote>}
      {topics.length > 0 && (
        <>
          <h3>Recent topics</h3>
          <p>{topics.join(' · ')}</p>
        </>
      )}
      {upcomingWith.length > 0 && (
        <>
          <h3>Today and tomorrow</h3>
          {upcomingWith.map((e) => (
            <p key={e.id}>
              {new Date(e.start).toLocaleString()} · {e.title}
            </p>
          ))}
        </>
      )}
      <h3>Meeting history</h3>
      <p>Names can come from invitations. Check attendance only when you know they joined.</p>
      {history.map((m) => {
        const attendee = m.attendees.find((a) => matches(person, a))!
        return (
          <article className="ya-row" key={m.id}>
            <div className="ya-line">
              <button
                className="ya-link"
                onClick={() => open({ n: 1, meetingId: m.id, startedAt: m.startedAt, title: m.title, atMs: null })}
              >
                {m.title} · {when(m.startedAt)}
              </button>
              <label>
                <input
                  data-testid="attendance"
                  type="checkbox"
                  checked={m.confirmed.includes(searchPersonKey(attendee))}
                  onChange={(e) =>
                    void run({ type: 'attendance', id: m.id, person: attendee, present: e.target.checked })
                  }
                />
                Confirmed present
              </label>
            </div>
            {forMeeting(related, m.id)
              .filter((i) => i.status === 'Recorded')
              .map((i) => (
                <p key={i.key}>Decision · {i.text}</p>
              ))}
            {m.tickets.length > 0 && <p>{m.tickets.join(' · ')}</p>}
            <PublishButton id={m.id} />
          </article>
        )
      })}
    </>
  )
}

function Weekly({ data, open }: View) {
  const [week, setWeek] = useState(monday(Date.now()))
  const [copied, setCopied] = useState(false)
  const report = digest(data.meetings, data.items, week)
  const move = (n: number) => {
    setWeek(nextWeek(week, n))
    setCopied(false)
  }
  return (
    <>
      <div className="ya-line ya-controls">
        <button className="workspace-button" aria-label="Previous week" onClick={() => move(-1)}>
          <ChevronLeft size={16} />
        </button>
        <strong>
          {when(week)} – {when(nextWeek(week) - 1)}
        </strong>
        <button
          className="workspace-button"
          aria-label="Next week"
          disabled={week >= monday(Date.now())}
          onClick={() => move(1)}
        >
          <ChevronRight size={16} />
        </button>
        <button
          className="workspace-button"
          onClick={() => void navigator.clipboard.writeText(report).then(() => setCopied(true))}
        >
          {copied ? 'Copied' : 'Copy Markdown'}
        </button>
      </div>
      <p>
        Generated locally on Fridays from 16:00. This view includes unreviewed suggestions. Manage accepted tasks in
        Obsidian.
      </p>
      {report
        .split('\n')
        .slice(1)
        .map((line, i) => {
          if (!line) return null
          if (line.startsWith('## ')) return <h2 key={i}>{line.slice(3)}</h2>
          const hit = line.match(/^\- \[.*\]\(yogurt:\/\/meeting\/([\w-]+)\)/)
          const m = hit && data.meetings.find((m) => m.id === hit[1])
          return m ? (
            <div key={i} className="ya-line">
              <button
                className="ya-link"
                onClick={() => open({ n: 1, meetingId: m.id, title: m.title, startedAt: m.startedAt, atMs: null })}
              >
                {m.title} · {m.minutes} min
              </button>
              <PublishButton id={m.id} />
            </div>
          ) : (
            <p key={i}>{line.replace(/^- /, '• ')}</p>
          )
        })}
    </>
  )
}

function Rules({ data, run }: View) {
  const [list, setList] = useState(data.rules)
  const [editing, edit] = useState(-1)
  const [saving, setSaving] = useState(false)
  const previews = useMemo(() => previewRules(data.meetings, list), [data.meetings, list])
  const suggestions = useMemo(() => suggestRules(data.meetings, list), [data.meetings, list])
  const incomplete = list.findIndex(
    (r) =>
      !hasConditions(r) || !hasResult(r) || !Number.isInteger(r.minMinutes) || r.minMinutes < 0 || r.minMinutes > 1440,
  )
  const add = (r: Rule) => {
    update([...list, r])
    edit(list.length)
    requestAnimationFrame(() => document.getElementById('rule-' + list.length)?.scrollIntoView({ block: 'start' }))
  }
  const [dirty, setDirty] = useState(false)
  const update = (rows: Rule[]) => {
    setList(rows)
    setDirty(true)
  }
  const move = (i: number, n: number) => {
    const rows = [...list]
    rows.splice(i + n, 0, ...rows.splice(i, 1))
    update(rows)
    edit(rows.indexOf(list[editing]))
  }
  const series = new Map(data.meetings.filter((m) => m.series).map((m) => [m.series, m.title]))
  return (
    <>
      <p>
        The first rule that meets every condition wins. Manual choices take priority. Preview matches against finished
        meetings before saving. Existing notes and folders stay in place.
      </p>
      <details className="ya-box ya-suggestions">
        <summary>Suggested rules · {suggestions.length}</summary>
        <p>
          Based on recurring series or the same title and calendar on different days. Review a draft and save to enable
          it.
        </p>
        {!suggestions.length && <p>No uncovered patterns found yet.</p>}
        {suggestions.map(({ rule, title, count, days, existingFolder }, i) => (
          <div className="ya-row" key={i}>
            <div className="ya-line">
              <h3>{title}</h3>
              <button className="workspace-button" disabled={saving || list.length >= 200} onClick={() => add(rule)}>
                Review draft
              </button>
            </div>
            <p>
              {rule.series ? 'Recurring series' : 'Repeated title'} · {count} meetings on {days} days
            </p>
            <p>
              {rule.template || 'Automatic by title'} · {existingFolder ? 'Shared folder' : 'Suggested folder'} “
              {rule.folder}”
            </p>
          </div>
        ))}
      </details>
      <div className="ya-line ya-controls ya-rule-tools">
        <button
          className="workspace-button"
          disabled={saving || list.length >= 200}
          onClick={() => add({ ...blankRule, multiple: true })}
        >
          <Plus size={14} />
          Add rule
        </button>
        <button
          className="workspace-button primary"
          disabled={!dirty || saving || incomplete !== -1}
          onClick={async () => {
            setSaving(true)
            if (await run({ type: 'rules', list })) setDirty(false)
            setSaving(false)
          }}
        >
          Save rules
        </button>
        {dirty && (
          <button
            className="workspace-button"
            disabled={saving}
            onClick={() => {
              edit(-1)
              setList(data.rules)
              setDirty(false)
            }}
          >
            Discard
          </button>
        )}
        {dirty && (
          <span role="status">
            {incomplete === -1
              ? 'Unsaved changes'
              : 'Check rule ' + (incomplete + 1) + ' · set a condition and result with a valid duration.'}
          </span>
        )}
      </div>
      <datalist id="ya-folders">
        {data.folders.map((f) => (
          <option key={f.id}>{f.name}</option>
        ))}
      </datalist>
      {list.map((r, i) => {
        const preview = previews[i]
        const wins = preview.filter((hit) => hit.winner === i).length
        const title =
          r.title || series.get(r.series) || r.person || r.calendar || (r.minMinutes ? r.minMinutes + '+ min' : '')
        const ignored = r.ignore ?? []
        const set = (p: Partial<Rule>) => update(list.map((v, n) => (i === n ? { ...v, ...p } : v)))
        return (
          <fieldset id={'rule-' + i} className="ya-box ya-rule" key={i} disabled={saving}>
            <div className="ya-line">
              <button
                className="ya-rule-name"
                aria-expanded={editing === i}
                onClick={() => edit(editing === i ? -1 : i)}
              >
                <span>
                  Rule {i + 1} · {title || (r.exclude ? 'Except ' + r.exclude : 'New rule')}
                </span>
                <small>{[r.template || 'Automatic by title', r.folder, r.role].filter(Boolean).join(' · ')}</small>
              </button>
              <button
                className="workspace-button"
                aria-expanded={editing === i}
                onClick={() => edit(editing === i ? -1 : i)}
              >
                {editing === i ? 'Close' : 'Edit'} · {wins} {wins === 1 ? 'match' : 'matches'}
              </button>
              <button aria-label="Move up" className="workspace-button" disabled={!i} onClick={() => move(i, -1)}>
                <ArrowUp size={14} />
              </button>
              <button
                aria-label="Move down"
                className="workspace-button"
                disabled={i === list.length - 1}
                onClick={() => move(i, 1)}
              >
                <ArrowDown size={14} />
              </button>
              <button
                aria-label="Remove rule"
                className="workspace-button"
                onClick={() => {
                  const rows = list.filter((_, index) => index !== i)
                  update(rows)
                  edit(rows.indexOf(list[editing]))
                }}
              >
                <Trash2 size={14} />
              </button>
            </div>
            {editing === i && (
              <>
                <details className="ya-preview" open>
                  <summary>
                    Preview · {wins} would use this rule
                    {preview.length > wins && ' · ' + (preview.length - wins) + ' other matches'}
                  </summary>
                  <div>
                    {!preview.length && (
                      <p>{hasConditions(r) ? 'No matching meetings yet.' : 'Enter a condition to preview matches.'}</p>
                    )}
                    {preview.map(({ meeting, winner, reasons }) => (
                      <div className="ya-preview-row" key={meeting.id}>
                        <strong>{meeting.title || 'Untitled meeting'}</strong> · {when(meeting.startedAt)}
                        <p>
                          {winner === i
                            ? reasons.join(', ')
                            : winner < 0
                              ? 'Choose a result'
                              : 'Rule ' + (winner + 1) + ' takes priority'}
                          {winner === i && r.folder.trim() && !!meeting.projects.length && ' · Existing folder kept'}
                        </p>
                      </div>
                    ))}
                  </div>
                </details>
                <h3>Conditions</h3>
                <p>
                  Separate alternatives with commas. Leave fields blank to match anything. Duration uses the calendar
                  estimate until recording ends.
                </p>
                <div className="ya-grid">
                  <label>
                    Title contains any of
                    <input
                      value={r.title}
                      maxLength={200}
                      placeholder="Daily, Standup, Daily Scrum"
                      onChange={(e) => set({ title: e.target.value, multiple: true })}
                    />
                    {!r.multiple && r.title.includes(',') && <small>Saved as a single phrase until edited.</small>}
                  </label>
                  <label>
                    Exclude titles containing
                    <input
                      value={r.exclude || ''}
                      maxLength={200}
                      placeholder="Retro, Cancelled"
                      onChange={(e) => set({ exclude: e.target.value })}
                    />
                  </label>
                  <label>
                    Attendee name or email
                    <input maxLength={200} value={r.person} onChange={(e) => set({ person: e.target.value })} />
                  </label>
                  <label>
                    Calendar name
                    <input maxLength={200} value={r.calendar} onChange={(e) => set({ calendar: e.target.value })} />
                  </label>
                  <label>
                    Minimum minutes
                    <input
                      type="number"
                      min={0}
                      max={1440}
                      value={r.minMinutes || ''}
                      onChange={(e) => set({ minMinutes: Number(e.target.value) })}
                    />
                  </label>
                  <label>
                    Recurring series
                    <select value={r.series} onChange={(e) => set({ series: e.target.value })}>
                      <option value="">Any series</option>
                      {r.series && !series.has(r.series) && <option value={r.series}>Saved series</option>}
                      {[...series].map(([key, title]) => (
                        <option key={key} value={key}>
                          {title} · {key.slice(-6)}
                        </option>
                      ))}
                    </select>
                  </label>
                </div>
                <h3>Apply</h3>
                <div className="ya-grid">
                  <label>
                    Summary template
                    <select value={r.template} onChange={(e) => set({ template: e.target.value })}>
                      <option value="">Automatic by title</option>
                      {['Yogurt', ...data.templates].map((name) => (
                        <option key={name}>{name}</option>
                      ))}
                    </select>
                  </label>
                  <label>
                    File in folder
                    <input
                      maxLength={200}
                      list="ya-folders"
                      value={r.folder}
                      onChange={(e) => set({ folder: e.target.value })}
                    />
                  </label>
                  <label>
                    Role or responsibility
                    <input
                      maxLength={200}
                      value={r.role}
                      placeholder="FE Lead"
                      onChange={(e) => set({ role: e.target.value })}
                    />
                  </label>
                  <label>
                    Highlight in summary
                    <input
                      value={r.focus}
                      placeholder="Blockers or Jira references"
                      maxLength={200}
                      onChange={(e) => set({ focus: e.target.value })}
                    />
                  </label>
                </div>
                <label>
                  Project vocabulary, comma-separated
                  <textarea
                    rows={2}
                    placeholder="Product names, teams, technical terms"
                    maxLength={4000}
                    value={r.words}
                    onChange={(e) => set({ words: e.target.value })}
                  />
                </label>
                <p>Vocabulary also applies to this folder. Yogurt files unfiled meetings when recording stops.</p>
                <h3>Suggest actions from</h3>
                <div className="ya-line ya-sources">
                  {actionSources.map((source, n) => (
                    <label key={source}>
                      <input
                        type="checkbox"
                        checked={!ignored.includes(source)}
                        onChange={(e) =>
                          set({ ignore: e.target.checked ? ignored.filter((v) => v !== source) : [...ignored, source] })
                        }
                      />
                      {['Spoken commitments', 'Summary actions', 'My notes'][n]}
                    </label>
                  ))}
                </div>
                <p>
                  {ignored.length === actionSources.length
                    ? 'Action suggestions are off for this rule.'
                    : 'Applies to new and existing suggestions.'}{' '}
                  Nothing is sent to Obsidian without your approval.
                </p>
              </>
            )}
          </fieldset>
        )
      })}
      {!list.length && <div className="ya-blank">Automatic title matching is active. Add a rule to customize it.</div>}
    </>
  )
}
