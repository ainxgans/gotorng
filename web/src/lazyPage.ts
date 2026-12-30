import { lazy, type ComponentType } from 'react'

export function lazyPage<T extends ComponentType<any>>(load: () => Promise<{ default: T }>) {
  return lazy(() => load().catch((cause) => {
    throw Object.assign(new Error('Halaman gagal dimuat.', { cause }), { name: 'ChunkError' })
  }))
}
