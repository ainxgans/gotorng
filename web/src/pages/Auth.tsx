import { useMutation, useQueryClient } from '@tanstack/react-query'
import type { FormEvent } from 'react'
import { Link, Navigate, useLocation, useSearchParams } from 'react-router'
import { api, safeNext, useMe } from '../api'
import type { User } from '../types'

export default function Auth({ mode }: { mode: 'masuk' | 'daftar' }) {
  const register = mode === 'daftar'
  const client = useQueryClient()
  const me = useMe()
  const { search } = useLocation()
  const [params] = useSearchParams()
  const submit = useMutation({
    mutationFn: (body: object) => api<User>(register ? '/api/register' : '/api/login', { method: 'POST', body }),
    onSuccess: async (user) => {
      await client.cancelQueries()
      client.removeQueries({ predicate: (q) => q.queryKey[0] !== 'me' })
      client.setQueryData(['me'], user)
    },
  })

  if (me.data) return <Navigate to={safeNext(params.get('next'))} replace />
  if (!me.isFetched) return <p className="center muted">Memuat…</p>

  function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    submit.mutate(Object.fromEntries(new FormData(e.currentTarget)))
  }

  return (
    <main className="auth">
      <p className="brand brand-large">
        <img src="/favicon.svg" alt="" />
        gotong
      </p>
      <p className="muted">Kerja tim, dipikul bersama.</p>
      <div className="panel carried">
        <h1>{register ? 'Buat akun' : 'Masuk'}</h1>
        <form onSubmit={onSubmit}>
          {register && (
            <label className="field">
              Nama
              <input name="name" autoComplete="name" maxLength={100} required />
            </label>
          )}
          <label className="field">
            Email
            <input name="email" type="email" autoComplete="email" required />
          </label>
          <label className="field">
            Password
            <input
              name="password"
              type="password"
              autoComplete={register ? 'new-password' : 'current-password'}
              minLength={register ? 8 : undefined}
              aria-describedby={register ? 'password-hint' : undefined}
              required
            />
          </label>
          {register && <p id="password-hint" className="hint">Minimal 8 karakter.</p>}
          {submit.isError && <p className="alert" role="alert">{submit.error.message}</p>}
          <button className="btn btn-primary" disabled={submit.isPending}>
            {submit.isPending ? 'Memproses…' : register ? 'Daftar' : 'Masuk'}
          </button>
        </form>
      </div>
      <p>
        {register ? 'Sudah punya akun? ' : 'Belum punya akun? '}
        <Link to={{ pathname: register ? '/masuk' : '/daftar', search }}>{register ? 'Masuk' : 'Daftar'}</Link>
      </p>
    </main>
  )
}
