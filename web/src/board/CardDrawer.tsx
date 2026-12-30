import '@mantine/dates/styles.css'
import 'dayjs/locale/id'
import { Alert, Button, CloseButton, Grid, Group, Modal, Paper, Select, SimpleGrid, Stack, Tabs, Text, Textarea, Timeline, Typography } from '@mantine/core'
import { DatePickerInput } from '@mantine/dates'
import { useDebouncedValue } from '@mantine/hooks'
import { notifications } from '@mantine/notifications'
import { IconArrowRight, IconCalendarEvent, IconHistory, IconMessageCircle, IconPencil, IconPlus, IconTrash } from '@tabler/icons-react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useCallback, useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react'
import Markdown, { type Components } from 'react-markdown'
import { useBlocker } from 'react-router'
import { api, ApiError, endSession, guardSession, reportError, useMe } from '../api'
import { Person } from '../Person'
import type { Board, Card, CardComment, CardDetail } from '../types'
import { BusyButton, CardSkeleton, ConfirmButton, ErrorText, LoadError } from '../ui'
import { activityText, formatWhen } from './activity'
import { edit, patchBody, rebase, type CardFields, type Field } from './cardDraft'
import {
  begin, closeStep, commitTitle, dropField, emptyState, end, holdsText, onConflict, onDeleted, onFailure, onSaved, saveStep,
  saving, unsaved, viewDrafts, type FlowState, type SaveKey,
} from './cardFlow'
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

/** State yang juga bisa dibaca seketika oleh antrean simpan dan penjaga navigasi. */
function useLiveState() {
  const ref = useRef(emptyState)
  const [state, setState] = useState(emptyState)
  const update = useCallback((change: (old: FlowState) => Partial<FlowState>) => {
    ref.current = { ...ref.current, ...change(ref.current) }
    setState(ref.current)
  }, [])
  return [state, ref, update] as const
}

// URL berbahaya (mis. javascript:) sudah dikosongkan react-markdown; jangan jadikan link.
const outside = (href: string | undefined, children: ReactNode, title?: string) =>
  href ? <a href={href} title={title} target="_blank" rel="noopener noreferrer">{children}</a> : <span>{children}</span>

const links: Components = {
  a: ({ href, children, title, node }) =>
    // Gambar di dalam link sudah jadi link sendiri, jadi link luarnya ditaruh di sebelahnya.
    node?.children.some((c) => c.type === 'element' && c.tagName === 'img')
      ? <>{children} ({outside(href, 'tautan', title)})</>
      : outside(href, children, title),
  // Gambar tidak dimuat otomatis, supaya server luar tidak bisa melacak siapa yang membaca card.
  img: ({ src, alt, title }) => outside(typeof src === 'string' ? src : undefined, alt || 'Gambar', title),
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
  const [expired, setExpired] = useState(false)
  const warned = useRef(false) // peringatan sesi berakhir sudah ditampilkan
  const closeButton = useRef<HTMLButtonElement>(null)
  const editButton = useRef<HTMLButtonElement>(null)
  const commentInput = useRef<HTMLTextAreaElement>(null)
  const assigneeInput = useRef<HTMLInputElement>(null)
  const dueInput = useRef<HTMLButtonElement>(null)
  const [confirming, setConfirming] = useState(false)

  const latest = () => client.getQueryData<CardDetail>(queryKey)?.card ?? card
  const drafts = viewDrafts(state, card)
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

  function enqueue(key: SaveKey, job: () => Promise<void>) {
    update((s) => begin(s, key))
    queue.current = queue.current.then(job).finally(() => update((s) => end(s, key)))
  }

  function failed(key: SaveKey, e: unknown) {
    if (e instanceof ApiError && e.status === 404) return update(onDeleted)
    update((s) => onFailure(s, key, (e as Error).message))
    // Aksi pengguna sendiri boleh memunculkan peringatannya lagi.
    if (e instanceof ApiError && e.status === 401) warned.current = false
    reportError(client, e)
  }

  function change<K extends Field>(field: K, value: CardFields[K]) {
    update((s) => ({
      drafts: edit(viewDrafts(s, latest()), latest(), field, value),
      errors: { ...s.errors, [field]: undefined },
    }))
  }

  const drop = (field: Field) => update((s) => dropField(s, field))

  function save(field: Field) {
    enqueue(field, async () => {
      const step = saveStep(live.current, field)
      if (step === 'drop') return drop(field)
      if (step === 'skip') return
      const sent = live.current.drafts[field]!
      try {
        const saved = await api<Card>(`/api/cards/${card.id}`, { method: 'PATCH', body: patchBody(latest(), live.current.drafts, field) })
        await refresh((old) => ({ ...old, card: saved }))
        update((s) => onSaved(s, field, sent, saved))
      } catch (e) {
        if (!(e instanceof ApiError && e.status === 409)) return failed(field, e)
        const current: Card = e.data.card
        await refresh((old) => ({ ...old, card: current }))
        update((s) => onConflict(s, field, sent, current))
      }
    })
  }

  function pick<K extends 'assigneeId' | 'dueDate'>(field: K, value: CardFields[K]) {
    change(field, value)
    save(field)
  }

  function leaveTitle() {
    const { drafts, send } = commitTitle(live.current)
    update(() => ({ drafts }))
    if (send) save('title')
  }

  function sendComment(e: FormEvent) {
    e.preventDefault()
    if (live.current.pending.comment || !live.current.comment.trim()) return
    enqueue('comment', async () => {
      const body = live.current.comment
      try {
        const created = await api<CardComment>(`/api/cards/${card.id}/comments`, { method: 'POST', body: { body } })
        await refresh((old) =>
          old.comments.some((c) => c.id === created.id) ? old : { ...old, comments: [...old.comments, created] })
        update((s) => ({ comment: '', errors: { ...s.errors, comment: undefined } }))
      } catch (e) {
        failed('comment', e)
      }
    })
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
  const blocker = useBlocker(({ currentLocation, nextLocation }) => {
    const leaving = !live.current.left && currentLocation.pathname === path && nextLocation.pathname !== path
    if (leaving) update(() => ({ failed: false }))
    return leaving && (saving(live.current) > 0 || unsaved(live.current))
  })
  const step = blocker.state === 'blocked' ? closeStep(state) : null
  const asking = step === 'ask'
  const [slow] = useDebouncedValue(step === 'saving', 400) // simpanan cepat tidak memunculkan dialog
  const waiting = step === 'saving' && slow

  useEffect(() => {
    if (blocker.state !== 'blocked') return
    const next = closeStep(state)
    if (next === 'proceed') blocker.proceed()
    if (next === 'stay') blocker.reset()
  }, [blocker, state])

  // 401 latar belakang cukup sekali memperingatkan, supaya tulisan sempat disalin.
  useEffect(() => guardSession(() => {
    if (!holdsText(live.current)) return false
    if (!warned.current) setExpired(true)
    warned.current = true
    return true
  }), [live])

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

  const dialogOpen = confirming || asking || waiting || expired
  useEffect(() => {
    if (!dialogOpen) return
    onNested(true)
    return () => onNested(false)
  }, [dialogOpen, onNested])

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
          onBlur={leaveTitle}
          onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); e.currentTarget.blur() } }}
        />
        <Text size="xs" c="dimmed" role="status" mt={8} flex="none">{saving(state) > 0 && 'Menyimpan…'}</Text>
        <CloseButton ref={closeButton} size="lg" aria-label="Tutup" onClick={onClose} />
      </Group>
      {(state.conflicts.includes('title') || state.errors.title) && (
        <Stack gap="xs" mb="md" align="flex-start">
          {conflict('title', card.title)}
          {fieldError('title')}
          {state.errors.title && !state.conflicts.includes('title') && !deleted && (
            <Button size="xs" variant="default" onClick={leaveTitle}>Coba lagi</Button>
          )}
        </Stack>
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
                  <BusyButton size="xs" busy={!!state.pending.description} onClick={() => save('description')}>Simpan</BusyButton>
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
                          readOnly={deleted || !!state.pending.comment}
                          placeholder="Tulis komentar"
                          aria-label="Komentar"
                          value={state.comment}
                          onChange={(e) => { const comment = e.currentTarget.value; update(() => ({ comment })) }}
                        />
                        {fieldError('comment')}
                        {!deleted && <BusyButton type="submit" size="xs" busy={!!state.pending.comment} style={{ alignSelf: 'flex-start' }}>Kirim</BusyButton>}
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
                ref={assigneeInput}
                label="Penanggung jawab"
                placeholder="Belum ada"
                clearable
                allowDeselect={false}
                // Harus undefined: focus trap Mantine juga melewati aria-hidden="false".
                clearButtonProps={{ 'aria-label': 'Hapus penanggung jawab', 'aria-hidden': undefined, tabIndex: 0 }}
                onClear={() => assigneeInput.current?.focus()}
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
                ref={dueInput}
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
                onChange={(v) => {
                  pick('dueDate', v)
                  if (v === null) dueInput.current?.focus() // tombol hapusnya ikut hilang
                }}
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
      <Modal opened={waiting} onClose={() => blocker.reset?.()} title={<Text fw={700}>Masih menyimpan…</Text>}>
        <Text size="sm">Card ditutup sendiri setelah tersimpan. Kalau ditutup sekarang, perubahan yang belum terkirim bisa hilang.</Text>
        <Group justify="flex-end" mt="lg" gap="sm">
          <Button variant="default" data-autofocus onClick={() => blocker.reset?.()}>Tetap di sini</Button>
          <Button color="red.9" onClick={() => blocker.proceed?.()}>Tutup tanpa menunggu</Button>
        </Group>
      </Modal>
      <Modal opened={expired} onClose={() => setExpired(false)} title={<Text fw={700}>Sesimu sudah berakhir</Text>}>
        <Text size="sm">Tulisanmu belum tersimpan. Salin dulu kalau masih perlu, karena masuk lagi akan menghapusnya dari layar.</Text>
        <Group justify="flex-end" mt="lg" gap="sm">
          <Button variant="default" data-autofocus onClick={() => setExpired(false)}>Salin dulu</Button>
          <Button onClick={() => endSession(client)}>Masuk lagi</Button>
        </Group>
      </Modal>
    </>
  )
}
