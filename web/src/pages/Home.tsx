import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useNavigate } from 'react-router'
import { api, useMe } from '../api'

export default function Home() {
  const client = useQueryClient()
  const navigate = useNavigate()
  const { data: me } = useMe()
  const logout = useMutation({
    mutationFn: () => api<void>('/api/logout', { method: 'POST' }),
    onSuccess: () => {
      client.clear()
      navigate('/masuk', { replace: true })
    },
  })

  return (
    <>
      <header className="topbar">
        <p className="brand">
          <img src="/favicon.svg" alt="" />
          gotong
        </p>
        <button className="btn" disabled={logout.isPending} onClick={() => logout.mutate()}>Keluar</button>
      </header>
      <main className="page">
        {logout.isError && <p className="alert" role="alert">{logout.error.message}</p>}
        <h1>Halo, {me?.name}</h1>
      </main>
    </>
  )
}
