import { describe, expect, it } from 'vitest'
import type { Card } from '../types'
import { discard, edit, isDirty, patchBody, rebase, settle, sync, type Drafts } from './cardDraft'

const card = (over: Partial<Card> = {}): Card => ({
  id: 1, boardId: 1, listId: 1, title: 'Judul', description: 'awal', priority: null, startDate: null, dueDate: null, coverId: null, archived: false, template: false, repeat: null, version: 1, ...over,
})
const sent = (drafts: Drafts, field: 'description' | 'priority') => ({ version: drafts[field]!.version, value: drafts[field]!.value })

describe('patchBody', () => {
  it('mengirim card lengkap, hanya field yang disimpan diambil dari draft', () => {
    let drafts = edit({}, card(), 'description', 'belum disimpan')
    drafts = edit(drafts, card(), 'title', 'juga belum')
    drafts = edit(drafts, card(), 'priority', 7)
    expect(patchBody(card(), drafts, 'priority')).toEqual({
      version: 1, title: 'Judul', description: 'awal', priority: 7, startDate: null, dueDate: null,
    })
  })

  it('memakai versi saat mulai mengedit, bukan versi terbaru', () => {
    const drafts = edit({}, card(), 'description', 'punyaku')
    expect(patchBody(card({ title: 'punya B', version: 2 }), drafts, 'description').version).toBe(1)
  })
})

describe('sync', () => {
  it('draft yang belum diubah mengikuti data server', () => {
    const drafts = edit({}, card(), 'description', 'awal')
    expect(sync(drafts, card({ description: 'dari B', version: 2 })).description).toEqual({ value: 'dari B', base: 'dari B', version: 2 })
  })

  it('draft yang sudah diubah tidak disentuh', () => {
    const drafts = edit({}, card(), 'description', 'punyaku')
    expect(sync(drafts, card({ description: 'dari B', version: 2 }))).toEqual(drafts)
  })

  it('data lama tidak memundurkan draft bersih', () => {
    const drafts = edit({}, card({ description: 'baru', version: 3 }), 'description', 'baru')
    expect(sync(drafts, card({ version: 2 }))).toEqual(drafts)
  })
})

describe('isDirty', () => {
  it('hanya kalau nilainya berbeda dari saat mulai mengedit', () => {
    expect(isDirty({})).toBe(false)
    expect(isDirty(edit({}, card(), 'title', 'Judul'))).toBe(false)
    expect(isDirty(edit({}, card(), 'title', 'Lain'))).toBe(true)
  })
})

describe('settle', () => {
  it('menyimpan prioritas tidak membuat draft deskripsi konflik dengan diri sendiri', () => {
    let drafts = edit({}, card(), 'description', 'sedang ditulis')
    drafts = edit(drafts, card(), 'priority', 7)
    drafts = settle(drafts, 'priority', sent(drafts, 'priority'), card({ priority: 7, version: 2 }))
    expect(drafts.priority).toBeUndefined()
    expect(drafts.description).toEqual({ value: 'sedang ditulis', base: 'awal', version: 2 })
  })

  it('draft yang tertinggal dari perubahan orang lain tetap di versi lamanya', () => {
    let drafts = edit({}, card(), 'description', 'punyaku')
    const fromB = card({ title: 'punya B', version: 2 })
    drafts = edit(drafts, fromB, 'priority', 7)
    drafts = settle(drafts, 'priority', sent(drafts, 'priority'), card({ title: 'punya B', priority: 7, version: 3 }))
    expect(drafts.description!.version).toBe(1)
  })

  it('ketikan setelah request dikirim tetap jadi draft di atas versi baru', () => {
    let drafts = edit({}, card(), 'description', 'satu')
    const request = sent(drafts, 'description')
    drafts = edit(drafts, card(), 'description', 'satu dua')
    drafts = settle(drafts, 'description', request, card({ description: 'satu', version: 2 }))
    expect(drafts.description).toEqual({ value: 'satu dua', base: 'satu', version: 2 })
  })

  it('kembali ke nilai awal saat request berjalan tetap dianggap perubahan', () => {
    let drafts = edit({}, card(), 'priority', 7)
    const request = sent(drafts, 'priority')
    drafts = edit(drafts, card(), 'priority', null)
    expect(isDirty(drafts)).toBe(false)
    drafts = settle(drafts, 'priority', request, card({ priority: 7, version: 2 }))
    expect(isDirty(drafts)).toBe(true)
  })
})

describe('rebase dan discard', () => {
  it('"Simpan versi saya" mempertahankan perubahan orang lain di field yang tidak disentuh', () => {
    let drafts = edit({}, card(), 'description', 'punyaku')
    const latest = card({ title: 'punya B', description: 'dari B', priority: 3, version: 2 })
    drafts = rebase(drafts, latest, 'description')
    expect(patchBody(latest, drafts, 'description')).toEqual({
      version: 2, title: 'punya B', description: 'punyaku', priority: 3, startDate: null, dueDate: null,
    })
  })

  it('discard membuang satu field saja', () => {
    let drafts = edit({}, card(), 'title', 'a')
    drafts = edit(drafts, card(), 'description', 'b')
    expect(Object.keys(discard(drafts, 'title'))).toEqual(['description'])
  })
})
