import { useQueryClient, type QueryClient, type QueryKey } from '@tanstack/react-query'
import { useEffect, useState } from 'react'
import type { OnlineUser } from '../types'

// Satu putaran fetch dalam satu waktu. Event yang datang selama itu digabung jadi satu putaran susulan;
// membatalkan fetch berjalan (bawaan invalidateQueries) bisa membuat tampilan tidak pernah ter-update.
export function makeRefresher(client: QueryClient, keys: QueryKey[]) {
  let running = false
  let again = false
  // Fetch yang sudah berjalan bisa lebih tua dari perubahan, jadi perlu diulang.
  const stale = () => keys.some((queryKey) => client.isFetching({ queryKey }) > 0)
  return async () => {
    if (running) {
      again = true
      return
    }
    running = true
    do {
      again = stale()
      await Promise.all(keys.map((queryKey) => client.invalidateQueries({ queryKey }, { cancelRefetch: false })))
    } while (again)
    running = false
  }
}

// Stream dilepas lewat unmount: keluar board, ganti board, logout, 401, atau 404.
// Tiap key punya putaran sendiri, jadi fetch yang lambat tidak menahan key lain.
export function makeRefreshers(client: QueryClient, keys: QueryKey[]) {
  const each = keys.map((key) => makeRefresher(client, [key]))
  return () => each.forEach((refresh) => refresh())
}

export function useBoardEvents(boardId: number): { online: OnlineUser[]; connected: boolean | undefined } {
  const client = useQueryClient()
  const [online, setOnline] = useState<OnlineUser[]>([])
  const [connected, setConnected] = useState<boolean>() // undefined: sambungan pertama belum selesai

  useEffect(() => {
    const refresh = makeRefreshers(client, [['board', boardId], ['card'], ['archive', boardId], ['workspaces'], ['inbox']])
    let source: EventSource
    let retry: number | undefined
    function connect() {
      source = new EventSource(`/api/boards/${boardId}/events`)
      source.onopen = () => {
        setConnected(true)
        refresh()
      }
      source.addEventListener('changed', () => refresh())
      source.addEventListener('presence', (e) => setOnline(JSON.parse(e.data)))
      source.onerror = () => {
        setConnected(false)
        // CONNECTING disambung ulang oleh browser; CLOSED tidak, dan status HTTP-nya tidak kelihatan.
        if (source.readyState !== EventSource.CLOSED) return
        // Query board yang membedakan: 401 dan 404 melepas layar ini sehingga percobaan ulang batal.
        refresh()
        retry = window.setTimeout(connect, 5000)
      }
    }
    connect()
    return () => {
      window.clearTimeout(retry)
      source.close()
    }
  }, [boardId, client])

  return { online, connected }
}
