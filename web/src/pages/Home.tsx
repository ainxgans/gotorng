import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import type { FormEvent } from 'react'
import { Link } from 'react-router'
import { api, useMe } from '../api'
import type { WorkspaceSummary } from '../types'
import { Topbar } from '../ui'

export default function Home() {
  const client = useQueryClient()
  const { data: me } = useMe()
  const workspaces = useQuery({
    queryKey: ['workspaces'],
    queryFn: () => api<WorkspaceSummary[]>('/api/workspaces'),
  })
  const create = useMutation({
    mutationFn: (body: object) => api<WorkspaceSummary>('/api/workspaces', { method: 'POST', body }),
    onSuccess: () => client.invalidateQueries({ queryKey: ['workspaces'] }),
  })

  function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const form = e.currentTarget
    create.mutate(Object.fromEntries(new FormData(form)), { onSuccess: () => form.reset() })
  }

  return (
    <>
      <Topbar />
      <main className="page">
        <h1>Halo, {me?.name}</h1>
        {workspaces.isPending && <p className="muted">Memuat…</p>}
        {workspaces.isError && (
          <div className="alert" role="alert">
            <p>{workspaces.error.message}</p>
            <button className="btn" onClick={() => workspaces.refetch()}>Coba lagi</button>
          </div>
        )}
        {workspaces.data?.length === 0 && (
          <p>Belum ada workspace. Buat workspace pertama untuk mulai bekerja bersama tim.</p>
        )}
        {workspaces.data?.map((ws) => (
          <section key={ws.id} className="panel section" aria-labelledby={`ws-${ws.id}`}>
            <div className="row">
              <h2 id={`ws-${ws.id}`}>{ws.name}</h2>
              <Link to={`/w/${ws.id}`} aria-label={`Anggota dan pengaturan ${ws.name}`}>Anggota dan pengaturan</Link>
            </div>
            {ws.boards.length === 0 ? (
              <p className="muted">Belum ada board di workspace ini.</p>
            ) : (
              <ul className="boards">
                {ws.boards.map((board) => (
                  <li key={board.id}>
                    <Link to={`/b/${board.id}`}>{board.name}</Link>
                  </li>
                ))}
              </ul>
            )}
          </section>
        ))}
        <form className="panel section" onSubmit={onSubmit}>
          <label className="field">
            Nama workspace baru
            <input name="name" maxLength={100} required />
          </label>
          {create.isError && <p className="alert" role="alert">{create.error.message}</p>}
          <button className="btn btn-primary" disabled={create.isPending}>
            {create.isPending ? 'Memproses…' : 'Buat workspace'}
          </button>
        </form>
      </main>
    </>
  )
}
