import { expect, it } from 'vitest'
import { comparedLines } from '../src/renderer/src/summaryComparison'

it('highlights only lines absent from the other version, counting repeats and preserving exact text', () => {
  const original = '## Updates\n\n- Ship Tuesday\n- Review\n- Review\n'
  const replacement = '## Updates\n\n- Review\n- Ship Thursday'
  const before = comparedLines(original, replacement), after = comparedLines(replacement, original)
  expect(before.map(x => x.text).join('')).toBe(original)
  expect(after.map(x => x.text).join('')).toBe(replacement)
  expect(before.filter(x => x.changed).map(x => x.text.trim())).toEqual(['- Ship Tuesday', '- Review'])
  expect(after.filter(x => x.changed).map(x => x.text.trim())).toEqual(['- Ship Thursday'])
})
