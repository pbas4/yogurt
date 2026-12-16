import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, renameSync, rmSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { forkName } from './check-upstream.mjs'

const read = (command, ...args) => execFileSync(command, args, { encoding: 'utf8' }).trim()
const run = (command, ...args) => execFileSync(command, args, { stdio: 'inherit' })

export function updateSource(git) {
  if (git('branch', '--show-current') !== 'main' || git('status', '--porcelain')) {
    throw Error('Update requires a clean main branch. Save your changes first.')
  }
  forkName(git('remote', 'get-url', 'origin'))
  git('fetch', '--no-tags', 'origin', 'refs/heads/main:refs/remotes/origin/main')
  if (git('merge-base', 'HEAD', 'origin/main') !== git('rev-parse', 'HEAD')) {
    throw Error('Local commits need review. Resolve them on the fork before updating.')
  }
  git('merge', '--ff-only', 'origin/main')
}

export function install(source, target, verify) {
  const parent = dirname(target)
  mkdirSync(parent, { recursive: true })
  const exists = existsSync(target)
  if (exists) verify(target)
  const staging = mkdtempSync(join(parent, '.yogurt-local-'))
  const copy = join(staging, 'Yogurt Local.app')
  const previous = join(staging, 'Previous.app')
  try {
    run('ditto', source, copy)
    verify(copy)
    if (exists) renameSync(target, previous)
    try { renameSync(copy, target) }
    catch (error) {
      if (exists) renameSync(previous, target)
      throw error
    }
    if (exists) return previous
  } finally {
    // Even if restore fails, leave a usable previous bundle in staging.
    if (!existsSync(previous)) rmSync(staging, { recursive: true, force: true })
  }
}

if (import.meta.main) {
  if (process.platform !== 'darwin' || process.arch !== 'arm64') throw Error('Requires an Apple silicon Mac')
  const mode = process.argv[2]
  if (!['build', 'install', 'update'].includes(mode)) throw Error('Choose build, install or update')
  process.chdir(resolve(import.meta.dirname, '..'))
  const target = join(homedir(), 'Applications/Yogurt Local.app')
  const source = resolve('app/dist/mac-arm64/Yogurt Local.app')
  const stopped = () => {
    if (read('ps', '-axo', 'comm=').split('\n').some(line => line.trim().endsWith('/Contents/MacOS/Yogurt Local'))) {
      throw Error('Quit Yogurt Local before replacing it.')
    }
  }
  if (mode !== 'build') stopped()
  if (mode === 'update') updateSource((...args) => read('git', ...args))
  const pnpm = (...args) => run('corepack', 'pnpm', ...args)
  const node = (...args) => run(process.execPath, ...args)
  const verify = path => node('app/scripts/verify-personal.mjs', path)
  const tools = resolve('output/build-tools')
  mkdirSync(tools, { recursive: true })
  run('corepack', 'enable', '--install-directory', tools, 'pnpm')
  process.env.PATH = [tools, join(tools, 'cmake/data/bin'), process.env.PATH].join(':')
  process.env.YOGURT_SIGN_ID = 'Yogurt Local'
  process.env.YOGURT_NOTARIZE = '0'
  pnpm('install', '--frozen-lockfile')
  node('--test', 'scripts/check-upstream.test.mjs', 'scripts/local-mac.test.mjs')
  pnpm('-r', 'typecheck')
  pnpm('-C', 'app', 'test', 'test/assistant.test.ts', 'test/meetingRules.test.ts', 'test/assistantExports.test.ts', 'test/mcpAccess.test.ts',
    'test/privateMeetings.test.ts', 'test/meetingEdits.test.ts', 'test/bookmarks.test.ts', 'test/summaryComparison.test.ts',
    'test/widgetModel.test.ts', 'test/peopleDirectory.test.ts', 'test/summaryTemplates.test.ts', 'test/enhance.test.ts',
    'test/notes.test.ts', 'test/backup.test.ts', 'test/updates.test.ts', 'test/localProfile.test.ts', 'test/i18n-tables.test.ts',
    'test/windowState.test.ts', 'test/windowDisplay.test.ts', 'test/mainWindow.test.ts', 'test/dockPreference.test.ts', 'test/dock.test.ts', 'test/appMenu.test.ts')
  pnpm('-C', 'app', 'build')
  pnpm('-C', 'app', 'exec', 'playwright', 'test', 'e2e/peopleDirectory.spec.ts', 'e2e/summaryTemplates.spec.ts',
    'e2e/assistant.spec.ts', 'e2e/meetingReview.spec.ts', 'e2e/meetingEdits.spec.ts', 'e2e/privateMeetings.spec.ts', 'e2e/mcp.spec.ts', '--workers=1')
  pnpm('-C', 'app', 'exec', 'electron-builder', '--mac', '--dir', '--arm64', '--config', 'electron-builder.local.cjs', '--publish', 'never')
  verify(source)
  pnpm('-C', 'app', 'exec', 'electron', 'scripts/engine-smoke.cjs', join(source, 'Contents/Resources/app.asar'))
  node('app/scripts/smoke-personal.mjs', source)
  if (mode !== 'build') {
    stopped()
    const previous = install(source, target, path => { verify(path); stopped() })
    if (previous) console.log('Previous build saved at', previous)
    console.log('Installed', target)
  }
}
