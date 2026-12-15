import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { backupLocalProfile } from '../src/main/localProfile'

it.skipIf(process.platform === 'win32')('does not migrate after skipping a linked database or journal', () => {
  const root = mkdtempSync(join(tmpdir(), 'yogurt-local-test-'))
  try {
    const external = join(root, 'shared')
    writeFileSync(external, 'original')
    for (const file of ['yogurt.db', 'yogurt.db-wal', 'settings.json', 'meetings']) {
      const dir = join(root, 'profile-' + file)
      mkdirSync(dir)
      if (file !== 'yogurt.db') writeFileSync(join(dir, 'yogurt.db'), 'db')
      symlinkSync(external, join(dir, file))
      expect(() => backupLocalProfile(dir)).toThrow()
      expect(existsSync(dir + ' before Yogurt Local')).toBe(false)
    }
  } finally { rmSync(root, { recursive: true, force: true }) }
})

it('takes one private snapshot of an existing profile before migration, skipping models and external files', () => {
  const root = mkdtempSync(join(tmpdir(), 'yogurt-local-test-'))
  try {
    const dir = join(root, 'Yogurt')
    mkdirSync(dir)
    const empty = join(root, 'Empty profile')
    mkdirSync(empty)
    expect(backupLocalProfile(empty)).toBeUndefined()
    writeFileSync(join(empty, 'yogurt.db'), 'new database')
    expect(backupLocalProfile(empty)).toBeUndefined()
    for (const folder of ['meetings', 'models']) {
      mkdirSync(join(dir, folder))
      writeFileSync(join(dir, folder, 'example'), 'test')
    }
    for (const file of ['yogurt.db', 'yogurt.db-wal', 'settings.json']) writeFileSync(join(dir, file), 'original')
    if (process.platform !== 'win32') symlinkSync(root, join(dir, 'external'))
    const saved = backupLocalProfile(dir)!
    writeFileSync(join(dir, 'yogurt.db'), 'later')
    expect(backupLocalProfile(dir)).toBeUndefined()
    for (const file of ['yogurt.db', 'yogurt.db-wal', 'settings.json']) expect(readFileSync(join(saved, file), 'utf8')).toBe('original')
    expect(readFileSync(join(saved, 'meetings', 'example'), 'utf8')).toBe('test')
    for (const name of ['models', 'external']) expect(existsSync(join(saved, name))).toBe(false)
    rmSync(saved, { recursive: true })
    expect(backupLocalProfile(dir)).toBeUndefined()
    expect(existsSync(saved)).toBe(false)
  } finally { rmSync(root, { recursive: true, force: true }) }
})
