import { QueryClientProvider } from '@tanstack/react-query'
import { StrictMode, type ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import { BrowserRouter, Link, Navigate, Route, Routes, useLocation } from 'react-router'
import { makeQueryClient, useMe } from './api'
import Auth from './pages/Auth'
import Home from './pages/Home'
import './styles.css'

function RequireAuth({ children }: { children: ReactNode }) {
  const me = useMe()
  const { pathname, search, hash } = useLocation()

  if (me.data === null) {
    return <Navigate to={`/masuk?next=${encodeURIComponent(pathname + search + hash)}`} replace />
  }
  if (me.data) return children
  if (!me.isError) return <p className="center muted">Memuat…</p>
  return (
    <main className="center">
      <p className="alert" role="alert">{me.error.message}</p>
      <button className="btn" disabled={me.isFetching} onClick={() => me.refetch()}>Coba lagi</button>
    </main>
  )
}

function Message({ title }: { title: string }) {
  return (
    <main className="center">
      <h1>{title}</h1>
      <Link to="/">Kembali ke beranda</Link>
    </main>
  )
}

const placeholder = <RequireAuth><Message title="Halaman ini belum tersedia" /></RequireAuth>

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <QueryClientProvider client={makeQueryClient()}>
      <BrowserRouter>
        <Routes>
          <Route path="/masuk" element={<Auth key="masuk" mode="masuk" />} />
          <Route path="/daftar" element={<Auth key="daftar" mode="daftar" />} />
          <Route path="/" element={<RequireAuth><Home /></RequireAuth>} />
          <Route path="/w/:id" element={placeholder} />
          <Route path="/undang/:token" element={placeholder} />
          <Route path="/b/:id" element={placeholder} />
          <Route path="/b/:id/c/:cardId" element={placeholder} />
          <Route path="*" element={<Message title="Tidak ditemukan" />} />
        </Routes>
      </BrowserRouter>
    </QueryClientProvider>
  </StrictMode>,
)
