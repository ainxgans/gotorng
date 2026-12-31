import { MutationObserver, QueryClient } from '@tanstack/react-query'
import { describe, expect, it } from 'vitest'
import type { Board, BoardCard, BoardList } from '../types'
import { applyMove, dropCard, moveCard, movedByOthers, moveList, nextId, replay, type Move } from './dnd'

const card = (id: number): BoardCard => ({ id, title: `c${id}`, assigneeIds: [], labelIds: [], priority: null, startDate: null, dueDate: null, coverId: null,
  commentCount: 0, attachmentCount: 0, checkDone: 0, checkTotal: 0, hasDescription: false, repeat: null })

function board(...lists: number[][]): Board {
  return {
    id: 1, name: 'B', workspaceId: 1, workspaceName: 'W', role: 'owner', members: [], labels: [], templates: [],
    lists: lists.map((ids, i): BoardList => ({ id: (i + 1) * 10, name: `L${i + 1}`, cards: ids.map(card) })),
  }
}
const ids = (b: Board) => b.lists.map((l) => l.cards.map((c) => c.id))

describe('nextId', () => {
  it('memberi ID tepat sesudahnya, null untuk yang terakhir atau tidak ada', () => {
    expect(nextId([1, 2, 3], 1)).toBe(2)
    expect(nextId([1, 2, 3], 3)).toBeNull()
    expect(nextId([1, 2, 3], 9)).toBeNull()
  })
})

describe('moveCard', () => {
  it('memindah ke atas dan ke bawah di list yang sama', () => {
    expect(ids(moveCard(board([1, 2, 3]), 3, 10, 1))).toEqual([[3, 1, 2]])
    expect(ids(moveCard(board([1, 2, 3]), 1, 10, 3))).toEqual([[2, 1, 3]])
    expect(ids(moveCard(board([1, 2, 3]), 1, 10, null))).toEqual([[2, 3, 1]])
  })

  it('memindah antar-list dan ke list kosong', () => {
    expect(ids(moveCard(board([1, 2], [3, 4]), 1, 20, 4))).toEqual([[2], [3, 1, 4]])
    expect(ids(moveCard(board([1, 2], []), 2, 20, null))).toEqual([[1], [2]])
  })

  it('tidak berubah untuk dirinya sendiri, card atau list yang tidak ada', () => {
    const b = board([1, 2, 3])
    expect(moveCard(b, 2, 10, 2)).toBe(b)
    expect(moveCard(b, 9, 10, null)).toBe(b)
    expect(moveCard(b, 1, 99, null)).toBe(b)
  })

  it('tidak mengubah input', () => {
    const b = board([1, 2], [3])
    moveCard(b, 1, 20, 3)
    expect(ids(b)).toEqual([[1, 2], [3]])
  })
})

describe('moveList', () => {
  const order = (b: Board) => b.lists.map((l) => l.id)

  it('memindah list sebelum list lain atau ke akhir', () => {
    const b = board([], [], [])
    expect(order(moveList(b, 30, 10))).toEqual([30, 10, 20])
    expect(order(moveList(b, 10, null))).toEqual([20, 30, 10])
    expect(order(b)).toEqual([10, 20, 30])
  })

  it('tidak berubah untuk dirinya sendiri atau list yang tidak ada', () => {
    const b = board([], [])
    expect(moveList(b, 10, 10)).toBe(b)
    expect(moveList(b, 99, null)).toBe(b)
  })
})

describe('applyMove', () => {
  it('menerapkan pindah card dan pindah list', () => {
    expect(ids(applyMove(board([1], []), { cardId: 1, listId: 20, beforeCardId: null }))).toEqual([[], [1]])
    expect(applyMove(board([], []), { listId: 20, beforeListId: 10 }).lists.map((l) => l.id)).toEqual([20, 10])
  })
})

describe('dropCard', () => {
  // Card genap tersembunyi oleh saringan.
  const odd = (c: BoardCard) => c.id % 2 === 1

  it('meletakkan tepat sebelum card tampak berikutnya', () => {
    const b = board([1, 2, 3, 5])
    expect(dropCard(b, b, 5, 3, odd)).toEqual({ cardId: 5, listId: 10, beforeCardId: 3 })
    expect(ids(moveCard(b, 5, 10, 3))).toEqual([[1, 2, 5, 3]])
  })

  it('ke akhir list kalau tidak ada card tampak sesudahnya', () => {
    const b = board([1, 3, 4])
    expect(dropCard(b, b, 1, 3, odd)).toEqual({ cardId: 1, listId: 10, beforeCardId: null })
  })

  it('tidak memindah kalau urutan tampak tidak berubah, walau ada card tersembunyi di belakang', () => {
    const b = board([1, 3, 4])
    expect(dropCard(b, b, 3, 3, odd)).toBeNull()
    expect(dropCard(b, b, 3, null, odd)).toBeNull()
  })

  it('memakai posisi di salinan drag untuk card dari list lain', () => {
    const origin = board([1], [2, 3, 4])
    const draft = moveCard(origin, 1, 20, 3)
    expect(dropCard(origin, draft, 1, 1, odd)).toEqual({ cardId: 1, listId: 20, beforeCardId: 3 })
    expect(dropCard(origin, moveCard(origin, 1, 20, null), 1, null, odd)).toEqual({ cardId: 1, listId: 20, beforeCardId: null })
  })

  it('tetap menghitung card yang diseret walau tidak cocok dengan saringan', () => {
    const origin = board([2, 1], [3])
    const draft = moveCard(origin, 2, 20, 3)
    expect(dropCard(origin, draft, 2, 2, odd)).toEqual({ cardId: 2, listId: 20, beforeCardId: 3 })
  })
})

describe('replay', () => {
  const first: Move = { cardId: 1, listId: 20, beforeCardId: 3 }
  const second: Move = { cardId: 2, listId: 20, beforeCardId: null }
  const data = board([1, 2], [3])

  it('menerapkan gerakan berurutan tanpa mengubah data', () => {
    expect(ids(replay(data, [first, second]))).toEqual([[], [1, 3, 2]])
    expect(ids(data)).toEqual([[1, 2], [3]])
    expect(replay(data, [])).toBe(data)
  })

  it('kalau gerakan pertama gagal, yang kedua tetap berlaku', () => {
    expect(ids(replay(data, [second]))).toEqual([[1], [3, 2]])
  })

  it('melewati gerakan yang list tujuannya sudah dihapus', () => {
    expect(ids(replay(board([1, 2]), [first]))).toEqual([[1, 2]])
  })

  it('menaruh di akhir list kalau card patokannya sudah dihapus', () => {
    expect(ids(replay(board([1, 2], [4]), [first]))).toEqual([[2], [4, 1]])
  })

  // Request dikirim satu per satu, jadi paling banyak gerakan pertama yang sudah ada di data server.
  it('tidak berubah kalau server sudah menerapkan gerakan pertama', () => {
    const served = applyMove(data, first)
    expect(ids(replay(served, [first]))).toEqual(ids(served))
    expect(ids(replay(served, [first, second]))).toEqual(ids(replay(data, [first, second])))
  })
})

describe('antrean mutasi dengan scope', () => {
  it('yang menunggu giliran ikut berstatus pending, urut sesuai pengiriman', async () => {
    const client = new QueryClient()
    const sent: number[] = []
    for (const n of [1, 2, 3]) {
      void new MutationObserver(client, {
        mutationKey: ['move', 7],
        scope: { id: 'move-7' },
        networkMode: 'always',
        mutationFn: (v: number) => {
          sent.push(v)
          return new Promise<void>(() => {})
        },
      }).mutate(n)
    }
    await new Promise((done) => setTimeout(done))
    const pending = client.getMutationCache().findAll({ mutationKey: ['move', 7], status: 'pending' })
    expect(pending.map((m) => m.state.variables)).toEqual([1, 2, 3])
    expect(sent).toEqual([1])
  })
})

describe('movedByOthers', () => {
  // Sama seperti layar: tampilan = data server ditambah gerakan yang masih dikirim.
  const shown = (server: Board, pending: Move[] = []) => ({ board: server, view: replay(server, pending) })
  const mine: Move = { cardId: 1, listId: 20, beforeCardId: null }
  const lit = (before: ReturnType<typeof shown> | undefined, after: Board, pending: Move[] = []) =>
    movedByOthers(before, replay(after, pending), pending)

  it('menyorot card yang dipindah orang lain ke list lain', () => {
    expect(lit(shown(board([1, 2], [])), board([2], [1]))).toEqual([1])
  })

  it('tidak menyorot muat pertama, card baru, card terhapus, atau urutan dalam list', () => {
    expect(lit(undefined, board([1], [2]))).toEqual([])
    expect(lit(shown(board([1], [])), board([1], [2]))).toEqual([])
    expect(lit(shown(board([1, 2], [])), board([1], []))).toEqual([])
    expect(lit(shown(board([1, 2], [])), board([2, 1], []))).toEqual([])
  })

  it('tidak menyorot gerakan sendiri: baru dikirim, terkonfirmasi, refetch, atau gagal', () => {
    const start = board([1, 2], [])
    const moved = board([2], [1])
    expect(lit(shown(start), start, [mine])).toEqual([])
    expect(lit(shown(start, [mine]), moved, [mine])).toEqual([])
    // Konfirmasi: cache dan antrean berubah bersamaan.
    expect(lit(shown(start, [mine]), moved)).toEqual([])
    expect(lit(shown(moved), board([2], [1]))).toEqual([])
    expect(lit(shown(start, [mine]), start)).toEqual([])
  })

  it('memisahkan gerakan sendiri dan orang lain dalam satu refetch', () => {
    const before = shown(board([1, 2], [], []), [mine])
    expect(lit(before, board([], [1], [2]), [mine])).toEqual([2])
    expect(lit(before, board([], [1], [2]))).toEqual([2])
  })
})
