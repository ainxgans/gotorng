import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useId, useRef, type ReactNode } from 'react'
import { Link, useNavigate } from 'react-router'
import { api } from './api'

export function Topbar() {
  const client = useQueryClient()
  const navigate = useNavigate()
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
        <Link to="/" className="brand">
          <img src="/favicon.svg" alt="" />
          gotong
        </Link>
        <button className="btn" disabled={logout.isPending} onClick={() => logout.mutate()}>Keluar</button>
      </header>
      {logout.isError && <p className="alert" role="alert">{logout.error.message}</p>}
    </>
  )
}

export function Message({ title }: { title: string }) {
  return (
    <main className="center">
      <h1>{title}</h1>
      <Link to="/">Kembali ke beranda</Link>
    </main>
  )
}

export function LoadError({ error, onRetry }: { error: Error; onRetry: () => void }) {
  return (
    <main className="center">
      <p className="alert" role="alert">{error.message}</p>
      <button className="btn" onClick={onRetry}>Coba lagi</button>
    </main>
  )
}

// <dialog> bawaan sudah menangani Escape, perangkap fokus, dan mengembalikan fokus ke tombol.
export function ConfirmButton(props: {
  label: string
  ariaLabel?: string
  title: string
  children: ReactNode
  pending: boolean
  onConfirm: () => void
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const id = useId()

  return (
    <>
      <button
        type="button"
        className="btn"
        aria-label={props.ariaLabel}
        disabled={props.pending}
        onClick={() => dialog.current?.showModal()}
      >
        {props.pending ? 'Memproses…' : props.label}
      </button>
      <dialog ref={dialog} className="dialog" aria-labelledby={`${id}t`} aria-describedby={`${id}d`}>
        <h2 id={`${id}t`}>{props.title}</h2>
        <p id={`${id}d`}>{props.children}</p>
        <div className="actions">
          <button type="button" className="btn" onClick={() => dialog.current?.close()}>Batal</button>
          <button
            type="button"
            className="btn btn-danger"
            onClick={() => {
              dialog.current?.close()
              props.onConfirm()
            }}
          >
            {props.label}
          </button>
        </div>
      </dialog>
    </>
  )
}
