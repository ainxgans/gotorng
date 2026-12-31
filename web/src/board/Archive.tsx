import { Box, Button, Group, Modal, Skeleton, Stack, Text } from '@mantine/core'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Link } from 'react-router'
import { api } from '../api'
import type { ArchivedCard } from '../types'
import { ErrorText, LoadError } from '../ui'
import { formatWhen } from './activity'

export function Archive({ boardId, opened, onClose }: { boardId: number; opened: boolean; onClose: () => void }) {
  return (
    <Modal opened={opened} onClose={onClose} size="lg" title={<Text fw={700}>Arsip</Text>}>
      <ArchiveList boardId={boardId} onPick={onClose} />
    </Modal>
  )
}

function ArchiveList({ boardId, onPick }: { boardId: number; onPick: () => void }) {
  const client = useQueryClient()
  const queryKey = ['archive', boardId]
  const query = useQuery({ queryKey, queryFn: () => api<ArchivedCard[]>(`/api/boards/${boardId}/archive`) })
  const restore = useMutation({
    mutationFn: (id: number) => api<void>(`/api/cards/${id}/archive`, { method: 'DELETE' }),
    onSuccess: (_, id) => client.setQueryData<ArchivedCard[]>(queryKey, (old) => old?.filter((c) => c.id !== id)),
    onSettled: () => { for (const key of [queryKey, ['board', boardId], ['workspaces']]) void client.invalidateQueries({ queryKey: key }) },
  })
  if (query.isPending) return <Stack gap="xs" aria-busy="true">{[0, 1, 2].map((i) => <Skeleton key={i} height={56} />)}</Stack>
  return (
    <Stack gap={8}>
      {query.isError && <LoadError error={query.error} onRetry={() => query.refetch()} />}
      <ErrorText error={restore.error} />
      {query.data?.length === 0 && <Text size="sm" c="dimmed">Belum ada card di arsip. Arsipkan card dari detailnya, atau semua card sekaligus dari menu list.</Text>}
      {query.data?.map((card) => (
        <Group key={card.id} className="row" wrap="nowrap">
          <Box component={Link} to={`/b/${boardId}/c/${card.id}`} className="rowlink" onClick={onPick}>
            <Text size="sm" fw={600}>{card.title}</Text>
            <Text size="xs" c="dimmed">{card.listName}, diarsipkan {formatWhen(card.archivedAt).toLowerCase()}</Text>
          </Box>
          <Button size="xs" variant="default" flex="none" aria-label={`Kembalikan ${card.title}`} onClick={() => restore.mutate(card.id)}>Kembalikan</Button>
        </Group>
      ))}
      {query.data?.length === 200 && <Text size="xs" c="dimmed">Hanya 200 card terbaru yang ditampilkan. Pakai pencarian untuk yang lebih lama.</Text>}
    </Stack>
  )
}
