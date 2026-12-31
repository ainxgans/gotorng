import { describe, expect, it } from 'vitest'
import type { Card } from '../types'
import { edit, rebase } from './cardDraft'
import {
  begin, closeStep, commitTitle, dropField, emptyState, end, holdsText, onConflict, onDeleted, onFailure, onSaved,
  saveStep, viewDrafts, type FlowState,
} from './cardFlow'

const card = (over: Partial<Card> = {}): Card => ({
  id: 1, boardId: 1, listId: 1, title: 'Judul', description: 'awal', priority: null, startDate: null, dueDate: null, coverId: null, archived: false, template: false, repeat: null, version: 1, ...over,
})
const renamed = card({ title: 'punya B', version: 2 })
const state = (over: Partial<FlowState> = {}): FlowState => ({ ...emptyState, ...over })
const titled = (value: string) => state({ drafts: edit({}, card(), 'title', value) })
const apply = (s: FlowState, change: Partial<FlowState>): FlowState => ({ ...s, ...change })

describe('commitTitle (blur)', () => {
  it('draft yang sama dengan awalnya dibuang, tidak menimpa judul orang lain', () => {
    const result = commitTitle(titled('Judul'))
    expect(result.send).toBe(false)
    expect(result.drafts.title).toBeUndefined()
  })

  it('hanya spasi tambahan juga bukan perubahan', () => {
    expect(commitTitle(titled('Judul  ')).drafts.title).toBeUndefined()
  })

  it('judul kosong kembali ke judul server', () => {
    expect(commitTitle(titled('  ')).drafts.title).toBeUndefined()
  })

  it('judul baru dikirim, dengan versi saat mulai mengetik', () => {
    const result = commitTitle(titled(' Baru '))
    expect(result.send).toBe(true)
    expect(result.drafts.title).toEqual({ value: 'Baru', base: 'Judul', version: 1 })
  })

  it('kembali ke awal saat simpanan judul masih berjalan tetap diantrekan', () => {
    const result = commitTitle(apply(titled('Judul'), { pending: { title: 1 } }))
    expect(result.send).toBe(true)
    expect(result.drafts.title).toBeDefined()
  })

  it('tidak mengirim apa pun selama konflik', () => {
    expect(commitTitle(apply(titled('Baru'), { conflicts: ['title'] })).send).toBe(false)
  })
})

describe('mengubah komentar', () => {
  it('hanya ketikan yang berbeda yang menahan penutupan', () => {
    expect(closeStep(state({ edit: { id: 1, base: 'a', value: 'a' } }))).toBe('proceed')
    const typing = state({ edit: { id: 1, base: 'a', value: 'b' } })
    expect(holdsText(typing)).toBe(true)
    expect(closeStep(typing)).toBe('ask')
    expect(closeStep(apply(typing, onFailure(typing, 'edit', 'putus')))).toBe('stay')
  })
})

describe('viewDrafts', () => {
  const clean = state({ drafts: edit({}, card(), 'description', 'awal') })
  const server = card({ description: 'dari B', version: 2 })

  it('draft bersih mengikuti server', () => {
    expect(viewDrafts(clean, server).description!.value).toBe('dari B')
  })

  it('tidak mengganti field yang sedang konflik atau sedang disimpan', () => {
    expect(viewDrafts(apply(clean, { conflicts: ['description'] }), server).description!.value).toBe('awal')
    expect(viewDrafts(apply(clean, { pending: { description: 1 } }), server).description!.value).toBe('awal')
  })
})

describe('saveStep', () => {
  it('kirim kalau berubah, buang kalau tidak, lewati kalau konflik atau card sudah hilang', () => {
    expect(saveStep(titled('Baru'), 'title')).toBe('send')
    expect(saveStep(titled('Judul'), 'title')).toBe('drop')
    expect(saveStep(state(), 'title')).toBe('skip')
    expect(saveStep(apply(titled('Baru'), { conflicts: ['title'] }), 'title')).toBe('skip')
    expect(saveStep(apply(titled('Baru'), { deleted: true }), 'title')).toBe('skip')
    expect(saveStep(apply(titled('Baru'), { left: true }), 'title')).toBe('skip')
  })
})

describe('hasil simpan', () => {
  const writing = state({ drafts: edit({}, card(), 'description', 'punyaku') })
  const sent = writing.drafts.description!

  it('sukses membuang draft', () => {
    const next = apply(writing, onSaved(writing, 'description', sent, card({ description: 'punyaku', version: 2 })))
    expect(next.drafts).toEqual({})
    expect(next.failed).toBe(false)
  })

  it('409 mencatat konflik satu kali dan menahan penutupan', () => {
    let next = apply(writing, onConflict(writing, 'description', sent, renamed))
    next = apply(next, onConflict(next, 'description', sent, renamed))
    expect(next.conflicts).toEqual(['description'])
    expect(next.drafts).toEqual(writing.drafts)
    expect(next.failed).toBe(true)
  })

  it('409 setelah "Batal" tidak meninggalkan konflik basi', () => {
    const cancelled = apply(writing, dropField(writing, 'description'))
    expect(apply(cancelled, onConflict(cancelled, 'description', sent, renamed)).conflicts).toEqual([])
  })

  it('409 dengan nilai yang sudah sama membuang draft', () => {
    const next = apply(writing, onConflict(writing, 'description', sent, card({ description: 'punyaku', version: 2 })))
    expect(next.drafts).toEqual({})
    expect(next.conflicts).toEqual([])
  })

  it('409 tidak membuang ketikan yang dibuat setelah request dikirim', () => {
    const typed = apply(writing, { drafts: edit(writing.drafts, card(), 'description', 'punyaku lagi') })
    const next = apply(typed, onConflict(typed, 'description', sent, card({ description: 'punyaku', version: 2 })))
    expect(next.drafts.description!.value).toBe('punyaku lagi')
    expect(next.conflicts).toEqual(['description'])
  })

  it('404 menandai card terhapus, tulisan tetap ada', () => {
    const next = apply(writing, onDeleted())
    expect(next.deleted).toBe(true)
    expect(next.drafts).toEqual(writing.drafts)
  })

  it('gagal lain: teks dipertahankan, pilihan dikembalikan, keduanya menahan penutupan', () => {
    const text = apply(writing, onFailure(writing, 'description', 'putus'))
    expect(text.drafts).toEqual(writing.drafts)
    expect(text.errors.description).toBe('putus')
    const picked = state({ drafts: edit({}, card(), 'priority', 7) })
    const choice = apply(picked, onFailure(picked, 'priority', 'putus'))
    expect(choice.drafts).toEqual({})
    expect(choice.errors.priority).toBe('putus')
    expect(choice.failed).toBe(true)
  })

  it('"Simpan versi saya" setelah konflik bisa dikirim lagi', () => {
    let next = apply(writing, onConflict(writing, 'description', sent, renamed))
    next = apply(next, { drafts: rebase(next.drafts, renamed, 'description'), conflicts: [] })
    expect(saveStep(next, 'description')).toBe('send')
  })
})

describe('closeStep', () => {
  it('menunggu selama ada yang dikirim, lalu pergi kalau tidak ada sisa', () => {
    const saving = apply(titled('Baru'), begin(titled('Baru'), 'title'))
    expect(closeStep(saving)).toBe('saving')
    const done = apply(saving, end(saving, 'title'))
    expect(closeStep(apply(done, dropField(done, 'title')))).toBe('proceed')
  })

  it('gagal saat ditahan membuat drawer tetap terbuka, juga kalau pilihan sudah dikembalikan', () => {
    const picked = state({ drafts: edit({}, card(), 'priority', 7), pending: { priority: 1 } })
    expect(closeStep(apply(picked, onFailure(picked, 'priority', 'putus')))).toBe('stay')
  })

  it('bertanya kalau masih ada tulisan yang belum disimpan', () => {
    expect(closeStep(state({ comment: 'hai' }))).toBe('ask')
    expect(closeStep(titled('Baru'))).toBe('ask')
  })
})

describe('holdsText', () => {
  it('hanya tulisan, bukan pilihan', () => {
    expect(holdsText(state({ drafts: edit({}, card(), 'priority', 7) }))).toBe(false)
    expect(holdsText(titled('Judul'))).toBe(false)
    expect(holdsText(titled('Baru'))).toBe(true)
    expect(holdsText(state({ comment: ' x ' }))).toBe(true)
  })
})
