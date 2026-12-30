import '@mantine/core/styles.css'
import '@fontsource-variable/instrument-sans'
import './styles.css'
import { MantineProvider } from '@mantine/core'
import { QueryClientProvider } from '@tanstack/react-query'
import { lazy, StrictMode, Suspense, type ComponentType, type ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import { BrowserRouter, Navigate, Route, Routes, useLocation } from 'react-router'
import { makeQueryClient, useMe } from './api'
import { theme } from './theme'
import { LoadError, Message, PageSkeleton, RouteBoundary } from './ui'

// Gagal mengambil berkas halaman ditandai supaya boundary membedakannya dari error biasa.
function lazyPage<T extends ComponentType<any>>(load: () => Promise<{ default: T }>) {
  return lazy(() => load().catch((cause) => {
    throw Object.assign(new Error('Halaman gagal dimuat.', { cause }), { name: 'ChunkError' })
  }))
}

const Auth = lazyPage(() => import('./pages/Auth'))
const Board = lazyPage(() => import('./pages/Board'))
const Home = lazyPage(() => import('./pages/Home'))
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

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <MantineProvider theme={theme} defaultColorScheme="light">
      <QueryClientProvider client={makeQueryClient()}>
        <BrowserRouter>
          <RouteBoundary>
            <Suspense fallback={<PageSkeleton />}>
              <Routes>
                <Route path="/masuk" element={<Auth key="masuk" mode="masuk" />} />
                <Route path="/daftar" element={<Auth key="daftar" mode="daftar" />} />
                <Route element={<RequireAuth><Shell /></RequireAuth>}>
                  <Route path="/" element={<Home />} />
                  <Route path="/w/:id" element={<Workspace />} />
                  <Route path="/b/:id" element={<Board />} />
                  <Route path="/b/:id/c/:cardId" element={<Board />} />
                </Route>
                <Route path="/undang/:token" element={<RequireAuth><Invite /></RequireAuth>} />
                <Route path="*" element={<main><Message title="Tidak ditemukan" /></main>} />
              </Routes>
            </Suspense>
          </RouteBoundary>
        </BrowserRouter>
      </QueryClientProvider>
    </MantineProvider>
  </StrictMode>,
)
