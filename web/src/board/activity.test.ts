import { describe, expect, it } from 'vitest'
import { activityText, formatWhen } from './activity'

describe('activityText', () => {
  it('satu kalimat untuk tiap kind dari backend', () => {
    expect(activityText('card_created', { title: 'x' })).toBe('Card dibuat')
    expect(activityText('card_created', { title: 'x', via: 'template' })).toBe('Card dibuat dari template')
    expect(activityText('card_updated', { fields: ['dueDate'] })).toBe('Deadline diubah')
    expect(activityText('card_updated', { fields: ['title', 'description', 'assigneeId'] })).toBe('Judul, deskripsi, dan penanggung jawab diubah')
    expect(activityText('card_moved', { from: 'Antre', to: 'Selesai' })).toBe('Dipindah dari Antre ke Selesai')
    expect(activityText('comment_added', null)).toBe('Komentar ditambahkan')
    expect(activityText('file_added', { name: 'a.png' })).toBe('File a.png ditambahkan')
  })
})

describe('formatWhen', () => {
  const now = new Date(2026, 11, 31, 10, 0)
  it('hari ini, kemarin, tanggal, dan tahun lain', () => {
    expect(formatWhen(new Date(2026, 11, 31, 8, 12).toISOString(), now)).toBe('Hari ini, 08.12')
    expect(formatWhen(new Date(2026, 11, 30, 16, 20).toISOString(), now)).toBe('Kemarin, 16.20')
    expect(formatWhen(new Date(2026, 11, 28, 10, 41).toISOString(), now)).toBe('28 Desember, 10.41')
    expect(formatWhen(new Date(2025, 0, 2, 20, 15).toISOString(), now)).toBe('2 Januari 2025, 20.15')
  })
})
