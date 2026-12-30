import { afterEach, expect, test, vi } from 'vitest'
import { localToday } from './api'
import { listColor } from './theme'

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllEnvs()
})

test('listColor mengikuti urutan, list paling kanan berarti selesai', () => {
  expect(listColor(0, 1)).toBe('gray')
  expect(listColor(1, 4)).toBe('blue')
  expect(listColor(3, 4)).toBe('green')
  expect(Array.from({ length: 10 }, (_, i) => listColor(i, 10))).toEqual(
    ['gray', 'blue', 'yellow', 'grape', 'cyan', 'orange', 'grape', 'cyan', 'orange', 'green'],
  )
})

test('localToday memakai tanggal lokal, bukan UTC', () => {
  vi.stubEnv('TZ', 'Asia/Jakarta')
  vi.useFakeTimers()
  vi.setSystemTime(new Date('2026-12-30T17:30:00Z')) // 00.30 WIB tanggal 31
  expect(localToday()).toBe('2026-12-31')
})
