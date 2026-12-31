import { Badge, Box, Group, Paper, Skeleton, Stack, Text, Title, VisuallyHidden } from '@mantine/core'
import { IconCalendarEvent, IconFlag } from '@tabler/icons-react'
import { useQuery } from '@tanstack/react-query'
import { Link } from 'react-router'
import { api, localToday } from '../api'
import { dueLabel } from '../board/due'
import { priorityOf } from '../board/props'
import { groupMine } from '../mine'
import type { MyCard } from '../types'
import { LoadError } from '../ui'

export default function Mine() {
  const query = useQuery({ queryKey: ['mine'], queryFn: () => api<MyCard[]>('/api/me/cards') })
  const today = localToday()
  return (
    <Box p={{ base: 'md', sm: 'xl' }} maw={820}>
      <Title order={1} size={28} mb="xl">Tugas saya</Title>
      {query.isError && <LoadError error={query.error} onRetry={() => query.refetch()} />}
      {query.isPending && (
        <Stack gap="xs" aria-busy="true">
          <VisuallyHidden>Memuat tugas…</VisuallyHidden>
          {[0, 1, 2, 3].map((i) => <Skeleton key={i} height={62} />)}
        </Stack>
      )}
      {query.data?.length === 0 && (
        <Paper withBorder p="xl" maw={520}>
          <Text fw={700}>Tidak ada tugas</Text>
          <Text size="sm" c="dimmed" mt={4}>Card yang kamu pegang di semua board muncul di sini, kecuali yang sudah selesai.</Text>
        </Paper>
      )}
      {query.data && groupMine(query.data, today).map((group) => (
        <Box key={group.title} component="section" mb="xl" aria-label={group.title}>
          <Group gap={8} mb="xs">
            <Title order={2} size="h5">{group.title}</Title>
            <Badge size="sm" variant="light" color="gray" radius="sm" className="quiet">{group.cards.length}</Badge>
          </Group>
          <Stack gap={8}>{group.cards.map((card) => <Row key={card.id} card={card} today={today} />)}</Stack>
        </Box>
      ))}
    </Box>
  )
}

function Row({ card, today }: { card: MyCard; today: string }) {
  const due = card.dueDate ? dueLabel(card.dueDate, today) : null
  const priority = priorityOf(card.priority)
  return (
    <Link to={`/b/${card.boardId}/c/${card.id}`} className="row" data-late={due?.tone === 'late' || undefined}>
      <Box flex="1 1 210px" miw={0}>
        <Text size="sm" fw={600}>{card.title}</Text>
        <Text size="xs" c="dimmed">{card.workspaceName} / {card.boardName} / {card.listName}</Text>
      </Box>
      <Group gap={6}>
        {priority && (
          <Badge variant="light" color={priority.color} c="var(--mantine-color-text)" radius="sm" tt="none" leftSection={<IconFlag size={13} aria-hidden="true" />}>
            <VisuallyHidden>Prioritas </VisuallyHidden>{priority.label}
          </Badge>
        )}
        {due && due.tone !== 'today' && (
          <Badge className={due.tone === 'normal' ? 'quiet' : undefined} variant="light" color={due.tone === 'late' ? 'red' : 'gray'} radius="sm" tt="none" leftSection={<IconCalendarEvent size={13} aria-hidden="true" />}>
            {due.text}
          </Badge>
        )}
      </Group>
    </Link>
  )
}
