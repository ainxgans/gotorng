import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Link, useNavigate, useParams } from 'react-router'
import { api, ApiError } from '../api'
import type { Invite as InviteInfo } from '../types'
import { LoadError, Message, Topbar } from '../ui'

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
    return <Message title="Link undangan ini sudah tidak berlaku. Minta link baru ke owner workspace." />
  }
  const info = invite.data
  if (!info) {
    if (invite.isError) return <LoadError error={invite.error} onRetry={() => invite.refetch()} />
    return <p className="center muted">Memuat…</p>
  }

  return (
    <>
      <Topbar />
      <main className="center">
        <div className="panel carried">
          {info.alreadyMember ? (
            <>
              <h1>{info.workspaceName}</h1>
              <p>Anda sudah menjadi anggota workspace ini.</p>
              <Link to={`/w/${info.workspaceId}`}>Buka workspace</Link>
            </>
          ) : (
            <>
              <h1>Gabung ke {info.workspaceName}?</h1>
              {join.isError && <p className="alert" role="alert">{join.error.message}</p>}
              <button className="btn btn-primary" disabled={join.isPending} onClick={() => join.mutate()}>
                {join.isPending ? 'Memproses…' : 'Gabung'}
              </button>
            </>
          )}
        </div>
      </main>
    </>
  )
}
