import type { Card } from '../types'

export type CardFields = Pick<Card, 'title' | 'description' | 'priority' | 'startDate' | 'dueDate'>
export type Field = keyof CardFields
// base dan version mencatat apa yang dilihat pengguna saat mulai mengubah field itu.
export type Draft<K extends Field> = { value: CardFields[K]; base: CardFields[K]; version: number }
export type Drafts = { [K in Field]?: Draft<K> }

const entries = (drafts: Drafts) => Object.entries(drafts) as [Field, Draft<Field>][]
const changed = (draft: Draft<Field>) => draft.value !== draft.base

export const isDirty = (drafts: Drafts) => entries(drafts).some(([, d]) => changed(d))

/** Draft yang belum diubah mengikuti card server yang lebih baru, kecuali field di `keep`. */
export function sync(drafts: Drafts, card: Card, keep: Field[] = []): Drafts {
  return Object.fromEntries(entries(drafts).map(([field, d]) =>
    [field, !changed(d) && card.version > d.version && !keep.includes(field)
      ? { value: card[field], base: card[field], version: card.version }
      : d]))
}

export function edit<K extends Field>(drafts: Drafts, card: Card, field: K, value: CardFields[K]): Drafts {
  const old = drafts[field] ?? { base: card[field], version: card.version }
  return { ...drafts, [field]: { base: old.base, version: old.version, value } }
}

export function discard(drafts: Drafts, field: Field): Drafts {
  const rest = { ...drafts }
  delete rest[field]
  return rest
}

/** "Simpan versi saya": pengguna sudah melihat card terbaru, jadi draft pindah ke atasnya. */
export function rebase(drafts: Drafts, card: Card, field: Field): Drafts {
  const old = drafts[field]
  return old ? { ...drafts, [field]: { value: old.value, base: card[field], version: card.version } } : drafts
}

/** Body PATCH: card server apa adanya, hanya `field` yang diambil dari draft. */
export function patchBody(card: Card, drafts: Drafts, field: Field) {
  const { title, description, priority, startDate, dueDate } = card
  const draft = drafts[field]!
  return { title, description, priority, startDate, dueDate, version: draft.version, [field]: draft.value }
}

/**
 * Dipakai setelah PATCH berhasil. Draft lain di versi yang sama ikut naik versi, karena satu-satunya
 * perubahan antara versi itu dan `saved` adalah simpanan sendiri. Draft di versi lain dibiarkan,
 * supaya perubahan orang lain tetap muncul sebagai konflik.
 */
export function settle(drafts: Drafts, field: Field, sent: { version: number; value: unknown }, saved: Card): Drafts {
  const next = Object.fromEntries(entries(drafts).map(([f, d]) =>
    [f, f !== field && d.version === sent.version ? { ...d, version: saved.version } : d])) as Drafts
  const own = drafts[field]
  if (!own || own.value === sent.value) return discard(next, field)
  return { ...next, [field]: { value: own.value, base: saved[field], version: saved.version } }
}
