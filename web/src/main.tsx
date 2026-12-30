import '@mantine/core/styles.css'
import '@fontsource-variable/instrument-sans'
import './styles.css'
import { MantineProvider } from '@mantine/core'
import { QueryClientProvider } from '@tanstack/react-query'
import { lazy, StrictMode, Suspense, type ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import { BrowserRouter, Navigate, Route, Routes, useLocation } from 'react-router'
import { makeQueryClient, useMe } from './api'
import { theme } from './theme'
import { ChunkBoundary, LoadError, Message, PageSkeleton } from './ui'

const Auth = lazy(() => import('./pages/Auth'))
const Home = lazy(() => import('./pages/Home'))
const Shell = lazy(() => import('./Shell'))
const Invite = lazy(() => import('./pages/Invite'))
const Workspace = lazy(() => import('./pages/Workspace'))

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

const placeholder = <Message title="Halaman ini belum tersedia" />

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <MantineProvider theme={theme} defaultColorScheme="light">
      <QueryClientProvider client={makeQueryClient()}>
        <BrowserRouter>
          <ChunkBoundary>
            <Suspense fallback={<PageSkeleton />}>
              <Routes>
                <Route path="/masuk" element={<Auth key="masuk" mode="masuk" />} />
                <Route path="/daftar" element={<Auth key="daftar" mode="daftar" />} />
                <Route element={<RequireAuth><Shell /></RequireAuth>}>
                  <Route path="/" element={<Home />} />
                  <Route path="/w/:id" element={<Workspace />} />
                  <Route path="/b/:id" element={placeholder} />
                  <Route path="/b/:id/c/:cardId" element={placeholder} />
                </Route>
                <Route path="/undang/:token" element={<RequireAuth><Invite /></RequireAuth>} />
                <Route path="*" element={<main><Message title="Tidak ditemukan" /></main>} />
              </Routes>
            </Suspense>
          </ChunkBoundary>
        </BrowserRouter>
      </QueryClientProvider>
    </MantineProvider>
  </StrictMode>,
)
