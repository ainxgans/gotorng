import type { Card } from '../types'
import { discard, isDirty, settle, sync, type Draft, type Drafts, type Field } from './cardDraft'

export type SaveKey = Field | 'comment' | 'edit' // edit: komentar lama yang sedang diubah

export type FlowState = {
  drafts: Drafts
  conflicts: Field[]
  errors: Partial<Record<SaveKey, string>>
  pending: Partial<Record<SaveKey, number>> // simpanan yang antre atau sedang dikirim
  failed: boolean // ada simpanan yang tidak berhasil sejak percobaan menutup terakhir
  deleted: boolean
  left: boolean // card dihapus sendiri, drawer sedang ditutup
  comment: string
  edit: { id: number; base: string; value: string } | null
}

export const emptyState: FlowState = {
  drafts: {}, conflicts: [], errors: {}, pending: {}, failed: false, deleted: false, left: false, comment: '', edit: null,
}

type Change = Partial<FlowState>

export const saving = (s: FlowState) => Object.values(s.pending).reduce((sum, n) => sum + n, 0)
const typed = (s: FlowState) => s.comment.trim() !== '' || (s.edit !== null && s.edit.value !== s.edit.base)
export const unsaved = (s: FlowState) => isDirty(s.drafts) || typed(s)
/** Ada ketikan yang akan hilang; pilihan prioritas dan tanggal tidak dihitung. */
export const holdsText = (s: FlowState) =>
  typed(s) || [s.drafts.title, s.drafts.description].some((d) => d && d.value !== d.base)

export const begin = (s: FlowState, key: SaveKey): Change => ({ pending: { ...s.pending, [key]: (s.pending[key] ?? 0) + 1 } })
export const end = (s: FlowState, key: SaveKey): Change => ({ pending: { ...s.pending, [key]: (s.pending[key] ?? 1) - 1 } })

/** Draft seperti yang tampil di layar. Field yang konflik atau sedang disimpan tidak diganti. */
export function viewDrafts(s: FlowState, card: Card): Drafts {
  const busy = (Object.keys(s.drafts) as Field[]).filter((f) => s.pending[f] || s.conflicts.includes(f))
  return sync(s.drafts, card, busy)
}

export const dropField = (s: FlowState, field: Field): Change => ({
  drafts: discard(s.drafts, field),
  conflicts: s.conflicts.filter((f) => f !== field),
  errors: { ...s.errors, [field]: undefined },
})

/** Keputusan saat judul kehilangan fokus. Nilai lama tidak pernah ditulis ulang ke server. */
export function commitTitle(s: FlowState): { drafts: Drafts; send: boolean } {
  const draft = s.drafts.title
  if (!draft || s.conflicts.includes('title')) return { drafts: s.drafts, send: false }
  const title = draft.value.trim()
  // Selagi simpanan judul berjalan, "sama dengan awal" berarti membatalkan yang sedang dikirim.
  const untouched = !s.pending.title && (draft.value === draft.base || title === draft.base)
  if (!title || untouched) return { drafts: discard(s.drafts, 'title'), send: false }
  return { drafts: { ...s.drafts, title: { ...draft, value: title } }, send: true }
}

export function saveStep(s: FlowState, field: Field): 'skip' | 'drop' | 'send' {
  const draft = s.drafts[field]
  if (!draft || s.deleted || s.left || s.conflicts.includes(field)) return 'skip'
  return draft.value === draft.base ? 'drop' : 'send'
}

export const onSaved = (s: FlowState, field: Field, sent: Draft<Field>, saved: Card): Change => ({
  drafts: settle(s.drafts, field, sent, saved),
  errors: { ...s.errors, [field]: undefined },
})

export function onConflict(s: FlowState, field: Field, sent: Draft<Field>, current: Card): Change {
  const draft = s.drafts[field]
  if (!draft || draft.value === draft.base) return {} // sudah dibatalkan, tidak ada yang perlu dipilih
  if (current[field] === draft.value && draft.value === sent.value) return dropField(s, field)
  return { conflicts: s.conflicts.includes(field) ? s.conflicts : [...s.conflicts, field], failed: true }
}

export const onDeleted = (): Change => ({ deleted: true, failed: true })

export function onFailure(s: FlowState, key: SaveKey, message: string): Change {
  const errors = { ...s.errors, [key]: message }
  if (key === 'comment' || key === 'edit') return { errors, failed: true }
  if (!s.drafts[key]) return {}
  // Pilihan dikembalikan ke nilai server; teks dibiarkan supaya tidak hilang.
  const drafts = key === 'title' || key === 'description' ? s.drafts : discard(s.drafts, key)
  return { drafts, errors, failed: true }
}

/** Yang dilakukan saat penutupan sedang ditahan. */
export function closeStep(s: FlowState): 'stay' | 'saving' | 'ask' | 'proceed' {
  if (s.failed) return 'stay'
  if (saving(s)) return 'saving'
  return unsaved(s) ? 'ask' : 'proceed'
}
