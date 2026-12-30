import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useNavigate, useParams } from 'react-router'
import { api, ApiError, useMe } from '../api'
import type { Member, WorkspaceDetail, WorkspaceSummary } from '../types'
import { ConfirmButton, LoadError, Message, Topbar } from '../ui'

export default function Workspace() {
  const id = Number(useParams().id)
  const { data: me } = useMe()
  const query = useQuery({
    queryKey: ['workspace', id],
    queryFn: () => api<WorkspaceDetail>(`/api/workspaces/${id}`),
  })
  const ws = query.data

  // 404 didahulukan dari data lama: anggota yang dikeluarkan tidak boleh tetap melihat isinya.
  if (query.error instanceof ApiError && query.error.status === 404) return <Message title="Tidak ditemukan" />
  if (!ws) {
    if (query.isError) return <LoadError error={query.error} onRetry={() => query.refetch()} />
    return <p className="center muted">Memuat…</p>
  }

  return (
    <>
      <Topbar />
      <main className="page" key={ws.id}>
        <h1>{ws.name}</h1>
        {query.isError && <p className="alert" role="alert">{query.error.message}</p>}
        {ws.inviteToken && <InviteLink ws={ws} token={ws.inviteToken} />}
        <section className="panel section" aria-labelledby="members">
          <h2 id="members">Anggota</h2>
          <ul className="members">
            {ws.members.map((member) => (
              <MemberRow key={member.id} ws={ws} member={member} removable={ws.role === 'owner' && member.id !== me?.id} />
            ))}
          </ul>
        </section>
        {ws.role === 'member' && me && <Leave ws={ws} userId={me.id} />}
      </main>
    </>
  )
}

function InviteLink({ ws, token }: { ws: WorkspaceDetail; token: string }) {
  const client = useQueryClient()
  const link = `${location.origin}/undang/${token}`
  // Di HTTP selain localhost navigator.clipboard tidak ada; errornya jatuh ke copy.isError.
  const copy = useMutation({ mutationFn: async () => navigator.clipboard.writeText(link) })
  const rotate = useMutation({
    mutationFn: () => api<{ inviteToken: string }>(`/api/workspaces/${ws.id}/invite`, { method: 'POST' }),
    onSuccess: ({ inviteToken }) => {
      copy.reset()
      client.setQueryData<WorkspaceDetail>(['workspace', ws.id], (old) => old && { ...old, inviteToken })
      return client.invalidateQueries({ queryKey: ['workspace', ws.id] })
    },
  })

  return (
    <section className="panel section" aria-labelledby="invite">
      <h2 id="invite">Link undangan</h2>
      <label className="field">
        Siapa pun yang memegang link ini bisa bergabung
        <input readOnly value={link} onFocus={(e) => e.currentTarget.select()} />
      </label>
      <div className="actions">
        <button type="button" className="btn btn-primary" disabled={copy.isPending} onClick={() => copy.mutate()}>
          Salin link
        </button>
        <ConfirmButton
          label="Ganti link"
          title={`Ganti link undangan ${ws.name}?`}
          pending={rotate.isPending}
          onConfirm={() => rotate.mutate()}
        >
          Link yang lama berhenti berlaku. Orang yang belum bergabung perlu link baru.
        </ConfirmButton>
      </div>
      <p className="status" role="status">{copy.isSuccess && 'Link disalin.'}</p>
      {copy.isError && (
        <p className="alert" role="alert">Link tidak bisa disalin otomatis. Pilih teks link di atas lalu salin manual.</p>
      )}
      {rotate.isError && <p className="alert" role="alert">{rotate.error.message}</p>}
    </section>
  )
}

function MemberRow({ ws, member, removable }: { ws: WorkspaceDetail; member: Member; removable: boolean }) {
  const client = useQueryClient()
  const remove = useMutation({
    mutationFn: () => api<void>(`/api/workspaces/${ws.id}/members/${member.id}`, { method: 'DELETE' }),
    onSettled: () => client.invalidateQueries({ queryKey: ['workspace', ws.id] }),
  })

  return (
    <li>
      <div className="row">
        <div>
          <strong>{member.name}</strong>
          {member.role === 'owner' && <span className="tag">Owner</span>}
          <div className="muted">{member.email}</div>
        </div>
        {removable && (
          <ConfirmButton
            label="Keluarkan"
            ariaLabel={`Keluarkan ${member.name}`}
            title={`Keluarkan ${member.name} dari ${ws.name}?`}
            pending={remove.isPending}
            onConfirm={() => remove.mutate()}
          >
            {member.name} ({member.email}) kehilangan akses ke workspace ini dan dilepas dari semua card yang
            ditugaskan kepadanya.
          </ConfirmButton>
        )}
      </div>
      {remove.isError && <p className="alert" role="alert">{remove.error.message}</p>}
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
    <div className="section">
      <ConfirmButton
        label="Keluar dari workspace"
        title={`Keluar dari ${ws.name}?`}
        pending={leave.isPending}
        onConfirm={() => leave.mutate()}
      >
        Akses ke semua board di {ws.name} hilang dan card yang ditugaskan kepada Anda dilepas. Untuk bergabung lagi
        perlu link undangan.
      </ConfirmButton>
      {leave.isError && <p className="alert" role="alert">{leave.error.message}</p>}
    </div>
  )
}
