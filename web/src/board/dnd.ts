import { arrayMove } from '@dnd-kit/sortable'
import type { Board, BoardCard, BoardList } from '../types'

export type CardMove = { cardId: number; listId: number; beforeCardId: number | null }
export type ListMove = { listId: number; beforeListId: number | null }
export type Move = CardMove | ListMove

export function nextId(ids: number[], id: number): number | null {
  const i = ids.indexOf(id)
  return i < 0 ? null : (ids[i + 1] ?? null)
}

export function listOf(board: Board, cardId: number): BoardList | undefined {
  return board.lists.find((l) => l.cards.some((c) => c.id === cardId))
}

// Sama dengan placeBefore di server: null atau tidak ketemu berarti paling belakang.
function placeBefore<T extends { id: number }>(items: T[], item: T, beforeId: number | null): T[] {
  const rest = items.filter((x) => x.id !== item.id)
  const at = rest.findIndex((x) => x.id === beforeId)
  rest.splice(at < 0 ? rest.length : at, 0, item)
  return rest
}

export function moveCard(board: Board, cardId: number, toListId: number, beforeCardId: number | null): Board {
  const card = listOf(board, cardId)?.cards.find((c) => c.id === cardId)
  const target = board.lists.find((l) => l.id === toListId)
  if (!card || !target || (beforeCardId === cardId && target.cards.includes(card))) return board
  return {
    ...board,
    lists: board.lists.map((l) => {
      if (l === target) return { ...l, cards: placeBefore(l.cards, card, beforeCardId) }
      return l.cards.includes(card) ? { ...l, cards: l.cards.filter((c) => c !== card) } : l
    }),
  }
}

export function moveList(board: Board, listId: number, beforeListId: number | null): Board {
  const list = board.lists.find((l) => l.id === listId)
  if (!list || beforeListId === listId) return board
  return { ...board, lists: placeBefore(board.lists, list, beforeListId) }
}

export function applyMove(board: Board, move: Move): Board {
  return 'cardId' in move
    ? moveCard(board, move.cardId, move.listId, move.beforeCardId)
    : moveList(board, move.listId, move.beforeListId)
}

// Tampilan = data server ditambah gerakan yang masih dikirim, urut sesuai pengiriman.
export const replay = (board: Board, pending: Move[]): Board => pending.reduce(applyMove, board)

/**
 * Menentukan hasil lepas card. `draft` adalah salinan selama drag (card bisa sudah pindah list),
 * `overId` card di bawahnya (null bila di atas list). Posisi dihitung terhadap card yang tampak saja,
 * supaya card tersembunyi oleh saringan tidak menggeser tujuan. null berarti tidak ada yang berubah.
 */
export function dropCard(
  origin: Board,
  draft: Board,
  cardId: number,
  overId: number | null,
  visible: (card: BoardCard, listId: number) => boolean,
): CardMove | null {
  const list = listOf(draft, cardId)
  if (!list) return null
  const shown = (l: BoardList) => l.cards.filter((c) => c.id === cardId || visible(c, l.id)).map((c) => c.id)
  const ids = shown(list)
  const from = ids.indexOf(cardId)
  const over = overId === null ? -1 : ids.indexOf(overId)
  const beforeCardId = nextId(arrayMove(ids, from, over < 0 ? from : over), cardId)
  const before = listOf(origin, cardId)
  if (before?.id === list.id && nextId(shown(before), cardId) === beforeCardId) return null
  return { cardId, listId: list.id, beforeCardId }
}

/**
 * Card yang berpindah list karena orang lain, untuk disorot. `before` adalah data server dan tampilan
 * terakhir. Card dilewati bila tampilannya sudah di list itu (gerakan sendiri yang terkonfirmasi) atau
 * perpindahannya dijelaskan oleh antrean sendiri di atas data lama (gerakan baru atau yang masih dikirim).
 */
export function movedByOthers(before: { board: Board; view: Board } | undefined, view: Board, pending: Move[]): number[] {
  if (!before) return []
  const own = replay(before.board, pending)
  return view.lists.flatMap((l) =>
    l.cards
      .filter((c) => {
        const was = listOf(before.view, c.id)
        return was && was.id !== l.id && listOf(own, c.id)?.id !== l.id
      })
      .map((c) => c.id))
}

/** Kumpulan id yang tiap anggotanya hilang sendiri setelah `ms` sejak terakhir ditambahkan. */
export function expiringSet(ms: number, onChange: (ids: Set<number>) => void) {
  const timers = new Map<number, ReturnType<typeof setTimeout>>()
  const emit = () => onChange(new Set(timers.keys()))
  return {
    add(ids: number[]) {
      for (const id of ids) {
        clearTimeout(timers.get(id))
        timers.set(id, setTimeout(() => { timers.delete(id); emit() }, ms))
      }
      emit()
    },
    clear() {
      timers.forEach(clearTimeout)
      timers.clear()
    },
  }
}
