import { Alert, Badge, Box, Button, Group, Paper, Skeleton, Stack, Text, TextInput, Title, VisuallyHidden } from '@mantine/core'
import { useClipboard } from '@mantine/hooks'
import { IconCheck, IconCopy } from '@tabler/icons-react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useRef, type RefObject } from 'react'
import { useNavigate, useParams } from 'react-router'
import { api, ApiError, useMe } from '../api'
import { Person } from '../Person'
import { membersLabel } from '../theme'
import type { Member, WorkspaceDetail, WorkspaceSummary } from '../types'
import { ConfirmButton, ErrorText, LoadError, Message } from '../ui'

export default function Workspace() {
  const id = Number(useParams().id)
  const { data: me } = useMe()
  const members = useRef<HTMLHeadingElement>(null)
  const query = useQuery({
    queryKey: ['workspace', id],
    queryFn: () => api<WorkspaceDetail>(`/api/workspaces/${id}`),
  })
  const ws = query.data

  // 404 didahulukan dari data lama: anggota yang dikeluarkan tidak boleh tetap melihat isinya.
  if (query.error instanceof ApiError && query.error.status === 404) return <Message title="Tidak ditemukan" />

  return (
    <Box p={{ base: 'md', sm: 'xl' }} maw={760} key={id}>
      {query.isError && <LoadError error={query.error} onRetry={() => query.refetch()} />}
      {!ws && !query.isError && (
        <Stack aria-busy="true">
          <VisuallyHidden>Memuat…</VisuallyHidden>
          <Skeleton height={32} width={220} />
          <Skeleton height={220} />
        </Stack>
      )}
      {ws && (
        <Stack gap="lg">
          <div>
            <Text size="xs" c="dimmed" fw={600}>{membersLabel(ws.role)}</Text>
            <Title order={1} size={28}>{ws.name}</Title>
          </div>
          {ws.inviteToken && <InviteLink ws={ws} token={ws.inviteToken} />}
          <Paper withBorder p="lg" component="section" aria-labelledby="members">
            <Title order={2} size="h5" mb="xs" id="members" ref={members} tabIndex={-1}>Anggota</Title>
            <Box component="ul" className="members">
              {ws.members.map((member) => (
                <MemberRow key={member.id} ws={ws} member={member} heading={members} removable={ws.role === 'owner' && member.id !== me?.id} />
              ))}
            </Box>
          </Paper>
          {ws.role === 'member' && me && <Leave ws={ws} userId={me.id} />}
        </Stack>
      )}
    </Box>
  )
}

function InviteLink({ ws, token }: { ws: WorkspaceDetail; token: string }) {
  const client = useQueryClient()
  const link = `${location.origin}/undang/${token}`
  // Di HTTP selain localhost navigator.clipboard tidak ada; errornya jatuh ke copy.error.
  const copy = useClipboard({ timeout: 2000 })
  const rotate = useMutation({
    mutationFn: () => api<{ inviteToken: string }>(`/api/workspaces/${ws.id}/invite`, { method: 'POST' }),
    onSuccess: ({ inviteToken }) => {
      copy.reset()
      client.setQueryData<WorkspaceDetail>(['workspace', ws.id], (old) => old && { ...old, inviteToken })
      return client.invalidateQueries({ queryKey: ['workspace', ws.id] })
    },
  })

  return (
    <Paper withBorder p="lg" component="section" aria-labelledby="invite">
      <Stack gap="sm">
        <Title order={2} size="h5" id="invite">Link undangan</Title>
        <Text size="sm" c="dimmed" id="invite-hint">Siapa pun yang punya link ini bisa bergabung sebagai anggota.</Text>
        <Group gap="xs">
          <TextInput readOnly flex="1 1 220px" value={link} onFocus={(e) => e.currentTarget.select()} aria-label="Link undangan" aria-describedby="invite-hint" />
          <Button onClick={() => copy.copy(link)} leftSection={copy.copied ? <IconCheck size={16} /> : <IconCopy size={16} />}>
            {copy.copied ? 'Tersalin' : 'Salin link'}
          </Button>
        </Group>
        <VisuallyHidden role="status">{copy.copied && 'Link disalin.'}</VisuallyHidden>
        {copy.error && <Alert color="red" role="alert">Link tidak bisa disalin otomatis. Pilih teks link di atas lalu salin manual.</Alert>}
        <Alert color="yellow" role="note">Ganti link kalau link lama tersebar ke orang yang salah. Link lama langsung mati.</Alert>
        <Group>
          <ConfirmButton
            label="Ganti link"
            title={`Ganti link undangan ${ws.name}?`}
            pending={rotate.isPending}
            onConfirm={() => rotate.mutate()}
          >
            Link yang lama berhenti berlaku. Orang yang belum bergabung perlu link baru.
          </ConfirmButton>
        </Group>
        <ErrorText error={rotate.error} />
      </Stack>
    </Paper>
  )
}

function MemberRow({ ws, member, removable, heading }: { ws: WorkspaceDetail; member: Member; removable: boolean; heading: RefObject<HTMLHeadingElement | null> }) {
  const client = useQueryClient()
  const remove = useMutation({
    mutationFn: () => api<void>(`/api/workspaces/${ws.id}/members/${member.id}`, { method: 'DELETE' }),
    onSettled: () => client.invalidateQueries({ queryKey: ['workspace', ws.id] }),
  })

  return (
    <li>
      <Group gap="sm" wrap="nowrap">
        <Person id={member.id} name={member.name} size={36} aria-hidden />
        <Box flex={1} miw={0}>
          <Group gap={8}>
            <Text size="sm" fw={600}>{member.name}</Text>
            {member.role === 'owner' && <Badge size="sm" variant="light" radius="sm" tt="none">Owner</Badge>}
          </Group>
          <Text size="sm" c="dimmed">{member.email}</Text>
        </Box>
        {removable && (
          <ConfirmButton
            label="Keluarkan"
            ariaLabel={`Keluarkan ${member.name}`}
            title={`Keluarkan ${member.name} dari ${ws.name}?`}
            pending={remove.isPending}
            focusAfter={heading}
            onConfirm={() => remove.mutate()}
          >
            {member.name} ({member.email}) kehilangan akses ke workspace ini dan dilepas dari semua card yang
            ditugaskan kepadanya.
          </ConfirmButton>
        )}
      </Group>
      <ErrorText error={remove.error} />
    </li>
  )
}

function Leave({ ws, userId }: { ws: WorkspaceDetail; userId: number }) {
  const client = useQueryClient()
  const navigate = useNavigate()
  const leave = useMutation({
    mutationFn: () => api<void>(`/api/workspaces/${ws.id}/members/${userId}`, { method: 'DELETE' }),
    onSuccess: async () => {
      await client.cancelQueries({ queryKey: ['workspaces'] })
      client.setQueryData<WorkspaceSummary[]>(['workspaces'], (old) => old?.filter((w) => w.id !== ws.id))
      navigate('/', { replace: true })
      client.removeQueries({ queryKey: ['workspace', ws.id] })
    },
    // 404 berarti sudah dikeluarkan: muat ulang supaya halaman menampilkan "Tidak ditemukan".
    onError: () => client.invalidateQueries({ queryKey: ['workspace', ws.id] }),
  })

  return (
    <Stack align="flex-start" gap="sm">
      <ConfirmButton
        label="Keluar dari workspace"
        title={`Keluar dari ${ws.name}?`}
        pending={leave.isPending}
        onConfirm={() => leave.mutate()}
      >
        Akses ke semua board di {ws.name} hilang dan card yang ditugaskan kepadamu dilepas. Untuk bergabung lagi
        perlu link undangan.
      </ConfirmButton>
      <ErrorText error={leave.error} />
    </Stack>
  )
}
