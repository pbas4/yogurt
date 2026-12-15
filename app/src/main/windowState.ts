import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import type { BrowserWindow, PowerMonitor, Screen } from 'electron'

/**
 * The main window opens the size and place it was left at, so it never has to be resized on every start. A place no
 * screen shows any more (a monitor unplugged) falls back to the primary work area.
 */
export type WindowState = { x: number; y: number; width: number; height: number; maximized?: boolean }
type Area = { x: number; y: number; width: number; height: number }
type Defaults = { width: number; height: number; minWidth: number; minHeight: number }
export type Placement = { x?: number; y?: number; width: number; height: number; maximized?: boolean }

const num = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v)

export function loadWindowState(file: string): WindowState | null {
  try {
    const s = JSON.parse(readFileSync(file, 'utf8'))
    if (!s || ![s.x, s.y, s.width, s.height].every(num)) return null
    return { x: s.x, y: s.y, width: s.width, height: s.height, maximized: s.maximized === true }
  } catch { return null }
}

export function saveWindowState(file: string, s: WindowState) {
  try {
    mkdirSync(dirname(file), { recursive: true })
    // written whole and swapped in, so a crash mid-write never leaves half a file
    writeFileSync(`${file}.tmp`, JSON.stringify(s))
    renameSync(`${file}.tmp`, file)
  } catch (e) { console.warn('could not save the window size', e) }
}

/** Work areas in logical points, primary first. Fit to one screen so the entire title bar and content stay reachable. */
export function placeWindow(saved: WindowState | null, screens: Area[], d: Defaults): Placement {
  let target = screens[0], overlap = 0
  if (!target) return { width: d.width, height: d.height }
  if (saved) for (const s of screens) {
    const w = Math.min(s.x + s.width, saved.x + saved.width) - Math.max(s.x, saved.x)
    const h = Math.min(s.y + s.height, saved.y + saved.height) - Math.max(s.y, saved.y)
    if (w > 0 && h > 0 && w * h > overlap) { target = s; overlap = w * h }
  }
  const width = Math.min(Math.max(saved?.width ?? d.width, d.minWidth), target.width)
  const height = Math.min(Math.max(saved?.height ?? d.height, d.minHeight), target.height)
  const size = { width, height, ...(saved?.maximized ? { maximized: true } : {}) }
  if (!saved || !overlap) return size
  const x = Math.max(target.x, Math.min(saved.x, target.x + target.width - width))
  const y = Math.max(target.y, Math.min(saved.y, target.y + target.height - height))
  return { ...size, x, y }
}

const defaults = { width: 1100, height: 760, minWidth: 720, minHeight: 520 }

/** Electron can list an external display first. Always centre a displaced window on the current primary. */
export function mainWindowOptions(saved: WindowState | null, screen: Screen) {
  const displays = screen.getAllDisplays().filter(d => d.workArea.width > 0 && d.workArea.height > 0)
  const primaryId = displays.length ? screen.getPrimaryDisplay().id : undefined
  displays.sort((a, b) => Number(b.id === primaryId) - Number(a.id === primaryId))
  const areas = displays.map(d => d.workArea)
  const place = placeWindow(saved, areas, defaults)
  const primary = areas[0]
  if (primary && place.x === undefined) {
    place.x = primary.x + Math.floor((primary.width - place.width) / 2)
    place.y = primary.y + Math.floor((primary.height - place.height) / 2)
  }
  return { ...place, minWidth: Math.min(defaults.minWidth, place.width), minHeight: Math.min(defaults.minHeight, place.height) }
}

/** Explicit Window menu command. macOS ignores bounds changes until fullscreen exit completes. */
export function recoverWindow(win: BrowserWindow, screen: Screen) {
  if (win.isDestroyed()) return
  if (win.isMinimized()) win.restore()
  if (win.isFullScreen()) {
    win.once('leave-full-screen', () => recoverWindow(win, screen))
    win.setFullScreen(false)
    return
  }
  const { x, y, width, height, minWidth, minHeight } = mainWindowOptions(null, screen)
  if (x === undefined || y === undefined) return
  if (win.isMaximized()) win.unmaximize()
  win.setMinimumSize(minWidth, minHeight)
  win.setBounds({ x, y, width, height })
}

/** Display changes arrive in bursts. Read the final layout without un-hiding the app or taking focus. */
export function watchWindowDisplay(win: BrowserWindow, screen: Screen, power: PowerMonitor) {
  const fit = () => {
    if (win.isDestroyed() || win.isMinimized() || win.isFullScreen()) return
    const now = win.getBounds()
    const { x, y, width, height, minWidth, minHeight } = mainWindowOptions(now, screen)
    if (x === undefined || y === undefined) return // no usable display yet during wake
    const [mw, mh] = win.getMinimumSize()
    if (mw !== minWidth || mh !== minHeight) win.setMinimumSize(minWidth, minHeight)
    if (now.x !== x || now.y !== y || now.width !== width || now.height !== height) {
      win.setBounds({ x, y, width, height })
    }
  }
  let timer: NodeJS.Timeout | undefined
  const schedule = () => {
    clearTimeout(timer)
    timer = setTimeout(() => { if (!win.isDestroyed() && win.isVisible()) fit() }, 200)
  }
  screen.on('display-added', schedule)
  screen.on('display-removed', schedule)
  screen.on('display-metrics-changed', schedule)
  power.on('resume', schedule)
  win.on('show', schedule)
  win.on('restore', schedule)
  win.on('leave-full-screen', schedule)
  win.on('unmaximize', schedule)
  win.once('closed', () => {
    clearTimeout(timer)
    screen.removeListener('display-added', schedule)
    screen.removeListener('display-removed', schedule)
    screen.removeListener('display-metrics-changed', schedule)
    power.removeListener('resume', schedule)
  })
  return fit
}
