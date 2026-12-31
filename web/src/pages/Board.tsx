import { ActionIcon, Box, Button, Drawer, Group, Menu, Modal, Paper, Progress, ScrollArea, Skeleton, Stack, Text, Title, Tooltip, UnstyledButton, VisuallyHidden } from '@mantine/core'
import { useReducedMotion } from '@mantine/hooks'
import { notifications } from '@mantine/notifications'
import {
  DndContext, DragOverlay, KeyboardSensor, MouseSensor, TouchSensor, closestCorners, pointerWithin, useSensor, useSensors,
  type Announcements, type CollisionDetection, type DragEndEvent, type DragOverEvent, type KeyboardCoordinateGetter, type UniqueIdentifier,
} from '@dnd-kit/core'
import { SortableContext, arrayMove, horizontalListSortingStrategy, sortableKeyboardCoordinates } from '@dnd-kit/sortable'
import { IconAlertTriangle, IconArchive, IconDots, IconPencil, IconPlus, IconTemplate, IconTrash, IconUserOff, IconUserPlus } from '@tabler/icons-react'
import { useMutation, useMutationState, useQuery, useQueryClient } from '@tanstack/react-query'
import { Suspense, useEffect, useRef, useState, type ReactNode } from 'react'
import { Link, useLocation, useNavigate, useParams } from 'react-router'
import { api, ApiError, localToday } from '../api'
import { Archive } from '../board/Archive'
import { Filters } from '../board/Filters'
import { CardFace, ListColumn, QuickAdd } from '../board/ListColumn'
import { applyMove, dropCard, expiringSet, listOf, moveCard, movedByOthers, nextId, replay, type Move } from '../board/dnd'
import { matches, nothing } from '../board/props'
import { Presence } from '../board/Presence'
import { Templates } from '../board/Templates'
import { useBoardEvents } from '../board/useBoardEvents'
import { lazyPage } from '../lazyPage'
import { Person } from '../Person'
import { listColor } from '../theme'
import type { Board, BoardCard, Card, BoardList, WorkspaceSummary } from '../types'
import { BusyButton, CardSkeleton, ErrorText, LoadError, Message, NameForm } from '../ui'

const CardDrawer = lazyPage(() => import('../board/CardDrawer'))

/** Card yang sedang dibuka menurut URL; fokus kembali ke card itu di board setelah ditutup. */
function useOpenCard(boardId: number, fallback: { current: HTMLElement | null }) {
  const navigate = useNavigate()
  const { state } = useLocation()
  const param = useParams().cardId
  const open = param !== undefined
  const [last, setLast] = useState(param)
  if (open && param !== last) setLast(param)
  const wasOpen = useRef(open)

  useEffect(() => {
    const closed = wasOpen.current && !open
    wasOpen.current = open
    if (!closed) return
    const frame = requestAnimationFrame(() => {
      const card = document.querySelector<HTMLElement>(`[data-card="${Number(last)}"]`)
      ;(card ?? fallback.current)?.focus()
    })
    return () => cancelAnimationFrame(frame)
  }, [open, last, fallback])

  return {
    opened: open,
    cardId: Number(open ? param : last), // tetap ada selama animasi tutup
    show: (cardId: number) => navigate(`/b/${boardId}/c/${cardId}`, { state: { fromBoard: true } }),
    close: () => (state?.fromBoard ? navigate(-1) : navigate(`/b/${boardId}`, { replace: true })),
  }
}

export default function BoardPage() {
  const id = Number(useParams().id)
  return <BoardScreen key={id} id={id} />
}

function BoardScreen({ id }: { id: number }) {
  const query = useQuery({ queryKey: ['board', id], queryFn: () => api<Board>(`/api/boards/${id}`) })

  // 404 didahulukan dari data lama: board yang sudah dihapus tidak boleh terus tampil.
  if (query.error instanceof ApiError && query.error.status === 404) return <Message title="Board ini tidak ada atau kamu tidak lagi punya akses." />

  const error = query.isError && (
    <Box px="lg" pt="md"><LoadError error={query.error} onRetry={() => query.refetch()} /></Box>
  )
  if (query.data) return <BoardView board={query.data} error={error} />
  return error || <BoardSkeleton />
}

function BoardSkeleton() {
  return (
    <Stack gap={0} aria-busy="true">
      <VisuallyHidden>Memuat board…</VisuallyHidden>
      <Box px="lg" py="md" className="boardhead">
        <Skeleton height={12} width={80} mb={8} />
        <Skeleton height={28} width={240} mb="md" />
        <Skeleton height={28} width="min(100%, 360px)" />
      </Box>
      <Group align="flex-start" gap="md" wrap="nowrap" className="lanerow" style={{ overflow: 'hidden' }}>
        {[260, 190, 120].map((h) => <Skeleton key={h} className="col" height={h} />)}
      </Group>
    </Stack>
  )
}

// Data selama drag diabaikan; perpindahan orang lain disorot setelah card dilepas.
function useHighlights(board: Board, view: Board, pending: Move[], dragging: boolean): ReadonlySet<number> {
  const seen = useRef<{ board: Board; view: Board }>(undefined)
  const [lit, setLit] = useState<ReadonlySet<number>>(new Set<number>())
  const [expiring] = useState(() => expiringSet(2400, setLit))

  useEffect(() => {
    if (dragging) return
    const moved = movedByOthers(seen.current, view, pending)
    seen.current = { board, view }
    if (moved.length) expiring.add(moved)
  }, [board, view, pending, dragging, expiring])

  useEffect(() => expiring.clear, [expiring])

  return lit
}

/**
 * Pindah card/list tampil seketika tanpa mengubah cache: `pending` diputar ulang di atas data server,
 * jadi refetch atau balasan lama tidak bisa memundurkan posisi. Request dikirim berurutan (scope).
 * `pending` dibaca dari cache mutasi, jadi tetap ada saat board ditinggal lalu dibuka lagi.
 */
function useMoves(boardId: number) {
  const client = useQueryClient()
  const queryKey = ['board', boardId]
  const mutationKey = ['move', boardId]
  const pending = useMutationState({ filters: { mutationKey, status: 'pending' }, select: (m) => m.state.variables as Move })
  const save = useMutation({
    mutationKey,
    scope: { id: `move-${boardId}` },
    mutationFn: (move: Move) =>
      'cardId' in move
        ? api<void>(`/api/cards/${move.cardId}/move`, { method: 'POST', body: { listId: move.listId, beforeCardId: move.beforeCardId } })
        : api<void>(`/api/lists/${move.listId}/move`, { method: 'POST', body: { beforeListId: move.beforeListId } }),
    onSuccess: async (_, move) => {
      await client.cancelQueries({ queryKey })
      client.setQueryData<Board>(queryKey, (old) => old && applyMove(old, move))
    },
    onError: (error) => {
      notifications.show({ color: 'red', title: 'Pemindahan gagal', message: error.message, closeButtonProps: { 'aria-label': 'Tutup' } })
    },
    onSettled: () => {
      void client.invalidateQueries({ queryKey })
      void client.invalidateQueries({ queryKey: ['workspaces'] })
    },
  })

  return [pending, save.mutate] as const
}

const numberOf = (key: UniqueIdentifier) => Number(String(key).slice(1))
const isList = (key: UniqueIdentifier) => String(key).startsWith('l')

// Card: cari dulu kolomnya, baru card terdekat di kolom itu. Keyboard tidak punya pointer: pakai titik tengah card.
function collisionFor(board: Board): CollisionDetection {
  return (args) => {
    const columns = args.droppableContainers.filter((c) => isList(c.id))
    if (isList(args.active.id)) return closestCorners({ ...args, droppableContainers: columns })
    const { left, top, width, height } = args.collisionRect
    const pointerCoordinates = args.pointerCoordinates ?? { x: left + width / 2, y: top + height / 2 }
    const [column] = pointerWithin({ ...args, pointerCoordinates, droppableContainers: columns })
    if (!column) return closestCorners(args)
    const inside = new Set(board.lists.find((l) => l.id === numberOf(column.id))?.cards.map((c) => `c${c.id}`))
    const cards = args.droppableContainers.filter((c) => inside.has(String(c.id)))
    return cards.length ? closestCorners({ ...args, droppableContainers: cards }) : [column]
  }
}

// Kiri/kanan pada card selalu melompat satu kolom; bawaan dnd-kit bisa mendarat di kolom yang sama.
const keyboardCoordinates: KeyboardCoordinateGetter = (event, args) => {
  const { active, collisionRect, droppableRects, droppableContainers } = args.context
  const side = event.code === 'ArrowRight' ? 1 : event.code === 'ArrowLeft' ? -1 : 0
  if (!side || !active || isList(active.id) || !collisionRect) return sortableKeyboardCoordinates(event, args)
  event.preventDefault()
  const columns = droppableContainers.getEnabled()
    .flatMap((c) => (isList(c.id) ? (droppableRects.get(c.id) ?? []) : []))
    .sort((a, b) => a.left - b.left)
  const center = collisionRect.left + collisionRect.width / 2
  const at = columns.findIndex((r) => center >= r.left && center <= r.right)
  const next = columns[at + side]
  if (at < 0 || !next) return
  // 8px = padding kolom; 50px = tinggi kepala kolom.
  return { x: next.left + 8, y: Math.max(next.top + 50, Math.min(collisionRect.top, next.bottom - collisionRect.height - 10)) }
}

// Daftar tujuan sebuah card: list itu sendiri, atau list milik card di bawahnya.
function targetList(board: Board, over: UniqueIdentifier): BoardList | undefined {
  return isList(over) ? board.lists.find((l) => l.id === numberOf(over)) : listOf(board, numberOf(over))
}

function hover(board: Board, cardId: number, over: UniqueIdentifier): Board {
  const target = targetList(board, over)
  if (!target || target === listOf(board, cardId)) return board
  return moveCard(board, cardId, target.id, isList(over) ? null : numberOf(over))
}

function announcementsFor(board: Board): Announcements {
  const label = (key: UniqueIdentifier) =>
    isList(key)
      ? `List "${board.lists.find((l) => l.id === numberOf(key))?.name ?? ''}"`
      : `Card "${listOf(board, numberOf(key))?.cards.find((c) => c.id === numberOf(key))?.title ?? ''}"`
  const place = (active: UniqueIdentifier, over: UniqueIdentifier) => {
    if (isList(active)) return `posisi ${board.lists.findIndex((l) => l.id === numberOf(over)) + 1} dari ${board.lists.length}`
    const list = targetList(board, over)
    if (!list) return ''
    const at = list.cards.findIndex((c) => c.id === numberOf(isList(over) ? active : over))
    const count = list.cards.length + (list.cards.some((c) => c.id === numberOf(active)) ? 0 : 1)
    return `list ${list.name}, posisi ${at < 0 ? count : at + 1} dari ${count}`
  }
  return {
    onDragStart: ({ active }) => `${label(active.id)} diangkat.`,
    onDragOver: ({ active, over }) => (over ? `${label(active.id)} di ${place(active.id, over.id)}.` : undefined),
    onDragEnd: ({ active, over }) => (over ? `${label(active.id)} diletakkan di ${place(active.id, over.id)}.` : `${label(active.id)} dilepas.`),
    onDragCancel: ({ active }) => `Pemindahan dibatalkan. ${label(active.id)} kembali ke tempat semula.`,
  }
}

const instructions = {
  draggable:
    'Tekan Spasi untuk mengangkat, tombol panah untuk memindahkan, Spasi untuk meletakkan, Escape untuk membatalkan. Pada card, Enter membuka detail.',
}

type Renaming = { kind: 'board' } | { kind: 'list'; list: BoardList }

function BoardView({ board: loaded, error }: { board: Board; error: ReactNode }) {
  const client = useQueryClient()
  // Antrean pindah bisa merender lebih dulu daripada prop; cache selalu sudah memuat hasilnya.
  const board = client.getQueryData<Board>(['board', loaded.id]) ?? loaded
  const navigate = useNavigate()
  const reduce = useReducedMotion()
  const queryKey = ['board', board.id]
  const today = localToday()

  const [pending, move] = useMoves(board.id)
  // Salinan selama drag, supaya refetch tidak mengganggu.
  const [drag, setDrag] = useState<{ key: UniqueIdentifier; origin: Board; draft: Board } | null>(null)
  const saved = replay(board, pending)
  const view = drag?.draft ?? saved
  const { online, connected } = useBoardEvents(board.id)
  const highlighted = useHighlights(board, saved, pending, drag !== null)

  const [picked, setWho] = useState<number | null>(null) // 0 berarti belum dipegang
  // Orang yang sudah dikeluarkan tidak punya tombol lagi, jadi saringannya diabaikan.
  const who = picked === 0 || board.members.some((m) => m.id === picked) ? picked : null
  const [late, setLate] = useState(false)
  const [filter, setFilter] = useState(nothing)
  // Label yang sudah dihapus tidak boleh terus menyaring tanpa terlihat.
  const applied = { ...filter, labels: filter.labels.filter((id) => board.labels.some((l) => l.id === id)) }
  const [archive, setArchive] = useState(false)
  const [templates, setTemplates] = useState<{ opened: boolean; list?: BoardList }>({ opened: false })
  const [archiving, setArchiving] = useState<BoardList>()
  const [renaming, setRenaming] = useState<Renaming>()
  const [deleting, setDeleting] = useState(false)
  const [addingList, setAddingList] = useState(false)
  const addListButton = useRef<HTMLButtonElement>(null)
  const heading = useRef<HTMLHeadingElement>(null)
  const card = useOpenCard(board.id, heading)
  const [nested, setNested] = useState(false)

  const { lists } = view
  const doneId = lists.length > 1 ? lists[lists.length - 1].id : null
  const visible = (card: BoardCard, listId: number) =>
    (who === null || (who === 0 ? card.assigneeIds.length === 0 : card.assigneeIds.includes(who))) &&
    matches(card, applied) &&
    (!late || (listId !== doneId && card.dueDate !== null && card.dueDate < today))
  const names = new Map(board.members.map((m) => [m.id, m.name]))
  const labels = new Map(board.labels.map((l) => [l.id, l]))
  const total = lists.reduce((sum, l) => sum + l.cards.length, 0)
  const colorOf = (i: number) => listColor(i, lists.length)

  const refresh = () =>
    Promise.all([client.invalidateQueries({ queryKey }), client.invalidateQueries({ queryKey: ['workspaces'] })])
  // Hasil server langsung dimasukkan ke cache; fetch lama dibatalkan supaya tidak menimpanya.
  async function patch(change: (old: Board) => Board) {
    await client.cancelQueries({ queryKey })
    client.setQueryData<Board>(queryKey, (old) => old && change(old))
    void refresh()
  }

  function showAll() {
    setFilter(nothing)
    setLate(false)
    setWho(null)
  }

  async function addFromTemplate(listId: number, templateId: number) {
    await api<Card>(`/api/lists/${listId}/templates/${templateId}`, { method: 'POST' })
    showAll()
    void refresh()
  }

  async function addCard(listId: number, title: string) {
    const card = await api<BoardCard>(`/api/lists/${listId}/cards`, { method: 'POST', body: { title } })
    const added: BoardCard = {
      id: card.id, title: card.title, assigneeIds: [], labelIds: [], priority: null, startDate: null, dueDate: null, coverId: null,
      commentCount: 0, attachmentCount: 0, checkDone: 0, checkTotal: 0, hasDescription: false, repeat: null,
    }
    // Card baru belum punya isian apa pun; jangan sampai langsung tersembunyi.
    if (late || (who !== null && who !== 0) || !matches(added, applied)) showAll()
    // Refetch bisa sudah membawa card ini lebih dulu.
    await patch((old) =>
      listOf(old, added.id) ? old : { ...old, lists: old.lists.map((l) => (l.id === listId ? { ...l, cards: [...l.cards, added] } : l)) })
  }

  async function addList(name: string) {
    const list = await api<BoardList>(`/api/boards/${board.id}/lists`, { method: 'POST', body: { name } })
    // List pertama mengganti panel kosong; isian tetap terbuka supaya bisa lanjut mengetik.
    if (board.lists.length === 0) setAddingList(true)
    await patch((old) => ({ ...old, lists: [...old.lists.filter((l) => l.id !== list.id), list] }))
  }

  const removeList = useMutation({
    mutationFn: (listId: number) => api<void>(`/api/lists/${listId}`, { method: 'DELETE' }),
    onSuccess: () => heading.current?.focus(),
    onError: (e) => {
      notifications.show({ color: 'red', title: 'List tidak terhapus', message: e.message, closeButtonProps: { 'aria-label': 'Tutup' } })
    },
    onSettled: refresh,
  })

  const archiveList = useMutation({
    mutationFn: (listId: number) => api<void>(`/api/lists/${listId}/archive`, { method: 'POST' }),
    onSuccess: () => setArchiving(undefined),
    onSettled: refresh,
  })

  const removeBoard = useMutation({
    mutationFn: () => api<void>(`/api/boards/${board.id}`, { method: 'DELETE' }),
    onSuccess: async () => {
      await client.cancelQueries({ queryKey: ['workspaces'] })
      client.setQueryData<WorkspaceSummary[]>(['workspaces'], (old) =>
        old?.map((w) => ({ ...w, boards: w.boards.filter((b) => b.id !== board.id) })))
      navigate('/', { replace: true })
      client.removeQueries({ queryKey })
      void client.invalidateQueries({ queryKey: ['workspaces'] })
    },
  })

  const sensors = useSensors(
    useSensor(MouseSensor, { activationConstraint: { distance: 5 } }),
    // Di layar sentuh, geser biasa tetap menggulir; tahan sebentar untuk mengangkat.
    useSensor(TouchSensor, { activationConstraint: { delay: 250, tolerance: 5 } }),
    useSensor(KeyboardSensor, {
      coordinateGetter: keyboardCoordinates,
      keyboardCodes: { start: ['Space'], cancel: ['Escape'], end: ['Space', 'Enter', 'Tab'] },
    }),
  )

  function onDragOver({ active, over }: DragOverEvent) {
    if (!over || isList(active.id)) return
    setDrag((d) => d && { ...d, draft: hover(d.draft, numberOf(active.id), over.id) })
  }

  function onDragEnd({ active, over }: DragEndEvent) {
    setDrag(null)
    if (!drag || !over) return
    const id = numberOf(active.id)
    if (isList(active.id)) {
      const ids = drag.draft.lists.map((l) => l.id)
      const from = ids.indexOf(id)
      const to = ids.indexOf(numberOf(over.id))
      if (to >= 0 && from !== to) move({ listId: id, beforeListId: nextId(arrayMove(ids, from, to), id) })
      return
    }
    const overId = isList(over.id) ? null : numberOf(over.id)
    const dropped = dropCard(drag.origin, hover(drag.draft, id, over.id), id, overId, visible)
    if (dropped) move(dropped)
  }

  const dragging = drag ? (isList(drag.key) ? 'list' : 'card') : null
  const held = dragging === 'card' ? listOf(view, numberOf(drag!.key)) : undefined
  const heldCard = held?.cards.find((c) => c.id === numberOf(drag!.key))

  return (
    <Stack gap={0} className="board">
      {error}
      <Box px="lg" pt="md" pb="sm" className="boardhead">
        <Group justify="space-between" align="center" wrap="nowrap">
          <Box miw={0}>
            <Text size="xs" c="dimmed" fw={600} truncate>{board.workspaceName}</Text>
            <Group gap={6} wrap="nowrap">
              <Title order={1} className="boardtitle" lineClamp={2} title={board.name} ref={heading} tabIndex={-1}>{board.name}</Title>
              <Menu position="bottom-start">
                <Menu.Target>
                  <ActionIcon variant="subtle" color="gray" aria-label="Menu board" flex="none"><IconDots size={18} /></ActionIcon>
                </Menu.Target>
                <Menu.Dropdown>
                  <Menu.Item leftSection={<IconPencil size={15} />} onClick={() => setRenaming({ kind: 'board' })}>Ganti nama board</Menu.Item>
                  <Menu.Item leftSection={<IconTemplate size={15} />} onClick={() => setTemplates({ opened: true })}>Template</Menu.Item>
                  <Menu.Item leftSection={<IconArchive size={15} />} onClick={() => setArchive(true)}>Arsip</Menu.Item>
                  {board.role === 'owner' && (
                    <Menu.Item color="red" leftSection={<IconTrash size={15} />} onClick={() => { removeBoard.reset(); setDeleting(true) }}>Hapus board</Menu.Item>
                  )}
                </Menu.Dropdown>
              </Menu>
            </Group>
          </Box>
          <Group gap="sm" wrap="nowrap" flex="none">
            <Presence online={online} connected={connected} />
            {board.role === 'owner' && (
              <>
                <Button component={Link} to={`/w/${board.workspaceId}`} visibleFrom="sm" leftSection={<IconUserPlus size={16} />}>Undang</Button>
                <ActionIcon component={Link} to={`/w/${board.workspaceId}`} hiddenFrom="sm" size={34} aria-label="Undang"><IconUserPlus size={18} /></ActionIcon>
              </>
            )}
          </Group>
        </Group>
        {lists.length > 0 && (
          <Group mt="sm" gap="sm" justify="space-between">
            <Group gap={6} role="group" className="filters" aria-label="Saring card">
              <Filters labels={board.labels} picked={applied} onChange={setFilter} />
              {board.members.map((m) => (
                <UnstyledButton key={m.id} className="who" aria-pressed={who === m.id} aria-label={`Card ${m.name}`} onClick={() => setWho(who === m.id ? null : m.id)}>
                  <Person id={m.id} name={m.name} size={28} aria-hidden />
                </UnstyledButton>
              ))}
              <Button size="xs" variant={who === 0 ? 'filled' : 'default'} leftSection={<IconUserOff size={14} />} aria-pressed={who === 0} onClick={() => setWho(who === 0 ? null : 0)}>
                Belum dipegang
              </Button>
              <Button size="xs" color="red.9" variant={late ? 'filled' : 'default'} leftSection={<IconAlertTriangle size={14} />} aria-pressed={late} onClick={() => setLate(!late)}>
                Terlambat
              </Button>
            </Group>
            <Group gap="sm" w={{ base: '100%', sm: 300 }} wrap="nowrap">
              <Progress.Root size={8} flex={1} aria-hidden="true">
                {lists.map((l, i) => l.cards.length > 0 && (
                  <Tooltip key={l.id} label={`${l.name}: ${l.cards.length}`}>
                    <Progress.Section value={(l.cards.length / total) * 100} color={colorOf(i) === 'gray' ? 'gray.4' : colorOf(i)} />
                  </Tooltip>
                ))}
              </Progress.Root>
              <Text size="xs" c="dimmed" style={{ whiteSpace: 'nowrap' }}>
                {total === 0 ? 'Belum ada card' : doneId ? `${lists[lists.length - 1].cards.length} dari ${total} selesai` : `${total} card`}
              </Text>
            </Group>
          </Group>
        )}
      </Box>

      {lists.length === 0 ? (
        <Box p={{ base: 'md', sm: 'xl' }}>
          <Paper withBorder p="xl" maw={520}>
            <Text fw={700}>Belum ada list</Text>
            <Text size="sm" c="dimmed" mt={4} mb="md">
              Mulai dengan tahapan kerjamu, misalnya "Belum mulai", "Dikerjakan", lalu "Selesai". List paling kanan dianggap selesai.
            </Text>
            <QuickAdd label="Nama list baru" placeholder="Nama list, lalu Enter" maxLength={100} onAdd={addList} />
          </Paper>
        </Box>
      ) : (
        <DndContext
          sensors={sensors}
          collisionDetection={collisionFor(view)}
          accessibility={{ announcements: announcementsFor(view), screenReaderInstructions: instructions }}
          onDragStart={({ active }) => setDrag({ key: active.id, origin: saved, draft: saved })}
          onDragOver={onDragOver}
          onDragEnd={onDragEnd}
          onDragCancel={() => setDrag(null)}
        >
          <ScrollArea type="auto" className="lanes" offsetScrollbars="x">
            <Group align="flex-start" gap="md" wrap="nowrap" className="lanerow">
              <SortableContext items={lists.map((l) => `l${l.id}`)} strategy={horizontalListSortingStrategy}>
                {lists.map((l, i) => (
                  <ListColumn
                    key={l.id}
                    list={l}
                    cards={l.cards.filter((c) => `c${c.id}` === drag?.key || visible(c, l.id))}
                    color={colorOf(i)}
                    done={l.id === doneId}
                    today={today}
                    names={names}
                    labels={labels}
                    dragging={dragging}
                    holding={held?.id === l.id}
                    highlighted={highlighted}
                    onOpen={card.show}
                    onAdd={(title) => addCard(l.id, title)}
                    onTemplate={() => setTemplates({ opened: true, list: l })}
                    onRename={() => setRenaming({ kind: 'list', list: l })}
                    onArchive={() => { archiveList.reset(); setArchiving(l) }}
                    onDelete={() => removeList.mutate(l.id)}
                  />
                ))}
              </SortableContext>
              {addingList ? (
                <Box className="newlist">
                  <QuickAdd
                    label="Nama list baru"
                    placeholder="Nama list, lalu Enter"
                    maxLength={100}
                    onAdd={addList}
                    onClose={(byKeyboard) => {
                      setAddingList(false)
                      if (byKeyboard) requestAnimationFrame(() => addListButton.current?.focus())
                    }}
                  />
                </Box>
              ) : (
                <Tooltip label="Tambah list">
                  <ActionIcon ref={addListButton} variant="subtle" color="gray" size={40} aria-label="Tambah list" flex="none" onClick={() => setAddingList(true)}>
                    <IconPlus size={18} />
                  </ActionIcon>
                </Tooltip>
              )}
            </Group>
          </ScrollArea>
          <DragOverlay dropAnimation={reduce ? null : undefined}>
            {/* Dibungkus: dnd-kit mengukur anak pertama, dan kemiringan card mengacaukan arah panah. */}
            {heldCard && <div><CardFace card={heldCard} done={held!.id === doneId} today={today} names={names} labels={labels} lifted /></div>}
          </DragOverlay>
        </DndContext>
      )}

      <Drawer.Root
        opened={card.opened}
        onClose={card.close}
        closeOnEscape={!nested} // Escape di dialog konfirmasi hanya menutup dialog itu
        position="right"
        size="min(860px, 100%)"
        returnFocus={false}
      >
        <Drawer.Overlay backgroundOpacity={0.35} blur={2} />
        <Drawer.Content aria-label="Detail card">
          <Drawer.Body p={{ base: 'md', sm: 'lg' }}>
            <Suspense fallback={<CardSkeleton />}>
              <CardDrawer
                key={card.cardId}
                board={board}
                view={saved}
                cardId={card.cardId}
                onClose={card.close}
                onNested={setNested}
                onMove={(listId) => move({ cardId: card.cardId, listId, beforeCardId: null })}
              />
            </Suspense>
          </Drawer.Body>
        </Drawer.Content>
      </Drawer.Root>
      <Modal opened={!!renaming} onClose={() => setRenaming(undefined)} title={<Text fw={700}>{renaming?.kind === 'list' ? 'Ganti nama list' : 'Ganti nama board'}</Text>}>
        {renaming && (
          <NameForm
            label={renaming.kind === 'list' ? 'Nama list' : 'Nama board'}
            initial={renaming.kind === 'list' ? renaming.list.name : board.name}
            submit="Simpan"
            create={async (name) => {
              const path = renaming.kind === 'list' ? `/api/lists/${renaming.list.id}` : `/api/boards/${board.id}`
              await api<void>(path, { method: 'PATCH', body: { name } })
              await refresh()
            }}
            onDone={() => setRenaming(undefined)}
          />
        )}
      </Modal>
      <Templates board={board} {...templates} onClose={() => setTemplates((old) => ({ ...old, opened: false }))} onUse={addFromTemplate} />
      <Archive boardId={board.id} opened={archive} onClose={() => setArchive(false)} />
      <Modal opened={!!archiving} onClose={() => setArchiving(undefined)} title={<Text fw={700}>Arsipkan semua card di {archiving?.name}?</Text>}>
        <Text size="sm">Semua card di list ini, termasuk yang sedang tersaring, pindah ke arsip. Kamu bisa mengembalikannya kapan saja dari menu board.</Text>
        <Box mt="sm"><ErrorText error={archiveList.error} /></Box>
        <Group justify="flex-end" mt="lg" gap="sm">
          <Button variant="default" data-autofocus onClick={() => setArchiving(undefined)}>Batal</Button>
          <BusyButton busy={archiveList.isPending} onClick={() => archiveList.mutate(archiving!.id)}>Arsipkan</BusyButton>
        </Group>
      </Modal>
      <Modal opened={deleting} onClose={() => setDeleting(false)} title={<Text fw={700}>Hapus board {board.name}?</Text>}>
        <Text size="sm">Semua list, card, komentar, dan file di board ini ikut terhapus dan tidak bisa dikembalikan.</Text>
        <Box mt="sm"><ErrorText error={removeBoard.error} /></Box>
        <Group justify="flex-end" mt="lg" gap="sm">
          <Button variant="default" data-autofocus onClick={() => setDeleting(false)}>Batal</Button>
          <BusyButton color="red.9" busy={removeBoard.isPending} onClick={() => removeBoard.mutate()}>Hapus board</BusyButton>
        </Group>
      </Modal>
    </Stack>
  )
}
