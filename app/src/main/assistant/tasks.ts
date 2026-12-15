import { basename } from 'node:path'
import { clean, type Item } from '../../shared/assistant'
import { checksum, notes } from './vault'

function comparable(text: string) {
  return clean(
    text
      .replace(/\[\[([^\]]+)\]\]/g, (_, link: string) => link.split(/[|/]/).pop() || '')
      .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
      .replace(/^\s*[-*+]\s+\[[ xX]\]\s*/, ''),
  )
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
}

function similar(a: string, b: string) {
  const tokens = (s: string) =>
    new Set(s.split(' ').filter((t) => t && !/^(a|an|the|to|on|by|for|and|with|of)$/.test(t)))
  const x = tokens(a),
    y = tokens(b)
  const shared = [...x].filter((t) => y.has(t)).length
  return shared >= 2 && shared >= Math.min(x.size, y.size) * 0.65
}

// Read the entire task tree on each attempt, including completed tasks and moved notes.
// A ticket alone is evidence for review, never proof that two follow-ups are the same.
export async function checkTasks(root: string, item: Item) {
  const wanted = comparable(item.text)
  const tickets = new Set(item.text.toUpperCase().match(/\b[A-Z][A-Z0-9_]+-\d+\b/g))
  const matches: { file: string; action: string; version: string }[] = []
  let exact = ''
  for await (const { file, text } of notes(root, 'Work/Tasks')) {
    const heading = /^#\s+(.+)$/m.exec(text)?.[1] || ''
    const action =
      text
        .split(/^## Next action[ \t]*\r?$/im)[1]
        ?.split(/^#{1,2} /m)[0]
        .trim() || ''
    const fields = [action, heading, basename(file, '.md'), /^title:\s*(.+)$/im.exec(text)?.[1] || ''].map(comparable)
    if (
      text.includes('yogurt:action:' + item.key + ' ') ||
      text.includes('yogurt-action: ' + item.key) ||
      (wanted && (action ? fields[0] === wanted : fields.includes(wanted)))
    ) {
      exact = file
    } else if (
      fields.some((t) => t === wanted || similar(t, wanted)) ||
      (text + ' ' + file)
        .toUpperCase()
        .match(/\b[A-Z][A-Z0-9_]+-\d+\b/g)
        ?.some((t) => tickets.has(t))
    ) {
      matches.push({ file, action: (action || heading).slice(0, 400), version: checksum(text) })
    }
  }
  return { exact, matches: matches.sort((a, b) => a.file.localeCompare(b.file)) }
}
