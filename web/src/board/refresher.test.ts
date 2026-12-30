import { QueryClient, QueryObserver } from '@tanstack/react-query'
import { describe, expect, it } from 'vitest'
import { makeRefresher } from './useBoardEvents'

const tick = () => new Promise((r) => setTimeout(r))

describe('makeRefresher', () => {
  it('event beruntun tidak membatalkan fetch berjalan dan menghasilkan satu fetch susulan', async () => {
    const client = new QueryClient()
    const calls: ((value: number) => void)[] = []
    const observer = new QueryObserver(client, { queryKey: ['board', 1], queryFn: () => new Promise<number>((r) => calls.push(r)) })
    const unsubscribe = observer.subscribe(() => {})
    calls[0](0)
    await tick()

    const refresh = makeRefresher(client, [['board', 1]])
    refresh()
    refresh()
    refresh()
    await tick()
    expect(calls).toHaveLength(2)

    calls[1](1)
    await tick()
    expect(client.getQueryData(['board', 1])).toBe(1)
    expect(calls).toHaveLength(3)

    calls[2](2)
    await tick()
    expect(client.getQueryData(['board', 1])).toBe(2)
    expect(calls).toHaveLength(3)
    unsubscribe()
  })

  it('mengulang setelah fetch yang sudah berjalan sebelum event, karena hasilnya bisa basi', async () => {
    const client = new QueryClient()
    const calls: ((value: number) => void)[] = []
    const observer = new QueryObserver(client, { queryKey: ['board', 1], queryFn: () => new Promise<number>((r) => calls.push(r)) })
    const unsubscribe = observer.subscribe(() => {})

    makeRefresher(client, [['board', 1]])()
    calls[0](0)
    await tick()
    expect(calls).toHaveLength(2)
    unsubscribe()
  })
})
