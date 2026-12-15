import type { BrowserWindow } from 'electron'

/**
 * What closing the window does: hide it into the menu bar or tray, where Yogurt keeps noticing calls.
 * Windows and Linux without a tray icon (turned off, or GNOME without its extension) minimise instead,
 * so Yogurt never keeps running out of sight.
 */
export const closeAction = (os: string, trayShown: boolean): 'hide' | 'minimize' => (os === 'darwin' || trayShown ? 'hide' : 'minimize')

/** Closing keeps the renderer alive; only the completed save/quit path may destroy it. */
export function keepMainWindow(window: BrowserWindow, d: { background: boolean; canClose(): boolean; activate(): void; closeTo?(): 'hide' | 'minimize'; glass?: boolean
  /** Recheck a retained window against the displays connected at show time. */
  fit?(): void
  /** a Mac: floats the window for a moment when brought forward, see show() */
  lift?: boolean
  /** left maximized: maximize() shows a hidden window at once, an empty pane before its first paint, so it waits for the first show */
  maximize?: boolean }) {
  const chrome = () => window.webContents.send('window:fullscreen', window.isFullScreen())
  window.on('enter-full-screen', chrome)
  window.on('leave-full-screen', chrome)
  window.webContents.on('did-finish-load', chrome)
  let ready = false, requested = false, foreground = false, maximize = d.maximize === true
  const show = (bringForward = false) => {
    if (d.background || window.isDestroyed()) return
    requested = true; foreground ||= bringForward
    if (!ready) return
    requested = false
    if (window.isMinimized()) window.restore()
    d.fit?.()
    if (maximize) { maximize = false; window.maximize() }
    // macOS may refuse to switch apps (the pill is a non-activating panel, Safari stays active); the window then
    // landed behind Safari, out of sight. Floating it for the show puts it on top either way.
    const lift = foreground && d.lift === true
    if (lift) window.setAlwaysOnTop(true)
    window.show()
    if (foreground) { window.moveTop(); d.activate() }
    window.focus()
    if (lift) window.setAlwaysOnTop(false)
    foreground = false
  }
  let fallback: NodeJS.Timeout | undefined, deadline: NodeJS.Timeout | undefined
  let painted = false
  const clearTimers = () => { clearTimeout(fallback); clearTimeout(deadline) }
  const allowShow = () => {
    clearTimeout(deadline)
    if (ready || window.isDestroyed()) return
    ready = true
    if (requested) show()
  }
  const readyToShow = () => {
    clearTimers()
    if (painted || window.isDestroyed()) return
    painted = true
    if (d.glass !== false) window.setBackgroundColor('#00000000')
    allowShow()
  }
  window.once('ready-to-show', readyToShow)
  if (d.lift && !d.background) {
    // Don't wait forever for a load that never finishes. Keep the opaque startup fill until content arrives.
    deadline = setTimeout(allowShow, 4000)
    window.webContents.once('did-finish-load', () => { if (!painted) fallback = setTimeout(readyToShow, 1500) })
    window.once('closed', clearTimers)
  }
  window.on('close', (event) => {
    if (d.canClose()) return
    event.preventDefault()
    requested = false; foreground = false
    if (d.closeTo?.() === 'minimize') window.minimize()
    else window.hide()
  })
  return show
}
