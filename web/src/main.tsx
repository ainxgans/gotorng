import '@mantine/core/styles.css'
import '@fontsource-variable/instrument-sans'
import './styles.css'
import { MantineProvider } from '@mantine/core'
import { QueryClientProvider } from '@tanstack/react-query'
import { StrictMode, Suspense, type ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import { createBrowserRouter, createRoutesFromElements, Navigate, Outlet, Route, useLocation } from 'react-router'
import { RouterProvider } from 'react-router/dom'
import { makeQueryClient, useMe } from './api'
import { lazyPage } from './lazyPage'
import { theme } from './theme'
import { LoadError, Message, PageSkeleton, RouteBoundary } from './ui'

// Gagal mengambil berkas halaman ditandai supaya boundary membedakannya dari error biasa.
const Auth = lazyPage(() => import('./pages/Auth'))
const Board = lazyPage(() => import('./pages/Board'))
const Home = lazyPage(() => import('./pages/Home'))
const Mine = lazyPage(() => import('./pages/Mine'))
const Inbox = lazyPage(() => import('./pages/Inbox'))
const Shell = lazyPage(() => import('./Shell'))
const Invite = lazyPage(() => import('./pages/Invite'))
const Workspace = lazyPage(() => import('./pages/Workspace'))

function RequireAuth({ children }: { children: ReactNode }) {
  const me = useMe()
  const { pathname, search, hash } = useLocation()

  if (me.data === null) {
    return <Navigate to={`/masuk?next=${encodeURIComponent(pathname + search + hash)}`} replace />
  }
  if (me.data) return children
  if (!me.isError) return <PageSkeleton />
  return <main className="solo"><LoadError error={me.error} onRetry={() => me.refetch()} /></main>
}

function Root() {
  return (
    <RouteBoundary>
      <Suspense fallback={<PageSkeleton />}>
        <Outlet />
      </Suspense>
    </RouteBoundary>
  )
}

// Data router, supaya useBlocker bisa menahan navigasi saat ada tulisan yang belum disimpan.
const router = createBrowserRouter(createRoutesFromElements(
  <Route element={<Root />}>
    <Route path="/masuk" element={<Auth key="masuk" mode="masuk" />} />
    <Route path="/daftar" element={<Auth key="daftar" mode="daftar" />} />
    <Route element={<RequireAuth><Shell /></RequireAuth>}>
      <Route path="/" element={<Home />} />
      <Route path="/tugas" element={<Mine />} />
      <Route path="/notifikasi" element={<Inbox />} />
      <Route path="/w/:id" element={<Workspace />} />
      <Route path="/b/:id" element={<Board />}>
        <Route path="c/:cardId" element={null} />
      </Route>
    </Route>
    <Route path="/undang/:token" element={<RequireAuth><Invite /></RequireAuth>} />
    <Route path="*" element={<main><Message title="Tidak ditemukan" /></main>} />
  </Route>,
))

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <MantineProvider theme={theme} defaultColorScheme="light">
      <QueryClientProvider client={makeQueryClient()}>
        <RouterProvider router={router} />
      </QueryClientProvider>
    </MantineProvider>
  </StrictMode>,
)
