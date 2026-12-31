import { Button, Paper, Skeleton, Stack, Text, Title, VisuallyHidden } from '@mantine/core'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import type { ReactNode } from 'react'
import { Link, useNavigate, useParams } from 'react-router'
import { api, ApiError, useLogout, useMe } from '../api'
import type { Invite as InviteInfo } from '../types'
import { BusyButton, ErrorText, LoadError, Logo, Message } from '../ui'

const isDead = (error: Error | null) => error instanceof ApiError && error.status === 404

export default function Invite() {
  const { token = '' } = useParams()
  const client = useQueryClient()
  const navigate = useNavigate()
  const path = `/api/invites/${encodeURIComponent(token)}`
  // gcTime 0 supaya status keanggotaan lama tidak tampil saat link dibuka lagi.
  const invite = useQuery({ queryKey: ['invite', token], queryFn: () => api<InviteInfo>(path), gcTime: 0 })
  const join = useMutation({
    mutationFn: () => api<{ workspaceId: number }>(path, { method: 'POST' }),
    onSuccess: ({ workspaceId }) => {
      void client.invalidateQueries({ queryKey: ['workspaces'] })
      client.removeQueries({ queryKey: ['workspace', workspaceId] })
      navigate(`/w/${workspaceId}`)
    },
  })

  if (isDead(invite.error) || isDead(join.error)) {
    return <Centered><Message title="Link undangan ini sudah tidak berlaku. Minta link baru ke owner workspace." /></Centered>
  }
  const info = invite.data

  return (
    <Centered>
      {invite.isError && <LoadError error={invite.error} onRetry={() => invite.refetch()} />}
      {!info && !invite.isError && (
        <div aria-busy="true">
          <VisuallyHidden>Memuat…</VisuallyHidden>
          <Skeleton height={150} />
        </div>
      )}
      {info && (
        <Paper withBorder p="xl">
          <Stack>
            {info.alreadyMember ? (
              <>
                <Title order={1} size="h3">{info.workspaceName}</Title>
                <Text c="dimmed">Kamu sudah menjadi anggota workspace ini.</Text>
                <Button component={Link} to={`/w/${info.workspaceId}`}>Buka workspace</Button>
              </>
            ) : (
              <>
                <Title order={1} size="h3">Gabung ke {info.workspaceName}?</Title>
                <Text c="dimmed">Kamu akan bisa melihat dan mengerjakan semua board di workspace ini.</Text>
                <ErrorText error={join.error} />
                <BusyButton size="md" busy={join.isPending} onClick={() => join.mutate()}>Gabung</BusyButton>
              </>
            )}
          </Stack>
        </Paper>
      )}
      <Account />
    </Centered>
  )
}

function Centered({ children }: { children: ReactNode }) {
  return (
    <Stack component="main" maw={440} mx="auto" px="md" py={48} gap="lg">
      <Link to="/" className="brand"><Logo /></Link>
      <div>{children}</div>
    </Stack>
  )
}

function Account() {
  const { data: me } = useMe()
  const logout = useLogout()
  if (!me) return null
  return (
    <Stack gap="xs" align="center" mt="lg">
      <Text size="sm" c="dimmed">Masuk sebagai {me.email}</Text>
      <BusyButton size="compact-sm" variant="subtle" busy={logout.isPending} onClick={() => logout.mutate()}>Keluar</BusyButton>
      <ErrorText error={logout.error} />
    </Stack>
  )
}
