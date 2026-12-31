import type { Activity } from '../types'

const fieldNames: Record<string, string> = { title: 'judul', description: 'deskripsi', assigneeId: 'penanggung jawab', priority: 'prioritas', startDate: 'tanggal mulai', dueDate: 'deadline', repeat: 'pengulangan' }
const createdVia: Record<string, string> = { repeat: 'Card dibuat otomatis dari card berulang', template: 'Card dibuat dari template', card: 'Template dibuat dari card' }
const list = new Intl.ListFormat('id-ID', { type: 'conjunction' })

export function activityText(kind: string, data: Activity['data']): string {
  switch (kind) {
    case 'card_created':
      return (data?.via && createdVia[data.via]) || 'Card dibuat'
    case 'card_updated': {
      const text = list.format((data?.fields ?? []).map((f) => fieldNames[f] ?? f))
      return text ? `${text[0].toUpperCase()}${text.slice(1)} diubah` : 'Card diubah'
    }
    case 'card_moved':
      return `Dipindah dari ${data?.from} ke ${data?.to}`
    case 'card_archived':
      return 'Card diarsipkan'
    case 'card_restored':
      return 'Card dikembalikan dari arsip'
    case 'comment_added':
      return 'Komentar ditambahkan'
    case 'assignee_added':
      return `${data?.name} jadi penanggung jawab`
    case 'assignee_removed':
      return `${data?.name} dilepas dari penanggung jawab`
    case 'label_added':
      return `Label ${data?.name} dipasang`
    case 'label_removed':
      return `Label ${data?.name} dilepas`
    case 'check_done':
      return `${data?.name} dicentang`
    case 'file_added':
      return `File ${data?.name} ditambahkan`
    case 'file_removed':
      return `File ${data?.name} dihapus`
    default:
      return 'Card diubah'
  }
}

const day = (date: Date) => date.toDateString()
const clock = new Intl.DateTimeFormat('id-ID', { hour: '2-digit', minute: '2-digit' })
const sameYear = new Intl.DateTimeFormat('id-ID', { day: 'numeric', month: 'long' })
const otherYear = new Intl.DateTimeFormat('id-ID', { day: 'numeric', month: 'long', year: 'numeric' })

export function formatWhen(iso: string, now = new Date()): string {
  const at = new Date(iso)
  const yesterday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1)
  const date =
    day(at) === day(now) ? 'Hari ini'
    : day(at) === day(yesterday) ? 'Kemarin'
    : (at.getFullYear() === now.getFullYear() ? sameYear : otherYear).format(at)
  return `${date}, ${clock.format(at)}`
}
