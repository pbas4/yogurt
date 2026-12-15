import { constants, cpSync, existsSync, lstatSync, mkdtempSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

/** One local snapshot under the single-instance lock, before any schema or preference migrations. */
export function backupLocalProfile(profile: string): string | undefined {
  const snapshot = profile + ' before Yogurt Local'
  // Remember completion independently so deleting an old snapshot never makes another copy of recordings.
  const marker = join(profile, '.yogurt-local-initialized')
  if (existsSync(marker)) return
  const database = lstatSync(join(profile, 'yogurt.db'), { throwIfNoEntry: false })
  if (!database || existsSync(join(snapshot, '.complete'))) {
    writeFileSync(marker, '1\n', { flag: 'wx' })
    return
  }
  if (!database.isFile()) throw new Error('Expected a regular yogurt.db file')
  const staging = mkdtempSync(snapshot + '-')
  try {
    // Keep the database and journal together. Skip Chromium, sockets, logs and re-downloadable models.
    for (const name of readdirSync(profile)) {
      if (name !== 'meetings' && !/^yogurt\.db(?:-wal|-shm|-journal)?$/.test(name) && !/\.(?:json|txt)$/.test(name)) continue
      const source = join(profile, name)
      const info = lstatSync(source)
      if (name === 'meetings' ? !info.isDirectory() : !info.isFile()) throw new Error('Cannot safely back up ' + name)
      cpSync(source, join(staging, name), {
        recursive: true, mode: constants.COPYFILE_FICLONE,
        filter: file => { const stat = lstatSync(file); return stat.isFile() || stat.isDirectory() },
      })
    }
    const saved = lstatSync(join(staging, 'yogurt.db'))
    if (!saved.isFile() || saved.size !== database.size) throw new Error('Incomplete database backup')
    writeFileSync(join(staging, '.complete'), 'Yogurt Local\n')
    renameSync(staging, snapshot)
    writeFileSync(marker, '1\n', { flag: 'wx' })
    return snapshot
  } catch (error) {
    rmSync(staging, { recursive: true, force: true })
    throw error
  }
}
