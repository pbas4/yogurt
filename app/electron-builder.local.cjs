// Apple silicon build intended for this Mac only. Keep the upstream packaging rules in one place.
const { execFileSync } = require('node:child_process')
const { mkdirSync, copyFileSync } = require('node:fs')
const { join } = require('node:path')

function localEntitlements(name) {
  const dir = join(__dirname, '../output/local-signing')
  mkdirSync(dir, { recursive: true })
  const file = join(dir, name)
  copyFileSync(join(__dirname, 'build', name), file)
  // Ad-hoc signing has no Team ID. Electron and its helpers need to load the bundled native libraries.
  execFileSync('/usr/libexec/PlistBuddy', ['-c', 'Add :com.apple.security.cs.disable-library-validation bool true', file])
  return file
}

module.exports = {
  extends: join(__dirname, 'electron-builder.yml'),
  productName: 'Yogurt Local',
  appId: 'so.yogurt.local',
  publish: null,
  extraMetadata: { yogurtPreview: true },
  electronDist: join(__dirname, '../node_modules/electron/dist'),
  mac: {
    identity: '-', notarize: false, icon: 'build/icon.icns',
    entitlements: localEntitlements('entitlements.mac.plist'),
    entitlementsInherit: localEntitlements('entitlements.mac.inherit.plist'),
  },
}
