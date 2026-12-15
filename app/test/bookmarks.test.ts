import { afterEach, expect, it, vi } from 'vitest'
import { initMeetings, pauseMeetingClock, resumeMeeting, startMeeting, stopMeeting, bookmarkRecording } from '../src/main/meeting'
import { openStore } from '../src/main/store'

afterEach(() => vi.restoreAllMocks())

it('uses the active audio clock, excludes pauses and offsets a resumed recording', () => {
  const store = openStore(':memory:')
  initMeetings(store)
  const now = vi.spyOn(Date, 'now').mockReturnValue(10_000)
  const { id } = startMeeting({ app: null, title: 'Review', event: null })
  now.mockReturnValue(11_000)
  expect(bookmarkRecording('elsewhere')).toBeUndefined()
  expect(bookmarkRecording(id)?.ms).toBe(1000)
  pauseMeetingClock(id, true)
  now.mockReturnValue(31_000)
  expect(bookmarkRecording(id)).toBeUndefined()
  pauseMeetingClock(id, false)
  now.mockReturnValue(32_000)
  expect(bookmarkRecording(id)?.ms).toBe(2000)
  stopMeeting(id)
  expect(bookmarkRecording(id)).toBeUndefined()
  now.mockReturnValue(70_000)
  // The actual joined recording can differ slightly from the wall clock on resume.
  resumeMeeting(id, { part: 1, startMs: 1950 })
  now.mockReturnValue(73_000)
  expect(bookmarkRecording(id)?.ms).toBe(4950)
  stopMeeting(id)
  expect(store.bookmarks(id).map(b => b.ms)).toEqual([1000, 2000, 4950])
  const first = store.bookmarks(id)[0].id
  expect(store.updateBookmark('elsewhere', first, null)).toBe(false)
  expect(store.updateBookmark(id, first, '  Decision   made  ')).toBe(true)
  expect(store.bookmarks(id)[0].label).toBe('Decision made')
  expect(store.updateBookmark(id, first, null)).toBe(true)
  expect(store.bookmarks(id)).toHaveLength(2)
  store.deleteMeeting(id)
  expect(store.bookmarks(id)).toEqual([])
  store.close()
})
