import { Box, Group, Paper, Skeleton, Stack, Text, ThemeIcon, Title, VisuallyHidden } from '@mantine/core'
import { IconCalendarEvent } from '@tabler/icons-react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { Link } from 'react-router'
import { api } from '../api'
import { formatWhen } from '../board/activity'
import { plainText } from '../board/mention'
import { useInbox } from '../inbox'
import { Person } from '../Person'
import type { Notification } from '../types'
import { BusyButton, ErrorText, LoadError } from '../ui'

const does = { assigned: 'menugaskan kamu di', mentioned: 'menyebut kamu di', commented: 'berkomentar di', due_soon: 'Mendekati deadline:', overdue: 'Lewat deadline:' }
const dateText = new Intl.DateTimeFormat('id-ID', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' })

export default function Inbox() {
  const client = useQueryClient()
  const query = useInbox()
  const readAll = useMutation({
    mutationFn: (upTo: number) => api<void>('/api/me/notifications/read', { method: 'POST', body: { upTo } }),
    onSuccess: () => client.invalidateQueries({ queryKey: ['inbox'] }),
  })
  const items = query.data?.items
  return (
    <Box p={{ base: 'md', sm: 'xl' }} maw={820}>
      <Group justify="space-between" mb="xl">
        <Title order={1} size={28}>Notifikasi</Title>
        {!!query.data?.unread && (
          <BusyButton size="xs" variant="default" busy={readAll.isPending} onClick={() => readAll.mutate(query.data.items[0].id)}>Tandai semua dibaca</BusyButton>
        )}
      </Group>
      {query.isError && <LoadError error={query.error} onRetry={() => query.refetch()} />}
      {readAll.isError && <Box mb="md"><ErrorText error={readAll.error} /></Box>}
      {query.isPending && (
        <Stack gap="xs" aria-busy="true">
          <VisuallyHidden>Memuat notifikasi…</VisuallyHidden>
          {[0, 1, 2, 3].map((i) => <Skeleton key={i} height={66} />)}
        </Stack>
      )}
      {items?.length === 0 && (
        <Paper withBorder p="xl" maw={520}>
          <Text fw={700}>Belum ada notifikasi</Text>
          <Text size="sm" c="dimmed" mt={4}>Kamu diberi tahu di sini saat ditugaskan, disebut dengan @, ada komentar baru di card yang kamu ikuti, atau deadline card yang kamu pegang sudah dekat.</Text>
        </Paper>
      )}
      <Stack gap={8}>{items?.map((n) => <Row key={n.id} n={n} />)}</Stack>
      {items?.length === 50 && <Text size="xs" c="dimmed" mt="sm">Hanya 50 notifikasi terakhir yang ditampilkan.</Text>}
    </Box>
  )
}

function Row({ n }: { n: Notification }) {
  return (
    <Link to={`/b/${n.boardId}/c/${n.cardId}`} className="row note" data-unread={!n.read || undefined}>
      {n.dueDate
        ? <ThemeIcon size={32} radius={6} variant="light" color={n.kind === 'overdue' ? 'red' : 'orange'} aria-hidden><IconCalendarEvent size={18} /></ThemeIcon>
        : <Person id={n.actorId} name={n.actorName} size={32} aria-hidden />}
      <Box flex={1} miw={0}>
        <Text size="sm">
          {!n.read && <VisuallyHidden>Belum dibaca. </VisuallyHidden>}
          {!n.dueDate && <b>{n.actorName} </b>}{does[n.kind]} <b>{n.cardTitle}</b>
        </Text>
        {n.dueDate && <Text size="sm">{dateText.format(new Date(n.dueDate))}</Text>}
        {n.snippet && <Text size="sm" lineClamp={2}>{plainText(n.snippet)}</Text>}
        <Text size="xs" c="dimmed">{n.boardName}, {formatWhen(n.createdAt).toLowerCase()}</Text>
      </Box>
    </Link>
  )
}
