import { expect, it } from 'vitest'
import { groupMine } from './mine'
import type { MyCard } from './types'

const card = (id: number, dueDate: string | null): MyCard => ({
  id, title: `c${id}`, priority: null, startDate: null, dueDate, listName: 'L', boardId: 1, boardName: 'B', workspaceName: 'W',
})

it('mengelompokkan menurut deadline, juga saat melewati tahun', () => {
  const cards = [card(1, '2026-12-30'), card(2, '2026-12-31'), card(3, '2027-01-01'), card(4, '2027-01-07'), card(5, '2027-01-08'), card(6, null)]
  expect(groupMine(cards, '2026-12-31').map((g) => [g.title, g.cards.map((c) => c.id)])).toEqual([
    ['Terlambat', [1]], ['Hari ini', [2]], ['7 hari ke depan', [3, 4]], ['Nanti', [5]], ['Tanpa deadline', [6]],
  ])
  expect(groupMine([], '2026-12-31')).toEqual([])
})
