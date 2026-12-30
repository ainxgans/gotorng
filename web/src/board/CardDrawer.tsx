import '@mantine/dates/styles.css'
import 'dayjs/locale/id'
import { Alert, Button, CloseButton, Grid, Group, Modal, Paper, Select, SimpleGrid, Stack, Tabs, Text, Textarea, Timeline, Typography } from '@mantine/core'
import { DatePickerInput } from '@mantine/dates'
import { notifications } from '@mantine/notifications'
import { IconArrowRight, IconCalendarEvent, IconHistory, IconMessageCircle, IconPencil, IconPlus, IconTrash } from '@tabler/icons-react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useCallback, useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react'
import Markdown, { type Components } from 'react-markdown'
import { useBlocker } from 'react-router'
import { api, ApiError, useMe } from '../api'
import { Person } from '../Person'
import type { Board, Card, CardComment, CardDetail } from '../types'
import { BusyButton, CardSkeleton, ConfirmButton, ErrorText, LoadError } from '../ui'
import { activityText, formatWhen } from './activity'
import { discard, edit, isDirty, patchBody, rebase, settle, sync, type CardFields, type Drafts, type Field } from './cardDraft'
import { listOf } from './dnd'

type Props = {
  board: Board
  view: Board // board dengan pemindahan yang masih dikirim
  cardId: number
  onClose: () => void
  onMove: (listId: number) => void
  onNested: (open: boolean) => void // ada dialog konfirmasi di atas drawer
}

export default function CardDrawer({ cardId, onClose, ...props }: Props) {
  const query = useQuery({ queryKey: ['card', cardId], queryFn: () => api<CardDetail>(`/api/cards/${cardId}`) })
  const gone = query.error instanceof ApiError && query.error.status === 404
  const detail = query.data

  if (detail && detail.card.boardId === props.board.id) {
    const error = query.isError && !gone && <LoadError error={query.error} onRetry={() => query.refetch()} />
    return <CardForm {...props} detail={detail} gone={gone} error={error} onClose={onClose} />
  }
  return (
    <>
      <Group justify="flex-end" mb="md">
        <CloseButton size="lg" aria-label="Tutup" onClick={onClose} />
      </Group>
      {detail || gone ? (
        <Stack align="flex-start">
          <Text fw={700}>Card ini tidak ada di board ini.</Text>
          <Button variant="light" onClick={onClose}>Kembali ke board</Button>
        </Stack>
      ) : query.isError ? (
        <LoadError error={query.error} onRetry={() => query.refetch()} />
      ) : (
        <CardSkeleton />
      )}
    </>
  )
}

type FormState = {
  drafts: Drafts
  conflicts: Field[]
  errors: Partial<Record<Field | 'comment', string>>
  saving: number // simpanan yang antre atau sedang dikirim
  busy: { description?: boolean; comment?: boolean } // untuk tombol Simpan dan Kirim
  deleted: boolean
  left: boolean // card dihapus sendiri, drawer sedang ditutup
  comment: string
}

const emptyState: FormState = { drafts: {}, conflicts: [], errors: {}, saving: 0, busy: {}, deleted: false, left: false, comment: '' }

/** State yang juga bisa dibaca seketika oleh antrean simpan dan penjaga navigasi. */
function useLiveState() {
  const ref = useRef(emptyState)
  const [state, setState] = useState(emptyState)
  const update = useCallback((change: (old: FormState) => Partial<FormState>) => {
    ref.current = { ...ref.current, ...change(ref.current) }
    setState(ref.current)
  }, [])
  return [state, ref, update] as const
}

const unsaved = (s: FormState) => isDirty(s.drafts) || s.comment.trim() !== ''

const links: Components = {
  // URL berbahaya (mis. javascript:) sudah dikosongkan react-markdown; jangan jadikan link.
  a: ({ href, children, title }) =>
    href ? <a href={href} title={title} target="_blank" rel="noopener noreferrer">{children}</a> : <span>{children}</span>,
}

const dateText = new Intl.DateTimeFormat('id-ID', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' })
const kindIcons: Record<string, typeof IconPlus> = {
  card_created: IconPlus, card_moved: IconArrowRight, comment_added: IconMessageCircle, card_updated: IconPencil,
}

function CardForm({ board, view, detail, gone, error, onClose, onMove, onNested }: Omit<Props, 'cardId'> & {
  detail: CardDetail
  gone: boolean
  error: ReactNode
}) {
  const client = useQueryClient()
  const me = useMe().data!
  const { card } = detail
  const queryKey = ['card', card.id]
  const [state, live, update] = useLiveState()
  const queue = useRef(Promise.resolve())
  const closeButton = useRef<HTMLButtonElement>(null)
  const editButton = useRef<HTMLButtonElement>(null)
  const commentInput = useRef<HTMLTextAreaElement>(null)
  const [confirming, setConfirming] = useState(false)

  const latest = () => client.getQueryData<CardDetail>(queryKey)?.card ?? card
  const drafts = state.saving ? state.drafts : sync(state.drafts, card)
  const deleted = !state.left && (state.deleted || gone)
  const values: CardFields = {
    title: drafts.title ? drafts.title.value : card.title,
    description: drafts.description ? drafts.description.value : card.description,
    assigneeId: drafts.assigneeId ? drafts.assigneeId.value : card.assigneeId,
    dueDate: drafts.dueDate ? drafts.dueDate.value : card.dueDate,
  }

  async function refresh(change: (old: CardDetail) => CardDetail) {
    await client.cancelQueries({ queryKey })
    client.setQueryData<CardDetail>(queryKey, (old) => old && change(old))
    for (const key of [queryKey, ['board', board.id], ['workspaces']]) void client.invalidateQueries({ queryKey: key })
  }

  function enqueue(job: () => Promise<void>, button?: 'description' | 'comment') {
    update((s) => ({ saving: s.saving + 1, busy: button ? { ...s.busy, [button]: true } : s.busy }))
    queue.current = queue.current.then(job).finally(() =>
      update((s) => ({ saving: s.saving - 1, busy: button ? { ...s.busy, [button]: false } : s.busy })))
  }

  function change<K extends Field>(field: K, value: CardFields[K]) {
    update((s) => ({
      drafts: edit(s.saving ? s.drafts : sync(s.drafts, latest()), latest(), field, value),
      errors: { ...s.errors, [field]: undefined },
    }))
  }

  const drop = (field: Field) =>
    update((s) => ({ drafts: discard(s.drafts, field), conflicts: s.conflicts.filter((f) => f !== field), errors: { ...s.errors, [field]: undefined } }))

  function save(field: Field) {
    enqueue(async () => {
      const { drafts, conflicts, deleted, left } = live.current
      const draft = drafts[field]
      if (!draft || deleted || left || conflicts.includes(field)) return
      if (draft.value === draft.base) return drop(field)
      try {
        const saved = await api<Card>(`/api/cards/${card.id}`, { method: 'PATCH', body: patchBody(latest(), drafts, field) })
        await refresh((old) => ({ ...old, card: saved }))
        update((s) => ({ drafts: settle(s.drafts, field, draft, saved), errors: { ...s.errors, [field]: undefined } }))
      } catch (e) {
        if (e instanceof ApiError && e.status === 409) {
          const current: Card = e.data.card
          await refresh((old) => ({ ...old, card: current }))
          // Sudah sama dan tidak ada ketikan baru: tidak ada yang perlu dipilih.
          if (current[field] === draft.value && live.current.drafts[field]?.value === draft.value) drop(field)
          else update((s) => ({ conflicts: [...s.conflicts, field] }))
        } else if (e instanceof ApiError && e.status === 404) {
          update(() => ({ deleted: true }))
        } else {
          // Pilihan dikembalikan; teks dibiarkan supaya tidak hilang.
          if (field === 'assigneeId' || field === 'dueDate') drop(field)
          update((s) => ({ errors: { ...s.errors, [field]: (e as Error).message } }))
        }
      }
    }, field === 'description' ? field : undefined)
  }

  function pick<K extends 'assigneeId' | 'dueDate'>(field: K, value: CardFields[K]) {
    change(field, value)
    save(field)
  }

  function commitTitle() {
    const draft = live.current.drafts.title
    if (!draft || live.current.conflicts.includes('title')) return
    const title = draft.value.trim()
    if (!title) return drop('title')
    change('title', title)
    save('title')
  }

  function sendComment(e: FormEvent) {
    e.preventDefault()
    if (live.current.busy.comment || !live.current.comment.trim()) return
    enqueue(async () => {
      const body = live.current.comment
      try {
        const created = await api<CardComment>(`/api/cards/${card.id}/comments`, { method: 'POST', body: { body } })
        await refresh((old) =>
          old.comments.some((c) => c.id === created.id) ? old : { ...old, comments: [...old.comments, created] })
        update((s) => ({ comment: '', errors: { ...s.errors, comment: undefined } }))
      } catch (e) {
        if (e instanceof ApiError && e.status === 404) update(() => ({ deleted: true }))
        else update((s) => ({ errors: { ...s.errors, comment: (e as Error).message } }))
      }
    }, 'comment')
  }

  const deleteComment = useMutation({
    mutationFn: (id: number) => api<void>(`/api/comments/${id}`, { method: 'DELETE' }),
    onSuccess: (_, id) => refresh((old) => ({ ...old, comments: old.comments.filter((c) => c.id !== id) })),
    onError: (e) => {
      notifications.show({ color: 'red', title: 'Komentar tidak terhapus', message: e.message, closeButtonProps: { 'aria-label': 'Tutup' } })
      void client.invalidateQueries({ queryKey })
    },
  })

  const remove = useMutation({
    mutationFn: () =>
      api<void>(`/api/cards/${card.id}`, { method: 'DELETE' }).catch((e) => {
        if (!(e instanceof ApiError && e.status === 404)) throw e
      }),
    onSuccess: async () => {
      update(() => ({ left: true }))
      await client.cancelQueries({ queryKey: ['board', board.id] })
      client.setQueryData<Board>(['board', board.id], (old) =>
        old && { ...old, lists: old.lists.map((l) => ({ ...l, cards: l.cards.filter((c) => c.id !== card.id) })) })
      onClose()
      void client.invalidateQueries({ queryKey: ['board', board.id] })
      void client.invalidateQueries({ queryKey: ['workspaces'] })
    },
  })

  const path = `/b/${board.id}/c/${card.id}`
  const blocker = useBlocker(({ currentLocation, nextLocation }) =>
    !live.current.left && currentLocation.pathname === path && nextLocation.pathname !== path &&
    (live.current.saving > 0 || unsaved(live.current)))
  const blocked = blocker.state === 'blocked'
  // Selagi masih ada yang dikirim, tunggu dulu; kalau semuanya tersimpan, langsung pergi.
  const asking = blocked && state.saving === 0 && unsaved(state)

  useEffect(() => {
    if (blocker.state === 'blocked' && state.saving === 0 && !unsaved(state)) blocker.proceed()
  }, [blocker, state])

  useEffect(() => {
    const warn = (e: BeforeUnloadEvent) => { if (unsaved(live.current)) e.preventDefault() }
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [live])

  useEffect(() => {
    // Skeleton yang tadinya memegang fokus sudah diganti.
    const frame = requestAnimationFrame(() => {
      if (document.activeElement === document.body) closeButton.current?.focus()
    })
    return () => cancelAnimationFrame(frame)
  }, [])

  useEffect(() => {
    if (!confirming) return
    onNested(true)
    return () => onNested(false)
  }, [confirming, onNested])

  const editing = !!drafts.description
  const wasEditing = useRef(editing)
  useEffect(() => {
    if (wasEditing.current && !editing && document.activeElement === document.body) editButton.current?.focus()
    wasEditing.current = editing
  }, [editing])

  const listId = listOf(view, card.id)?.id ?? card.listId
  const memberName = (id: number | null) => board.members.find((m) => m.id === id)?.name ?? (id === null ? 'Belum ada' : 'Anggota')

  function conflict(field: Field, latestText?: string) {
    const draft = drafts[field]
    if (!draft || !state.conflicts.includes(field) || deleted) return null
    return (
      <Alert color="yellow" role="alert" className="conflict" title="Card sudah diubah orang lain">
        <Text size="sm">
          {card[field] === draft.base ? 'Perubahan mereka ada di bagian lain. Punyamu belum tersimpan.' : 'Punyamu belum tersimpan.'}
          {latestText !== undefined && <> Versi terbaru: <b>{latestText}</b></>}
        </Text>
        <Group gap="xs" mt="xs">
          <Button
            size="xs"
            onClick={() => {
              update((s) => ({ drafts: rebase(s.drafts, latest(), field), conflicts: s.conflicts.filter((f) => f !== field) }))
              save(field)
            }}
          >
            Simpan versi saya
          </Button>
          <Button size="xs" variant="default" onClick={() => drop(field)}>Pakai versi terbaru</Button>
        </Group>
      </Alert>
    )
  }

  const fieldError = (field: Field | 'comment') =>
    state.errors[field] && <Alert color="red" role="alert">{state.errors[field]}</Alert>

  const description = card.description
    ? <Typography fz="sm" className="markdown"><Markdown components={links}>{card.description}</Markdown></Typography>
    : <Text size="sm" c="dimmed">Belum ada deskripsi.</Text>

  return (
    <>
      {error}
      {deleted && <Alert color="red" role="alert" mb="md">Card ini sudah dihapus. Salin tulisanmu kalau masih perlu.</Alert>}
      <Group wrap="nowrap" align="flex-start" mb="lg">
        <Textarea
          variant="unstyled"
          className="cardtitle"
          flex={1}
          autosize
          aria-label="Judul"
          maxLength={200}
          readOnly={deleted}
          value={values.title}
          onChange={(e) => change('title', e.currentTarget.value.replace(/\n/g, ' '))}
          onBlur={commitTitle}
          onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); e.currentTarget.blur() } }}
        />
        <CloseButton ref={closeButton} size="lg" aria-label="Tutup" onClick={onClose} />
      </Group>
      {(state.conflicts.includes('title') || state.errors.title) && (
        <Stack gap="xs" mb="md">{conflict('title', card.title)}{fieldError('title')}</Stack>
      )}
      <Grid gap="xl">
        <Grid.Col span={{ base: 12, sm: deleted ? 12 : 8 }} order={{ base: 2, sm: 1 }}>
          <Group justify="space-between" mb={6} mih={26}>
            <Text fw={700} size="sm">Deskripsi</Text>
            {!editing && !deleted && (
              <Button ref={editButton} size="compact-sm" variant="subtle" leftSection={<IconPencil size={14} />} onClick={() => change('description', card.description)}>
                Ubah
              </Button>
            )}
          </Group>
          {editing ? (
            <Stack gap="xs">
              <SimpleGrid cols={{ base: 1, sm: state.conflicts.includes('description') ? 2 : 1 }} spacing="sm">
                <Textarea
                  autoFocus
                  autosize
                  minRows={6}
                  maxRows={20}
                  maxLength={20000}
                  readOnly={deleted}
                  aria-label="Deskripsi"
                  description={state.conflicts.includes('description') ? 'Versi kamu' : undefined}
                  value={values.description}
                  onChange={(e) => change('description', e.currentTarget.value)}
                />
                {state.conflicts.includes('description') && (
                  <div>
                    <Text size="xs" c="dimmed" mb={5}>Versi terbaru</Text>
                    <Paper withBorder p="xs" className="latest">
                      <Text size="sm" className="pre">{card.description || 'Kosong'}</Text>
                    </Paper>
                  </div>
                )}
              </SimpleGrid>
              {conflict('description')}
              {fieldError('description')}
              {!deleted && !state.conflicts.includes('description') && (
                <Group gap="xs">
                  <BusyButton size="xs" busy={!!state.busy.description} onClick={() => save('description')}>Simpan</BusyButton>
                  <Button size="xs" variant="default" onClick={() => drop('description')}>Batal</Button>
                </Group>
              )}
            </Stack>
          ) : description}

          <Tabs defaultValue="komentar" mt="xl">
            <Tabs.List mb="md">
              <Tabs.Tab value="komentar" leftSection={<IconMessageCircle size={15} />}>Komentar ({detail.comments.length})</Tabs.Tab>
              <Tabs.Tab value="riwayat" leftSection={<IconHistory size={15} />}>Riwayat</Tabs.Tab>
            </Tabs.List>
            <Tabs.Panel value="komentar">
              <Stack>
                {detail.comments.length === 0 && <Text size="sm" c="dimmed">Belum ada komentar.</Text>}
                {detail.comments.map((c) => (
                  <Group key={c.id} wrap="nowrap" align="flex-start" gap="sm">
                    <Person id={c.userId} name={c.userName} size={32} aria-hidden />
                    <Paper className="bubble" p="sm" flex={1} miw={0}>
                      <Group gap={8} justify="space-between" wrap="nowrap" align="flex-start">
                        <Group gap={8}>
                          <Text size="sm" fw={600}>{c.userName}</Text>
                          <Text size="xs" c="dimmed">{formatWhen(c.createdAt)}</Text>
                        </Group>
                        {!deleted && (c.userId === me.id || board.role === 'owner') && (
                          <ConfirmButton
                            label="Hapus"
                            ariaLabel={`Hapus komentar ${c.userName}`}
                            title="Hapus komentar?"
                            pending={deleteComment.isPending && deleteComment.variables === c.id}
                            onConfirm={() => deleteComment.mutate(c.id)}
                            focusAfter={commentInput}
                            onOpenChange={onNested}
                          >
                            Komentar yang dihapus tidak bisa dikembalikan.
                          </ConfirmButton>
                        )}
                      </Group>
                      <Text size="sm" mt={2} className="pre">{c.body}</Text>
                    </Paper>
                  </Group>
                ))}
                {(!deleted || state.comment) && (
                  <form onSubmit={sendComment}>
                    <Group align="flex-start" gap="sm" wrap="nowrap">
                      <Person id={me.id} name={me.name} size={32} aria-hidden />
                      <Stack flex={1} gap="xs">
                        <Textarea
                          ref={commentInput}
                          autosize
                          minRows={2}
                          maxLength={10000}
                          readOnly={deleted || state.busy.comment}
                          placeholder="Tulis komentar"
                          aria-label="Komentar"
                          value={state.comment}
                          onChange={(e) => { const comment = e.currentTarget.value; update(() => ({ comment })) }}
                        />
                        {fieldError('comment')}
                        {!deleted && <BusyButton type="submit" size="xs" busy={!!state.busy.comment} style={{ alignSelf: 'flex-start' }}>Kirim</BusyButton>}
                      </Stack>
                    </Group>
                  </form>
                )}
              </Stack>
            </Tabs.Panel>
            <Tabs.Panel value="riwayat">
              {detail.activities.length === 0 && <Text size="sm" c="dimmed">Belum ada riwayat.</Text>}
              <Timeline bulletSize={26} lineWidth={2} active={detail.activities.length}>
                {detail.activities.map((a) => {
                  const Icon = a.kind === 'card_updated' && a.data?.fields?.includes('dueDate') ? IconCalendarEvent : (kindIcons[a.kind] ?? IconPencil)
                  return (
                    <Timeline.Item key={a.id} bullet={<Icon size={14} />} title={<Text size="sm">{activityText(a.kind, a.data)}</Text>}>
                      <Text size="xs" c="dimmed">{a.userName}, {formatWhen(a.createdAt)}</Text>
                    </Timeline.Item>
                  )
                })}
              </Timeline>
              {detail.activities.length === 50 && <Text size="xs" c="dimmed" mt="sm">Hanya 50 aktivitas terakhir yang ditampilkan.</Text>}
            </Tabs.Panel>
          </Tabs>
        </Grid.Col>
        {!deleted && (
          <Grid.Col span={{ base: 12, sm: 4 }} order={{ base: 1, sm: 2 }}>
            <Stack className="side" gap="md">
              <Select
                label="List"
                allowDeselect={false}
                data={view.lists.map((l) => ({ value: String(l.id), label: l.name }))}
                value={String(listId)}
                onChange={(v) => { if (v && Number(v) !== listId) onMove(Number(v)) }}
              />
              <Select
                label="Penanggung jawab"
                placeholder="Belum ada"
                clearable
                allowDeselect={false}
                clearButtonProps={{ 'aria-label': 'Hapus penanggung jawab' }}
                data={board.members.map((m) => ({ value: String(m.id), label: m.name }))}
                value={values.assigneeId === null ? null : String(values.assigneeId)}
                leftSection={values.assigneeId !== null && <Person id={values.assigneeId} name={memberName(values.assigneeId)} size={20} aria-hidden />}
                renderOption={({ option }) => (
                  <Group gap="xs" wrap="nowrap"><Person id={Number(option.value)} name={option.label} size={22} aria-hidden />{option.label}</Group>
                )}
                onChange={(v) => pick('assigneeId', v === null ? null : Number(v))}
              />
              {conflict('assigneeId', memberName(card.assigneeId))}
              {fieldError('assigneeId')}
              <DatePickerInput
                label="Deadline"
                placeholder="Belum ada"
                locale="id"
                valueFormat="D MMMM YYYY"
                clearable
                clearButtonProps={{ 'aria-label': 'Hapus deadline' }}
                ariaLabels={{
                  previousMonth: 'Bulan sebelumnya', nextMonth: 'Bulan berikutnya', monthLevelControl: 'Pilih bulan',
                  previousYear: 'Tahun sebelumnya', nextYear: 'Tahun berikutnya', yearLevelControl: 'Pilih tahun',
                  previousDecade: 'Dekade sebelumnya', nextDecade: 'Dekade berikutnya',
                }}
                leftSection={<IconCalendarEvent size={16} />}
                value={values.dueDate}
                onChange={(v) => pick('dueDate', v)}
              />
              {conflict('dueDate', card.dueDate ? dateText.format(new Date(card.dueDate)) : 'Belum ada')}
              {fieldError('dueDate')}
              <Button variant="light" color="red" className="danger" leftSection={<IconTrash size={15} />} onClick={() => { remove.reset(); setConfirming(true) }}>
                Hapus card
              </Button>
            </Stack>
          </Grid.Col>
        )}
      </Grid>

      <Modal opened={confirming} onClose={() => setConfirming(false)} title={<Text fw={700}>Hapus card ini?</Text>}>
        <Text size="sm">Card beserta komentarnya terhapus dan tidak bisa dikembalikan.</Text>
        <Stack mt="sm"><ErrorText error={remove.error} /></Stack>
        <Group justify="flex-end" mt="lg" gap="sm">
          <Button variant="default" data-autofocus onClick={() => setConfirming(false)}>Batal</Button>
          <BusyButton color="red.9" busy={remove.isPending} onClick={() => remove.mutate()}>Hapus card</BusyButton>
        </Group>
      </Modal>
      <Modal opened={asking} onClose={() => blocker.reset?.()} title={<Text fw={700}>Buang tulisan yang belum disimpan?</Text>}>
        <Text size="sm">Perubahan atau komentar di card ini belum tersimpan.</Text>
        <Group justify="flex-end" mt="lg" gap="sm">
          <Button variant="default" data-autofocus onClick={() => blocker.reset?.()}>Lanjut mengubah</Button>
          <Button color="red.9" onClick={() => blocker.proceed?.()}>Buang</Button>
        </Group>
      </Modal>
    </>
  )
}
