import test from 'node:test'
import assert from 'node:assert/strict'
import { checkRelease, forkName, watchProposals } from './check-upstream.mjs'

const repo = 'example/yogurt'
const revision = 'ab'.repeat(20)
const tag = 'v0.3.121'
const head = 'feature/upstream-' + tag
function fixture(overrides = {}) {
  const calls = []
  const run = (options = {}) => checkRelease({
    repo, base: 'main', tag, revision, included: false,
    remoteHead: () => '', push: () => calls.push('push'),
    pulls: async () => [], open: async () => { calls.push('open'); return 'new PR' },
    ...overrides, ...options,
  })
  return { calls, run }
}

test('only accepts a personal fork and stable tags', async () => {
  assert.equal(forkName('git@github.com:example/yogurt.git'), repo)
  assert.equal(forkName('https://github.com/example/yogurt.git'), repo)
  for (const url of ['https://github.com/FrigadeHQ/yogurt.git', 'https://other.invalid/example/yogurt']) {
    assert.throws(() => forkName(url))
  }
  const { calls, run } = fixture()
  for (const bad of ['v0.3.121-preview', 'v1/foo', 'v1.0.0\n', 'main']) await assert.rejects(run({ tag: bad }))
  await assert.rejects(run({ repo: 'frigadehq/yogurt' }))
  assert.deepEqual(calls, [])
})
test('already merged and dry runs do not write to GitHub', async () => {
  const { calls, run } = fixture()
  assert.match(await run({ included: true }), /already/)
  assert.match(await run({ dryRun: true }), /v0.3.121/)
  assert.deepEqual(calls, [])
})
test('refs point to upstream commits and PRs target the fork', async () => {
  const { calls, run } = fixture()
  const result = await run({
    push: (branch, sha) => { assert.equal(branch, head); assert.equal(sha, revision); calls.push('ref') },
    open: async (pr) => { assert.equal(pr.base, 'main'); assert.equal(pr.head, head); calls.push('pr'); return 'draft' },
  })
  assert.deepEqual(calls, ['ref', 'pr'])
  assert.match(result, /draft/)
})
test('never overwrites conflict resolution or duplicates a PR, even if closed', async () => {
  for (const state of ['open', 'closed']) {
    const { calls, run } = fixture({ remoteHead: () => 'cd'.repeat(20), pulls: async () => [{ state, html_url: 'existing' }] })
    assert.match(await run(), /existing/)
    assert.deepEqual(calls, [])
  }
})
test('never opens a PR for an unrelated branch using the release name', async () => {
  const { calls, run } = fixture({ remoteHead: () => 'cd'.repeat(20) })
  assert.match(await run(), /different commit/)
  assert.deepEqual(calls, [])
})
test('offers manual recovery when Actions cannot publish the update ref', async () => {
  const { calls, run } = fixture({ push: () => { throw Error('ref rejected') } })
  assert.match(await run(), /git fetch upstream/)
  assert.deepEqual(calls, [])
})
test('provides a manual comparison when Actions may not create PRs', async () => {
  const { calls, run } = fixture({ remoteHead: () => revision, open: async () => { throw Object.assign(new Error('disabled'), { status: 403 }) } })
  assert.match(await run(), /example\/yogurt\/compare\/main\.\.\.feature\/upstream-v0\.3\.121/)
  assert.deepEqual(calls, [])
  await assert.rejects(run({ open: async () => { throw Error('offline') } }), /offline/)
})

test('reports selected upstream proposals independently of one unavailable proposal', async () => {
  const ids = []
  const result = await watchProposals(async path => {
    const id = Number(path.split('/').pop())
    ids.push(id)
    if (id === 311) throw Error('unavailable')
    return { merged_at: id === 94 ? '2026-03-01' : null, state: id === 95 ? 'closed' : 'open' }
  })
  assert.deepEqual(ids, [94, 95, 281, 311, 133, 326])
  assert.match(result, /94.*merged/i)
  assert.match(result, /95.*closed/i)
  assert.match(result, /311.*unavailable/i)
  assert.match(result, /326.*open/i)
})
