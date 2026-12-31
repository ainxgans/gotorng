import type { BoardCard, Label, Repeat } from '../types'

export const priorities = [
  { value: 1, label: 'Rendah', color: 'gray' },
  { value: 2, label: 'Sedang', color: 'blue' },
  { value: 3, label: 'Tinggi', color: 'orange' },
  { value: 4, label: 'Mendesak', color: 'red' },
]

export const priorityOf = (value: number | null) => priorities.find((p) => p.value === value)

export const repeats: { value: Repeat; label: string }[] = [
  { value: 'daily', label: 'Harian' }, { value: 'weekly', label: 'Mingguan' }, { value: 'monthly', label: 'Bulanan' },
]

// Sama dengan labelColors di backend.
export const labelColors: { value: Label['color']; label: string }[] = [
  { value: 'red', label: 'Merah' }, { value: 'orange', label: 'Oranye' }, { value: 'yellow', label: 'Kuning' },
  { value: 'green', label: 'Hijau' }, { value: 'cyan', label: 'Toska' }, { value: 'blue', label: 'Biru' },
  { value: 'grape', label: 'Ungu' }, { value: 'pink', label: 'Merah muda' }, { value: 'gray', label: 'Abu-abu' },
]

const shownImages = ['image/png', 'image/jpeg', 'image/gif', 'image/webp']
export const isImage = (mime: string) => shownImages.includes(mime)
export const isVideo = (mime: string) => mime === 'video/mp4' || mime === 'video/webm'
export const isAudio = (mime: string) => mime === 'audio/mpeg' || mime === 'audio/wave' || mime === 'application/ogg'

const number = new Intl.NumberFormat('id-ID', { maximumFractionDigits: 1 })
export function fileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  return bytes < 1024 * 1024 ? `${number.format(bytes / 1024)} KB` : `${number.format(bytes / 1024 / 1024)} MB`
}

export type Picked = { labels: number[]; priorities: number[] }
export const nothing: Picked = { labels: [], priorities: [] }

/** Salah satu label dan salah satu prioritas yang dipilih; kelompok yang kosong tidak menyaring. */
export const matches = (card: Pick<BoardCard, 'labelIds' | 'priority'>, picked: Picked) =>
  (picked.labels.length === 0 || card.labelIds.some((id) => picked.labels.includes(id))) &&
  (picked.priorities.length === 0 || (card.priority !== null && picked.priorities.includes(card.priority)))
