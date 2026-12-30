import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { expiringSet } from './dnd'

describe('expiringSet', () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => vi.useRealTimers())

  it('tiap id habis sendiri, juga saat id lain terus masuk', () => {
    let lit = new Set<number>()
    const set = expiringSet(100, (next) => (lit = next))
    set.add([1])
    vi.advanceTimersByTime(60)
    set.add([2])
    vi.advanceTimersByTime(40)
    expect([...lit]).toEqual([2])
    vi.advanceTimersByTime(60)
    expect([...lit]).toEqual([])
  })

  it('id yang disorot lagi mulai dari awal, clear membatalkan timer', () => {
    let lit = new Set<number>()
    const set = expiringSet(100, (next) => (lit = next))
    set.add([1])
    vi.advanceTimersByTime(60)
    set.add([1])
    vi.advanceTimersByTime(60)
    expect([...lit]).toEqual([1])
    set.clear()
    expect(vi.getTimerCount()).toBe(0)
  })
})
