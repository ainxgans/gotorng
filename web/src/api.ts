import { MutationCache, QueryCache, QueryClient, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useNavigate } from 'react-router'
import type { User, WorkspaceSummary } from './types'

export class ApiError extends Error {
  status: number // 0 berarti server tidak terjangkau
  data: any

  constructor(status: number, message: string, data?: unknown) {
    super(message)
    this.name = 'ApiError'
    this.status = status
    this.data = data
  }
}

export async function api<T>(path: string, init: { method?: string; body?: unknown } = {}): Promise<T> {
  const { method = 'GET', body } = init
  let res: Response
  try {
    res = await fetch(path, {
      method,
      // File dikirim apa adanya, sisanya JSON.
      headers: body === undefined || body instanceof Blob ? undefined : { 'Content-Type': 'application/json' },
      body: body instanceof Blob ? body : JSON.stringify(body),
    })
  } catch {
    throw new ApiError(0, 'Tidak bisa menghubungi server. Periksa koneksi lalu coba lagi.')
  }
  if (res.status === 204) return undefined as T
  let data: any
  try {
    data = await res.json()
  } catch {
    throw new ApiError(res.status, 'Server mengirim balasan yang tidak dikenali. Coba lagi sebentar lagi.')
  }
  if (!res.ok) throw new ApiError(res.status, data?.error ?? 'Terjadi kesalahan di server', data)
  return data
}

// Diuji dengan parser URL karena "/\evil.com" dan "/<tab>/evil.com" juga keluar origin.
export function safeNext(value: string | null): string {
  const origin = 'http://gotong.invalid'
  return value?.startsWith('/') && new URL(value, origin).origin === origin ? value : '/'
}

// Penjaga mengembalikan true kalau pengguna harus diperingatkan dulu sebelum dikeluarkan.
let sessionGuard: (() => boolean) | undefined

export function guardSession(guard: () => boolean) {
  sessionGuard = guard
  return () => {
    if (sessionGuard === guard) sessionGuard = undefined
  }
}

export const endSession = (client: QueryClient) => client.setQueryData(['me'], null)

const expired = (error: unknown) => error instanceof ApiError && error.status === 401

// 401 dari mana pun membuat RequireAuth mengarahkan ke /masuk.
export function reportError(client: QueryClient, error: unknown) {
  if (expired(error) && !sessionGuard?.()) endSession(client)
}

export function makeQueryClient(): QueryClient {
  const onError = (error: Error) => reportError(client, error)
  const client: QueryClient = new QueryClient({
    queryCache: new QueryCache({ onError }),
    mutationCache: new MutationCache({ onError }),
    defaultOptions: {
      queries: {
        networkMode: 'always',
        retry: (count, error) => count < 2 && !(error instanceof ApiError && error.status >= 400 && error.status < 500),
      },
      mutations: { networkMode: 'always' },
    },
  })
  return client
}

// data: undefined = belum tahu, null = belum login.
export function useMe() {
  return useQuery({
    queryKey: ['me'],
    queryFn: () =>
      api<User>('/api/me').catch((error) => {
        // Saat ditahan, data lama dipertahankan supaya halaman tidak hilang.
        if (expired(error) && !sessionGuard?.()) return null
        throw error
      }),
  })
}

// Locale sv-SE memformat tanggal lokal sebagai YYYY-MM-DD.
export const localToday = () => new Date().toLocaleDateString('sv-SE')

export function useWorkspaces() {
  return useQuery({
    queryKey: ['workspaces'],
    queryFn: () => api<WorkspaceSummary[]>(`/api/workspaces?today=${localToday()}`),
  })
}

export function useLogout() {
  const client = useQueryClient()
  const navigate = useNavigate()
  return useMutation({
    mutationFn: () => api<void>('/api/logout', { method: 'POST' }),
    onSuccess: () => {
      client.clear()
      navigate('/masuk', { replace: true })
    },
  })
}
