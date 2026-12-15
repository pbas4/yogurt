// Start the signed executable without opening the real profile, calendar or audio devices.
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { setTimeout as wait } from 'node:timers/promises'
import assert from 'node:assert/strict'

const profile = mkdtempSync(join(tmpdir(), 'yogurt-local-smoke-'))
const exe = join(process.argv[2], 'Contents/MacOS/Yogurt Local')
const child = spawn(exe, [], {
  env: { ...process.env, YOGURT_FAKE: '1', YOGURT_BACKGROUND: '1', YOGURT_USER_DATA: profile, ELECTRON_RENDERER_URL: '' },
  stdio: 'inherit',
})
const exited = once(child, 'close')
const dbFile = join(profile, 'yogurt.db')
const alive = () => child.exitCode === null && child.signalCode === null
try {
  for (let i = 0; i < 100 && alive() && !existsSync(dbFile); i++) await wait(150)
  assert.ok(existsSync(dbFile), 'Packaged app did not create its database')
  await wait(2500)
  assert.ok(alive(), 'Packaged app exited during startup')
  const db = new DatabaseSync(dbFile, { readOnly: true })
  try {
    for (const table of ['saved_people', 'summary_templates', 'meeting_templates', 'automatic_templates',
      'private_meetings', 'summary_versions', 'meeting_bookmarks', 'assistant_config', 'assistant_profiles', 'assistant_cache', 'assistant_tracked']) {
      assert.ok(db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name=?").get(table), table)
    }
  } finally { db.close() }
  const log = readFileSync(join(profile, 'logs/main.log'), 'utf8')
  assert.doesNotMatch(log, /uncaught exception|unhandled rejection|renderer error/i)
  console.log('Packaged app started with an isolated profile and the personal meeting and assistant tables.')
} finally {
  if (alive()) child.kill('SIGTERM')
  const timeout = setTimeout(() => child.kill('SIGKILL'), 4000)
  try { await exited } finally { clearTimeout(timeout); rmSync(profile, { recursive: true, force: true }) }
}
