import { createHash, randomUUID } from 'node:crypto'
import { join, isAbsolute, dirname, basename, parse } from 'node:path'
import { lstatSync, realpathSync, mkdirSync, readFileSync, writeFileSync, unlinkSync, renameSync, linkSync } from 'node:fs'
import { readdir, readFile } from 'node:fs/promises'
import { clean, aliases, matches, type Contact } from '../../shared/assistant'
import type { Person } from '../store'
import { yogurtIdOf } from '../../shared/frontMatter'
import type { PublishTarget } from '../../shared/publish'

export class PublishError extends Error {}
export const checksum = (data: string) => createHash('sha256').update(data).digest('hex')

/** The chosen vault is the only externally supplied path. Subfolders are fixed by the exporter. */
export function vaultRoot(root: string) {
  if (!root || !isAbsolute(root) || parse(root).root === root || !lstatSync(root).isDirectory())
    throw new PublishError('Choose an Obsidian vault first.')
  return realpathSync(root)
}
function folder(root: string, dir: string, create = false) {
  if (vaultRoot(root) !== root) throw new PublishError('Choose the vault again.')
  let path = root
  for (const part of dir.split('/')) {
    if (!part || part.startsWith('.') || /[\\:]/.test(part)) throw new PublishError('Unsafe vault folder.')
    path = join(path, part)
    if (!lstatSync(path, { throwIfNoEntry: false })) {
      if (!create) return null
      mkdirSync(path, { mode: 0o700 })
    }
    if (!lstatSync(path).isDirectory()) throw new PublishError('Cannot use a linked vault folder.')
  }
  return path
}

type Note = { file: string; text: string }
async function* notes(root: string, dir: string): AsyncGenerator<Note> {
  const base = folder(root, dir)
  if (!base) return
  for (const entry of await readdir(base, { withFileTypes: true })) {
    if (entry.name.startsWith('.')) continue
    const file = dir + '/' + entry.name
    if (entry.isDirectory()) yield* notes(root, file)
    if (!entry.name.endsWith('.md')) continue
    const path = join(root, file),
      stat = lstatSync(path)
    if (!stat.isFile() || stat.size > 16 * 1024 * 1024)
      throw new PublishError('Cannot safely check a linked or oversized vault note.')
    yield { file, text: await readFile(path, 'utf8') }
  }
}

const slug = (s: string) =>
  s
    .replace(/[<>:"/\\|?*#^\[\]\u0000-\u001f]/g, ' ')
    .replace(/\s+/g, ' ')
    .replace(/^[. ]+|[. ]+$/g, '')
export const wiki = (path: string, name: string) => (slug(name) ? '[[' + path + '/' + slug(name) + ']]' : '')
export const filename = (title: string) => Array.from(slug(title)).slice(0, 50).join('') || 'Untitled'

/** Obsidian stores aliases in a YAML block list or inline array. Ignore unfamiliar syntax. */
function personNames(note: Note) {
  const names = [basename(note.file, '.md')]
  const front = /^---\r?\n([\s\S]*?)\r?\n---/.exec(note.text)?.[1] ?? ''
  const value = /^alias(?:es)?:[ \t]*(.*)$/m.exec(front)
  if (value) {
    const inline = value[1].trim()
    const rows = inline
      ? inline.replace(/^\[|\]$/g, '').split(',')
      : (front.slice(value.index + value[0].length).match(/^(?:\r?\n[ \t]*-[ \t]+[^\n]*)+/)?.[0] ?? '').split('\n')
    names.push(
      ...rows.map((s) =>
        s
          .trim()
          .replace(/^-\s+/, '')
          .replace(/^(["'])(.*)\1$/, '$2'),
      ),
    )
  }
  return names.map(clean).filter(Boolean)
}

export async function personResolver(root: string, contacts: Contact[]) {
  const files = new Map<string, Set<string>>()
  for await (const note of notes(root, 'Wiki/People')) {
    if (/[#^|\[\]<>\r\n]/.test(note.file)) continue
    for (const name of personNames(note)) {
      if (!files.has(name)) files.set(name, new Set())
      files.get(name)!.add(note.file.slice(0, -3))
    }
  }
  return (person: Person): string => {
    const matching = contacts.filter((p) => matches(p, person))
    if (matching.length > 1) return ''
    const keys = [
      clean(person.name),
      clean(person.email ?? ''),
      ...matching.flatMap((p) => [clean(p.name), ...aliases(p.aliases)]),
    ]
    const links = new Set(keys.flatMap((k) => [...(files.get(k) ?? [])]))
    return links.size === 1 ? '[[' + [...links][0] + ']]' : ''
  }
}

const comparable = (s: string) =>
  clean(s.replace(/\[([^\]]+)\]\([^)]+\)/g, '$1'))
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
export async function findNote(root: string, dir: string, target: PublishTarget, marker: string, title: string) {
  let found: Note | undefined
  for await (const note of notes(root, dir)) {
    if (note.text.includes(marker + ' ')) {
      if (found) throw new PublishError('Multiple matching notes found. Check the vault before refreshing.')
      found = note
    } else if (target.kind === 'meeting' && yogurtIdOf(note.text) === target.id) {
      throw new PublishError('An existing meeting note is managed outside Yogurt. It was left unchanged.')
    } else if (target.kind === 'action') {
      const heading = /^# (.+)$/m.exec(note.text)?.[1]
      const next = /^## Next action\s+([^\n]+)/im.exec(note.text)?.[1]
      if (
        [heading, next, basename(note.file, '.md')].some((s) => s && comparable(s) === comparable(title)) ||
        note.text.includes('yogurt-action: ' + target.key)
      ) {
        throw new PublishError('An existing task may already cover this action. Check Work/Tasks before exporting.')
      }
    }
  }
  return found
}

/** Preserve manual edits outside the generated section. Refuse even a marked block if someone changed it. */
export function managed(existing: string | undefined, marker: string, body: string) {
  const start = marker + ' sha256=',
    end = marker + ' end -->'
  const replacement = start + checksum(body) + ' -->\n' + body + '\n' + end
  if (existing === undefined) return replacement
  const i = existing.indexOf(start),
    j = existing.indexOf(end)
  if (i < 0 || j < i || existing.split(marker).length !== 3)
    throw new PublishError('The generated section is incomplete. Your note was left unchanged.')
  const old = existing.slice(i + start.length, j).replace(/\r\n/g, '\n')
  if (old.slice(64, 69) !== ' -->\n' || checksum(old.slice(69, -1)) !== old.slice(0, 64)) {
    throw new PublishError('Move your edits outside the generated section before refreshing.')
  }
  return existing.slice(0, i) + replacement + existing.slice(j + end.length)
}

/** All asynchronous reads and privacy checks have finished. Publish atomically without overwriting an unrelated file. */
export function writeNote(root: string, file: string, old: string | undefined, next: string) {
  const path = join(root, file)
  folder(root, dirname(file).split('\\').join('/'), true)
  const tmp = join(dirname(path), '.yogurt-' + randomUUID())
  writeFileSync(tmp, next, { flag: 'wx', mode: 0o600 })
  try {
    if (old === undefined) linkSync(tmp, path)
    else {
      if (!lstatSync(path).isFile() || !readFileSync(path).equals(Buffer.from(old)))
        throw new PublishError('Your note changed. Preview it again.')
      renameSync(tmp, path)
    }
  } finally {
    if (lstatSync(tmp, { throwIfNoEntry: false })) unlinkSync(tmp)
  }
}
