import { Avatar, Badge, Box, Button, Card, Group, Modal, Paper, SimpleGrid, Skeleton, Stack, Text, TextInput, Title, UnstyledButton, VisuallyHidden } from '@mantine/core'
import { IconChevronRight, IconPlus, IconUsers } from '@tabler/icons-react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useState, type CSSProperties, type FormEvent } from 'react'
import { Link, useNavigate } from 'react-router'
import { api, useWorkspaces } from '../api'
import { Person } from '../Person'
import { listColor } from '../theme'
import type { BoardSummary, WorkspaceSummary } from '../types'
import { BusyButton, ErrorText, LoadError } from '../ui'

const shownMembers = 6
const shownBars = 6

export default function Home() {
  const client = useQueryClient()
  const navigate = useNavigate()
  const workspaces = useWorkspaces()
  const reload = () => client.invalidateQueries({ queryKey: ['workspaces'] })
  const [creating, setCreating] = useState(false)
  const [boardIn, setBoardIn] = useState<WorkspaceSummary>()

  return (
    <Box p={{ base: 'md', sm: 'xl' }} maw={1160}>
      <Group justify="space-between" mb="xl">
        <Title order={1} size={28}>Beranda</Title>
        <Button leftSection={<IconPlus size={16} />} onClick={() => setCreating(true)}>Buat workspace</Button>
      </Group>

      {workspaces.isError && <LoadError error={workspaces.error} onRetry={() => workspaces.refetch()} />}
      {workspaces.isPending && (
        <div aria-busy="true">
          <VisuallyHidden>Memuat…</VisuallyHidden>
          <Skeleton height={24} width={180} mb="md" />
          <SimpleGrid cols={{ base: 1, sm: 2, lg: 3 }}>
            {[0, 1, 2].map((i) => <Skeleton key={i} height={196} />)}
          </SimpleGrid>
        </div>
      )}
      {workspaces.data?.length === 0 && (
        <Paper withBorder p="xl" maw={520}>
          <Text fw={700}>Belum ada workspace</Text>
          <Text size="sm" c="dimmed" mt={4}>Buat workspace pertama untuk mulai bekerja bersama tim, atau buka link undangan dari temanmu.</Text>
        </Paper>
      )}

      {workspaces.data?.map((ws) => (
        <Box key={ws.id} mb={40} component="section" aria-labelledby={`ws-${ws.id}`}>
          <Group mb="md" gap="md">
            <Title order={2} size="h4" id={`ws-${ws.id}`}>{ws.name}</Title>
            <Avatar.Group spacing={6}>
              {ws.members.slice(0, shownMembers).map((m) => <Person key={m.id} id={m.id} name={m.name} size={28} />)}
              {ws.members.length > shownMembers && (
                <Avatar size={28} radius={8}>+{ws.members.length - shownMembers}</Avatar>
              )}
            </Avatar.Group>
            <Button component={Link} to={`/w/${ws.id}`} ml="auto" size="xs" variant="subtle" color="gray" className="meta" leftSection={<IconUsers size={15} />} aria-label={`Anggota dan undangan ${ws.name}`}>
              Anggota dan undangan
            </Button>
          </Group>
          {ws.boards.length === 0 && <Text size="sm" c="dimmed" mb="sm">Belum ada board di workspace ini.</Text>}
          <SimpleGrid cols={{ base: 1, sm: 2, lg: 3 }}>
            {ws.boards.map((board) => <BoardCard key={board.id} board={board} />)}
            <UnstyledButton className="newboard" aria-label={`Buat board di ${ws.name}`} onClick={() => setBoardIn(ws)}>
              <IconPlus size={20} />
              <Text size="sm" fw={600}>Buat board</Text>
            </UnstyledButton>
          </SimpleGrid>
        </Box>
      ))}

      <Modal opened={creating} onClose={() => setCreating(false)} title={<Text fw={700}>Buat workspace</Text>}>
        <NameForm
          label="Nama workspace"
          submit="Buat"
          create={(name) => api<WorkspaceSummary>('/api/workspaces', { method: 'POST', body: { name } })}
          onDone={() => { setCreating(false); void reload() }}
        />
      </Modal>
      <Modal opened={!!boardIn} onClose={() => setBoardIn(undefined)} title={<Text fw={700}>Buat board di {boardIn?.name}</Text>}>
        {boardIn && (
          <NameForm
            label="Nama board"
            submit="Buat board"
            create={(name) => api<BoardSummary>(`/api/workspaces/${boardIn.id}/boards`, { method: 'POST', body: { name } })}
            onDone={(board) => { void reload(); navigate(`/b/${board.id}`) }}
          />
        )}
      </Modal>
    </Box>
  )
}

function NameForm<T>(props: { label: string; submit: string; create: (name: string) => Promise<T>; onDone: (result: T) => void }) {
  const create = useMutation({ mutationFn: props.create, onSuccess: props.onDone })

  function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    create.mutate(String(new FormData(e.currentTarget).get('name')))
  }

  return (
    <form onSubmit={onSubmit}>
      <Stack>
        <TextInput name="name" label={props.label} maxLength={100} required data-autofocus autoComplete="off" />
        <ErrorText error={create.error} />
        <BusyButton type="submit" busy={create.isPending}>{props.submit}</BusyButton>
      </Stack>
    </form>
  )
}

function BoardCard({ board }: { board: BoardSummary }) {
  const { lists, overdueCount } = board
  const total = lists.reduce((sum, l) => sum + l.cardCount, 0)
  // Satu list saja belum punya arti "selesai".
  const done = lists.length > 1 ? lists[lists.length - 1].cardCount : 0

  return (
    <Card component={Link} to={`/b/${board.id}`} className="boardcard" p="lg">
      <Group justify="space-between" wrap="nowrap">
        <Text fw={700} size="md">{board.name}</Text>
        <IconChevronRight size={18} className="meta" aria-hidden="true" />
      </Group>
      <div className="mini" aria-hidden="true">
        {lists.map((list, i) => {
          const color = listColor(i, lists.length)
          return (
            <div key={i} style={{ '--c': `var(--mantine-color-${color}-${color === 'gray' ? 4 : 5})` } as CSSProperties}>
              {Array.from({ length: Math.min(list.cardCount, shownBars) }, (_, k) => <i key={k} />)}
            </div>
          )
        })}
      </div>
      <Group justify="space-between">
        <Text size="sm" c="dimmed">
          {total === 0 ? 'Belum ada card' : lists.length > 1 ? `${done} dari ${total} selesai` : `${total} card`}
        </Text>
        {overdueCount > 0 && <Badge color="red" variant="light" radius="sm" tt="none">{overdueCount} terlambat</Badge>}
      </Group>
    </Card>
  )
}
