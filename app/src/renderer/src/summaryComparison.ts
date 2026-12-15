/** Compare line counts in linear time. Reordering an unchanged item need not mark it as a new decision. */
export function comparedLines(text: string, other: string) {
  // Avoid thousands of nodes for pathological imported documents. Keep both texts selectable in full.
  if (text === other || text.length + other.length > 200_000) return [{ text, changed: false }]
  const otherLines = other.split(/\r?\n/, 3001)
  const lines = text.split(/(?<=\n)/, 3001)
  if (lines.length > 3000 || otherLines.length > 3000) return [{ text, changed: false }]
  const counts = new Map<string, number>()
  for (const line of otherLines) counts.set(line, (counts.get(line) ?? 0) + 1)
  return lines.map(text => {
    const line = text.replace(/\r?\n$/, '')
    const count = counts.get(line) ?? 0
    if (count) counts.set(line, count - 1)
    return { text, changed: !count && !!line.trim() }
  })
}
