import { describe, expect, it } from 'vitest'
import { dueLabel } from './due'

describe('dueLabel', () => {
  it('menghitung hari terlambat, termasuk lintas tahun dan bulan kabisat', () => {
    expect(dueLabel('2026-12-30', '2026-12-31')).toEqual({ text: 'Terlambat 1 hari', tone: 'late' })
    expect(dueLabel('2026-12-31', '2027-01-02')).toEqual({ text: 'Terlambat 2 hari', tone: 'late' })
    expect(dueLabel('2028-02-28', '2028-03-01')).toEqual({ text: 'Terlambat 2 hari', tone: 'late' })
  })

  it('tidak meleset di sekitar pergantian jam musim panas', () => {
    expect(dueLabel('2026-03-28', '2026-03-30').text).toBe('Terlambat 2 hari')
  })

  it('menandai hari ini', () => {
    expect(dueLabel('2026-12-31', '2026-12-31')).toEqual({ text: 'Hari ini', tone: 'today' })
  })

  it('menulis tanggal yang akan datang, dengan tahun kalau berbeda dan masih jauh', () => {
    expect(dueLabel('2027-01-02', '2027-01-01')).toEqual({ text: 'Sab, 2 Jan', tone: 'normal' })
    expect(dueLabel('2027-01-02', '2026-12-31')).toEqual({ text: 'Sab, 2 Jan', tone: 'normal' })
    expect(dueLabel('2027-10-02', '2026-12-31')).toEqual({ text: 'Sab, 2 Okt 2027', tone: 'normal' })
  })
})
