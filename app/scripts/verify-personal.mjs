import { execFileSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import assert from 'node:assert/strict'
import asar from '@electron/asar'
import { checkAsar } from './asar-check.mjs'
import { checkApp } from './mac-uuid.cjs'

const app = process.argv[2]
const resources = join(app, 'Contents/Resources')
const archive = join(resources, 'app.asar')
const plist = JSON.parse(execFileSync('plutil', ['-convert', 'json', '-o', '-', join(app, 'Contents/Info.plist')]))
assert.equal(plist.CFBundleExecutable, 'Yogurt Local')
assert.equal(plist.CFBundleIdentifier, 'so.yogurt.local')
assert.equal(existsSync(join(resources, 'app-update.yml')), false, 'Official updater feed must be absent')
assert.equal(JSON.parse(asar.extractFile(archive, 'package.json')).yogurtPreview, true)
assert.deepEqual(checkAsar(archive), [])
checkApp(app)
execFileSync('codesign', ['--verify', '--deep', '--strict', app])
for (const name of ['yogurt-mac', 'yogurt-audio', 'whisper-server', 'parakeet-server', 'yogurt-mcp', 'yogurt-notifications.node']) {
  const helper = join(resources, 'bin', name)
  execFileSync('codesign', ['--verify', '--strict', helper])
  if (name === 'yogurt-audio') assert.match(execFileSync('codesign', ['-d', '--entitlements', '-', helper], { encoding: 'utf8' }), /device.audio-input/)
}
execFileSync(join(resources, 'bin/parakeet-server'), ['--help'])
console.log('Verified Yogurt Local ' + plist.CFBundleShortVersionString + ', Mac signatures, native helpers and disabled updates.')
