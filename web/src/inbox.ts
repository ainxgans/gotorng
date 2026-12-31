import { useDocumentVisibility } from '@mantine/hooks'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useEffect } from 'react'
import { api, localToday } from './api'
import type { Inbox } from './types'

// ponytail: dicek tiap menit di luar board (di dalam board ikut sinyal realtime); pakai stream per user kalau perlu seketika.
export const useInbox = () =>
  useQuery({ queryKey: ['inbox'], queryFn: () => api<Inbox>(`/api/me/notifications?today=${localToday()}`), refetchInterval: 60_000 })

/** Notifikasi sebuah card dianggap terbaca saat card-nya benar-benar tampil di layar. */
export function useSeen(cardId: number) {
  const client = useQueryClient()
  const visible = useDocumentVisibility() === 'visible'
  const newest = useInbox().data?.items.find((n) => !n.read && n.cardId === cardId)?.id
  useEffect(() => {
    if (!newest || !visible) return
    // Kalau gagal, notifikasinya tetap belum terbaca dan dicoba lagi saat card dibuka berikutnya.
    api<void>(`/api/cards/${cardId}/seen`, { method: 'PUT' }).then(() => client.invalidateQueries({ queryKey: ['inbox'] }), () => {})
  }, [cardId, client, newest, visible])
}
