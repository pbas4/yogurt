import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, existsSync, readFileSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { updateSource, install } from './local-mac.mjs'

test('updates fast-forward only a clean main branch on a personal fork', () => {
  const calls = []
  function run(override = {}) {
    const replies = {
      'branch --show-current': 'main', 'status --porcelain': '',
      'remote get-url origin': 'https://github.com/example/yogurt.git',
      'rev-parse HEAD': 'abc', 'merge-base HEAD origin/main': 'abc', ...override,
    }
    updateSource((...args) => { calls.push(args.join(' ')); return replies[args.join(' ')] })
  }
  for (const bad of [{ 'branch --show-current': 'feature/rework' }, { 'status --porcelain': '?? notes' },
    { 'remote get-url origin': 'git@github.com:FrigadeHQ/yogurt.git' }, { 'merge-base HEAD origin/main': 'def' }]) {
    assert.throws(() => run(bad))
  }
  assert.ok(!calls.some(c => c.startsWith('merge ')))
  run()
  assert.equal(calls.at(-1), 'merge --ff-only origin/main')
})

test('only installs verified copies, retaining the previous build', () => {
  const root = mkdtempSync(join(tmpdir(), 'yogurt-install-'))
  try {
    const app = join(root, 'Yogurt Local.app')
    const source = join(root, 'build')
    for (const path of [app, source]) mkdirSync(path)
    writeFileSync(join(app, 'version'), 'old')
    writeFileSync(join(source, 'version'), 'new')
    const version = path => readFileSync(join(path, 'version'), 'utf8')
    assert.throws(() => install(source, app, path => { if (version(path) === 'new') throw Error('bad signature') }))
    assert.equal(version(app), 'old')
    const backup = install(source, app, path => assert.ok(existsSync(join(path, 'version'))))
    assert.equal(version(app), 'new')
    assert.equal(version(backup), 'old')
  } finally { rmSync(root, { force: true, recursive: true }) }
})
