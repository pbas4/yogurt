import { EventEmitter } from 'node:events'
import type { BrowserWindow, PowerMonitor, Screen } from 'electron'
import { afterEach, expect, it, vi } from 'vitest'
import { mainWindowOptions, watchWindowDisplay } from '../src/main/windowState'

const laptop = { id: 1, workArea: { x: 0, y: 33, width: 1440, height: 900 } }
const external = { id: 2, workArea: { x: -2560, y: -320, width: 2560, height: 1400 } }
function setup() {
  vi.useFakeTimers()
  let bounds = { x: -2200, y: -240, width: 1100, height: 760 }
  const screen = Object.assign(new EventEmitter(), {
    getAllDisplays: vi.fn(() => [external, laptop]), getPrimaryDisplay: () => laptop,
  })
  const power = new EventEmitter()
  const win = Object.assign(new EventEmitter(), {
    isDestroyed: () => false, isMinimized: vi.fn(() => false), isFullScreen: vi.fn(() => false), isVisible: vi.fn(() => true),
    getBounds: () => bounds, setBounds: vi.fn(next => { bounds = next }),
    getMinimumSize: () => [720, 520], setMinimumSize: vi.fn(),
  })
  const fit = watchWindowDisplay(win as unknown as BrowserWindow, screen as unknown as Screen, power as PowerMonitor)
  return { win, screen, power, fit }
}
afterEach(() => vi.useRealTimers())

it('uses the primary display for a missing saved location even if the biggest screen is listed first', () => {
  const { screen } = setup()
  expect(mainWindowOptions({ x: 4000, y: 200, width: 1100, height: 760 }, screen as unknown as Screen))
    .toMatchObject({ x: 170, y: 103, width: 1100, height: 760 })
})

it('recovers the open window after disconnection and the next work area change without moving it again on reconnect', () => {
  const { win, screen, fit } = setup()
  fit()
  expect(win.setBounds).not.toHaveBeenCalled()
  screen.getAllDisplays.mockReturnValue([laptop])
  screen.emit('display-removed')
  vi.runAllTimers()
  expect(win.getBounds()).toEqual({ x: 170, y: 103, width: 1100, height: 760 })
  screen.getAllDisplays.mockReturnValue([{ ...laptop, workArea: { x: 30, y: 44, width: 640, height: 480 } }])
  screen.emit('display-metrics-changed')
  vi.runAllTimers()
  expect(win.setMinimumSize).toHaveBeenCalledWith(640, 480)
  expect(win.getBounds()).toEqual({ x: 30, y: 44, width: 640, height: 480 })
  screen.getAllDisplays.mockReturnValue([external, laptop])
  screen.emit('display-added')
  vi.runAllTimers()
  expect(win.getBounds()).toEqual({ x: 30, y: 44, width: 720, height: 520 })
})

it('waits out a transient empty screen list and repairs after wake, fullscreen or minimization', () => {
  const { win, screen, power, fit } = setup()
  screen.getAllDisplays.mockReturnValue([])
  fit()
  expect(win.setBounds).not.toHaveBeenCalled()
  screen.getAllDisplays.mockReturnValue([laptop])
  win.isMinimized.mockReturnValue(true)
  power.emit('resume')
  vi.runAllTimers()
  win.isMinimized.mockReturnValue(false)
  win.isFullScreen.mockReturnValue(true)
  win.emit('restore')
  vi.runAllTimers()
  expect(win.setBounds).not.toHaveBeenCalled()
  win.isFullScreen.mockReturnValue(false)
  win.emit('leave-full-screen')
  vi.runAllTimers()
  expect(win.getBounds()).toEqual({ x: 170, y: 103, width: 1100, height: 760 })
})

it('rechecks when macOS itself unhides the app after the display was disconnected', () => {
  const { win, screen } = setup()
  screen.getAllDisplays.mockReturnValue([laptop])
  win.emit('show')
  vi.runAllTimers()
  expect(win.getBounds()).toEqual({ x: 170, y: 103, width: 1100, height: 760 })
  screen.getAllDisplays.mockReturnValue([external, laptop])
  screen.emit('display-added')
  vi.runAllTimers()
  expect(win.setBounds).toHaveBeenCalledOnce()
})

it('leaves a hidden window alone until it is reopened and removes observers when destroyed', () => {
  const { win, screen, power, fit } = setup()
  win.isVisible.mockReturnValue(false)
  screen.getAllDisplays.mockReturnValue([laptop])
  screen.emit('display-removed')
  vi.runAllTimers()
  expect(win.setBounds).not.toHaveBeenCalled()
  fit()
  expect(win.getBounds().x).toBe(170)
  power.emit('resume')
  win.emit('closed')
  expect(vi.getTimerCount()).toBe(0)
  expect(screen.eventNames()).toEqual([])
  expect(power.eventNames()).toEqual([])
})

it('recovers a minimized fullscreen window to the primary display after leaving fullscreen', async () => {
  const { recoverWindow } = await import('../src/main/windowState')
  const { win, screen } = setup()
  const recovering = Object.assign(win, {
    restore: vi.fn(() => win.isMinimized.mockReturnValue(false)),
    setFullScreen: vi.fn(), isMaximized: () => true, unmaximize: vi.fn(),
  })
  win.isMinimized.mockReturnValue(true)
  win.isFullScreen.mockReturnValue(true)
  recoverWindow(recovering as unknown as BrowserWindow, screen as unknown as Screen)
  expect(recovering.restore).toHaveBeenCalledOnce()
  expect(recovering.setFullScreen).toHaveBeenCalledWith(false)
  expect(win.setBounds).not.toHaveBeenCalled()
  win.isFullScreen.mockReturnValue(false)
  win.emit('leave-full-screen')
  expect(recovering.unmaximize).toHaveBeenCalledOnce()
  expect(win.getBounds()).toEqual({ x: 170, y: 103, width: 1100, height: 760 })
})
