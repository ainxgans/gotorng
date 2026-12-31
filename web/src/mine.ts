import type { MyCard } from './types'

export type Group = { title: string; cards: MyCard[] }

const addDays = (date: string, days: number) => {
  const at = new Date(`${date}T00:00:00Z`)
  at.setUTCDate(at.getUTCDate() + days)
  return at.toISOString().slice(0, 10)
}

/** Kelompok yang kosong tidak ditampilkan; urutan di dalamnya mengikuti server. */
export function groupMine(cards: MyCard[], today: string): Group[] {
  const week = addDays(today, 7)
  const groups: Group[] = ['Terlambat', 'Hari ini', '7 hari ke depan', 'Nanti', 'Tanpa deadline'].map((title) => ({ title, cards: [] }))
  for (const card of cards) {
    const due = card.dueDate
    groups[due === null ? 4 : due < today ? 0 : due === today ? 1 : due <= week ? 2 : 3].cards.push(card)
  }
  return groups.filter((g) => g.cards.length > 0)
}
