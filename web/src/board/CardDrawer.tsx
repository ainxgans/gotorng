import '@mantine/dates/styles.css'
import 'dayjs/locale/id'
import { Alert, Button, CloseButton, Group, Modal, MultiSelect, Paper, Select, SimpleGrid, Stack, Tabs, Text, Textarea, Timeline } from '@mantine/core'
import { DatePickerInput } from '@mantine/dates'
import { useDebouncedValue } from '@mantine/hooks'
import { notifications } from '@mantine/notifications'
import { IconArchive, IconArchiveOff, IconArrowRight, IconCalendarEvent, IconFlag, IconHistory, IconListCheck, IconMessageCircle, IconPaperclip, IconPencil, IconPlus, IconRepeat, IconTag, IconTemplate, IconTrash, IconUser } from '@tabler/icons-react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useCallback, useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { useBlocker } from 'react-router'
import { api, ApiError, endSession, guardSession, reportError, useMe } from '../api'
import { Person } from '../Person'
import type { Board, Card, CardComment, CardDetail, CardFile, Repeat } from '../types'
import { BusyButton, CardSkeleton, ConfirmButton, ErrorText, LoadError } from '../ui'
import { activityText, formatWhen } from './activity'
import { edit, patchBody, rebase, type CardFields, type Field } from './cardDraft'
import {
  begin, closeStep, commitTitle, dropField, emptyState, end, holdsText, onConflict, onDeleted, onFailure, onSaved, saveStep,
  saving, unsaved, viewDrafts, type FlowState, type SaveKey,
} from './cardFlow'
import { useSeen } from '../inbox'
import { listOf } from './dnd'
import { Editor } from './Editor'
import { Checklist, Files, LabelPicker, type Act } from './Extras'
import { keepLines } from './markdown'
import { priorities, priorityOf, repeats } from './props'
import { Rendered } from './Rendered'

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

const dateText = new Intl.DateTimeFormat('id-ID', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' })
const datePicker = {
  placeholder: 'Belum ada',
  locale: 'id',
  valueFormat: 'D MMM YYYY',
  clearable: true,
  leftSection: <IconCalendarEvent size={16} />,
  leftSectionWidth: 32,
  rightSectionWidth: 28,
  ariaLabels: {
    previousMonth: 'Bulan sebelumnya', nextMonth: 'Bulan berikutnya', monthLevelControl: 'Pilih bulan',
    previousYear: 'Tahun sebelumnya', nextYear: 'Tahun berikutnya', yearLevelControl: 'Pilih tahun',
    previousDecade: 'Dekade sebelumnya', nextDecade: 'Dekade berikutnya',
  },
} as const
const kindIcons: Record<string, typeof IconPlus> = {
  card_created: IconPlus, card_moved: IconArrowRight, comment_added: IconMessageCircle, card_updated: IconPencil,
  assignee_added: IconUser, assignee_removed: IconUser, label_added: IconTag, label_removed: IconTag,
  card_archived: IconArchive, card_restored: IconArchiveOff, check_done: IconListCheck, file_added: IconPaperclip, file_removed: IconPaperclip,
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
  const people = board.members.filter((m) => m.id !== me.id)
  useSeen(card.id)
  const [state, live, update] = useLiveState()
  const queue = useRef(Promise.resolve())
  const [expired, setExpired] = useState(false)
  const warned = useRef(false) // peringatan sesi berakhir sudah ditampilkan
  const closeButton = useRef<HTMLButtonElement>(null)
  const editButton = useRef<HTMLButtonElement>(null)
  const commentButton = useRef<HTMLButtonElement>(null)
  const priorityInput = useRef<HTMLInputElement>(null)
  const startInput = useRef<HTMLButtonElement>(null)
  const dueInput = useRef<HTMLButtonElement>(null)
  const acting = useRef(0)
  const [uploading, setUploading] = useState(0)
  const [inserting, setInserting] = useState<{ description?: boolean; comment?: boolean; edit?: boolean }>({})
  const [confirming, setConfirming] = useState(false)

  const latest = () => client.getQueryData<CardDetail>(queryKey)?.card ?? card
  const drafts = viewDrafts(state, card)
  const deleted = !state.left && (state.deleted || gone)
  const values: CardFields = {
    title: drafts.title ? drafts.title.value : card.title,
    description: drafts.description ? drafts.description.value : card.description,
    priority: drafts.priority ? drafts.priority.value : card.priority,
    startDate: drafts.startDate ? drafts.startDate.value : card.startDate,
    dueDate: drafts.dueDate ? drafts.dueDate.value : card.dueDate,
  }

  async function refresh(change: (old: CardDetail) => CardDetail) {
    await client.cancelQueries({ queryKey })
    client.setQueryData<CardDetail>(queryKey, (old) => old && change(old))
    if (acting.current === 0) reload()
  }

  const reload = () => {
    for (const key of [queryKey, ['board', board.id], ['archive', board.id], ['workspaces']]) void client.invalidateQueries({ queryKey: key })
  }

  function warn(title: string, e: unknown) {
    notifications.show({ color: 'red', title, message: (e as Error).message, closeButtonProps: { 'aria-label': 'Tutup' } })
    if (e instanceof ApiError && e.status === 401) warned.current = false
    reportError(client, e)
  }

  // Dimuat ulang setelah aksi terakhir selesai, supaya centang yang beruntun tidak berkedip. Tanpa path: hanya cache.
  const act: Act = async (method, path, body, change) => {
    acting.current++
    try {
      await client.cancelQueries({ queryKey })
      client.setQueryData<CardDetail>(queryKey, (old) => old && change(old))
      if (path) await api<void>(path, { method, body })
    } catch (e) {
      warn('Perubahan tidak tersimpan', e)
    } finally {
      acting.current--
      if (acting.current === 0) reload()
    }
  }

  const toggle = (kind: 'assignee' | 'label', id: number, on: boolean) => {
    const key = kind === 'assignee' ? 'assigneeIds' : 'labelIds'
    return act(on ? 'PUT' : 'DELETE', `/api/cards/${card.id}/${kind}s/${id}`, undefined, (old) =>
      ({ ...old, [key]: on ? [...old[key].filter((x) => x !== id), id] : old[key].filter((x) => x !== id) }))
  }

  async function upload(file: File): Promise<CardFile | undefined> {
    setUploading((n) => n + 1)
    try {
      if (file.size > 50 * 1024 * 1024) throw new Error('File terlalu besar, maksimal 50 MB')
      if (file.size === 0) throw new Error('File kosong atau bukan file')
      const saved = await api<CardFile>(`/api/cards/${card.id}/attachments?name=${encodeURIComponent(file.name || 'file')}`, { method: 'POST', body: file })
      await refresh((old) => (old.attachments.some((f) => f.id === saved.id) ? old : { ...old, attachments: [...old.attachments, saved] }))
      return saved
    } catch (e) {
      warn(`${file.name || 'File'} tidak terunggah`, e)
    } finally {
      setUploading((n) => n - 1)
    }
  }

  // Berurutan, supaya banyak file besar tidak berebut koneksi.
  async function uploadAll(files: File[]) {
    for (const file of files) await upload(file)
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

  function pick<K extends 'priority' | 'startDate' | 'dueDate'>(field: K, value: CardFields[K]) {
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
    if (inserting.comment || live.current.pending.comment || !live.current.comment.trim()) return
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

  function saveEdit() {
    const { edit, pending } = live.current
    if (!edit || pending.edit || inserting.edit || !edit.value.trim()) return
    if (edit.value === edit.base) return update(() => ({ edit: null }))
    enqueue('edit', async () => {
      try {
        const saved = await api<CardComment>(`/api/comments/${edit.id}`, { method: 'PATCH', body: { body: edit.value } })
        await refresh((old) => ({ ...old, comments: old.comments.map((c) => (c.id === saved.id ? saved : c)) }))
        update((s) => ({ edit: null, errors: { ...s.errors, edit: undefined } }))
      } catch (e) {
        // 404 di sini berarti komentarnya yang hilang, belum tentu card-nya.
        failed('edit', e instanceof ApiError && e.status === 404 ? new Error('Komentar ini sudah dihapus. Salin tulisanmu kalau masih perlu.') : e)
      }
    })
  }

  const setArchived = (on: boolean) =>
    act(on ? 'PUT' : 'DELETE', `/api/cards/${card.id}/archive`, undefined, (old) => ({ ...old, card: { ...old.card, archived: on } }))

  const setRepeat = (repeat: Repeat | null) =>
    act('PUT', `/api/cards/${card.id}/repeat`, { repeat }, (old) => ({ ...old, card: { ...old.card, repeat } }))

  const saveTemplate = useMutation({
    mutationFn: () => api<Card>(`/api/cards/${card.id}/template`, { method: 'POST' }),
    onSuccess: () => {
      notifications.show({ title: 'Template disimpan', message: 'Pakai dari menu list, Buat dari template.', closeButtonProps: { 'aria-label': 'Tutup' } })
      void client.invalidateQueries({ queryKey: ['board', board.id] })
    },
    onError: (e) => warn('Template tidak tersimpan', e),
  })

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
  const dateOf = (value: string | null) => (value ? dateText.format(new Date(value)) : 'Belum ada')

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

  const fieldError = (field: Field | 'comment' | 'edit') =>
    state.errors[field] && <Alert color="red" role="alert">{state.errors[field]}</Alert>

  const description = card.description
    ? <Rendered>{card.description}</Rendered>
    : <Text size="sm" c="dimmed">Belum ada deskripsi.</Text>

  // Di HP tombol ini ada di paling bawah, di layar lebar di kolom samping.
  const actions = (
    <>
      {!card.template && (
        <BusyButton variant="default" leftSection={<IconTemplate size={15} />} busy={saveTemplate.isPending} onClick={() => saveTemplate.mutate()}>Simpan sebagai template</BusyButton>
      )}
      {!card.archived && (
        <Button variant="default" leftSection={<IconArchive size={15} />} onClick={async () => { await setArchived(true); onClose() }}>Arsipkan</Button>
      )}
      <Button variant="light" color="red" className="danger" leftSection={<IconTrash size={15} />} onClick={() => { remove.reset(); setConfirming(true) }}>
        {card.template ? 'Hapus template' : 'Hapus card'}
      </Button>
    </>
  )

  return (
    <>
      {error}
      {deleted && <Alert color="red" role="alert" mb="md">Card ini sudah dihapus. Salin tulisanmu kalau masih perlu.</Alert>}
      {card.template && !deleted && (
        <Alert color="gray" icon={<IconTemplate />} mb="md">Ini template. Perubahan di sini berlaku untuk card yang dibuat setelahnya.</Alert>
      )}
      {card.archived && !card.template && !deleted && (
        <Alert color="gray" icon={<IconArchive />} mb="md">
          <Group justify="space-between" gap="sm">
            <Text size="sm">Card ini ada di arsip dan tidak tampil di board.</Text>
            <Button size="xs" variant="default" onClick={() => void setArchived(false)}>Kembalikan ke board</Button>
          </Group>
        </Alert>
      )}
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
      {card.coverId !== null && !deleted && <img className="banner" src={`/api/files/${card.coverId}`} alt="" />}
      <div className="detail" data-single={deleted || undefined}>
        <div className="detaildesc">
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
                <div>
                  {state.conflicts.includes('description') && <Text size="xs" c="dimmed" mb={5}>Versi kamu</Text>}
                  <Editor
                    autoFocus
                    label="Deskripsi"
                    placeholder="Tulis detailnya di sini"
                    maxLength={20000}
                    readOnly={deleted}
                    value={values.description}
                    onChange={(value) => change('description', value)}
                    people={people}
                    onUpload={upload}
                    onUploading={(description) => setInserting((old) => ({ ...old, description }))}
                  />
                </div>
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
                  <BusyButton size="xs" busy={!!state.pending.description || !!inserting.description} onClick={() => save('description')}>Simpan</BusyButton>
                  <Button size="xs" variant="default" onClick={() => drop('description')}>Batal</Button>
                </Group>
              )}
            </Stack>
          ) : description}
        </div>

        <div className="detailrest">
          {(!deleted || detail.checklist.length > 0) && (
            <Stack gap="xl">
              <Checklist cardId={card.id} items={detail.checklist} act={act} readOnly={deleted} />
              {!deleted && (
                <Files
                  files={detail.attachments}
                  coverId={card.coverId}
                  uploading={uploading}
                  readOnly={deleted}
                  onAdd={uploadAll}
                  onDelete={(file) => act('DELETE', `/api/files/${file.id}`, undefined, (old) => ({
                    ...old,
                    card: old.card.coverId === file.id ? { ...old.card, coverId: null } : old.card,
                    attachments: old.attachments.filter((f) => f.id !== file.id),
                  }))}
                  onCover={(id) => act('PUT', `/api/cards/${card.id}/cover`, { attachmentId: id }, (old) => ({ ...old, card: { ...old.card, coverId: id } }))}
                  onNested={onNested}
                />
              )}
            </Stack>
          )}

          {!card.template && (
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
                          <Text size="xs" c="dimmed">{formatWhen(c.createdAt)}{c.edited && ', diedit'}</Text>
                        </Group>
                        <Group gap={6} wrap="nowrap">
                        {!deleted && c.userId === me.id && !state.edit && (
                          <Button size="xs" variant="default" aria-label={`Ubah komentar ${formatWhen(c.createdAt)}`} onClick={() => update((s) => ({ edit: { id: c.id, base: c.body, value: c.body }, errors: { ...s.errors, edit: undefined } }))}>Ubah</Button>
                        )}
                        {!deleted && state.edit?.id !== c.id && (c.userId === me.id || board.role === 'owner') && (
                          <ConfirmButton
                            label="Hapus"
                            ariaLabel={`Hapus komentar ${c.userName}`}
                            title="Hapus komentar?"
                            pending={deleteComment.isPending && deleteComment.variables === c.id}
                            onConfirm={() => deleteComment.mutate(c.id)}
                            focusAfter={commentButton}
                            onOpenChange={onNested}
                          >
                            Komentar yang dihapus tidak bisa dikembalikan.
                          </ConfirmButton>
                        )}
                        </Group>
                      </Group>
                      {state.edit?.id === c.id ? (
                        <Stack gap="xs" mt="xs">
                          <Editor
                            autoFocus
                            label="Ubah komentar"
                            maxLength={10000}
                            readOnly={deleted || !!state.pending.edit}
                            value={state.edit.value}
                            onChange={(value) => update((s) => ({ edit: s.edit && { ...s.edit, value } }))}
                            people={people}
                            onUpload={upload}
                            onUploading={(edit) => setInserting((old) => ({ ...old, edit }))}
                          />
                          {fieldError('edit')}
                          <Group gap="xs">
                            <BusyButton size="xs" busy={!!state.pending.edit || !!inserting.edit} onClick={saveEdit}>Simpan</BusyButton>
                            <Button size="xs" variant="default" onClick={() => { update(() => ({ edit: null })); commentButton.current?.focus() }}>Batal</Button>
                          </Group>
                        </Stack>
                      ) : <Rendered>{keepLines(c.body)}</Rendered>}
                    </Paper>
                  </Group>
                ))}
                {(!deleted || state.comment) && (
                  <form onSubmit={sendComment}>
                    <Group align="flex-start" gap="sm" wrap="nowrap">
                      <Person id={me.id} name={me.name} size={32} aria-hidden />
                      <Stack flex={1} gap="xs">
                        <Editor
                          label="Komentar"
                          placeholder="Tulis komentar"
                          maxLength={10000}
                          readOnly={deleted || !!state.pending.comment}
                          value={state.comment}
                          onChange={(comment) => update(() => ({ comment }))}
                          people={people}
                          onUpload={upload}
                          onUploading={(comment) => setInserting((old) => ({ ...old, comment }))}
                        />
                        {fieldError('comment')}
                        {!deleted && <BusyButton ref={commentButton} type="submit" size="xs" busy={!!state.pending.comment || !!inserting.comment} style={{ alignSelf: 'flex-start' }}>Kirim</BusyButton>}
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
          )}
          {!deleted && <Stack hiddenFrom="sm" mt="xl" gap="sm">{actions}</Stack>}
        </div>
        {!deleted && (
          <div className="detailside">
            <SimpleGrid className="side" cols={{ base: 2, sm: 1 }} spacing={{ base: 'sm', sm: 'md' }}>
              <Select
                label="List"
                className="wide"
                allowDeselect={false}
                data={view.lists.map((l) => ({ value: String(l.id), label: l.name }))}
                value={String(listId)}
                onChange={(v) => { if (v && Number(v) !== listId) onMove(Number(v)) }}
              />
              <MultiSelect
                label="Penanggung jawab"
                className="wide"
                placeholder={detail.assigneeIds.length ? undefined : 'Belum ada'}
                searchable
                nothingFoundMessage="Tidak ada anggota dengan nama itu"
                data={board.members.map((m) => ({ value: String(m.id), label: m.name }))}
                value={detail.assigneeIds.map(String)}
                renderOption={({ option, checked }) => (
                  <Group gap="xs" wrap="nowrap" fw={checked ? 700 : undefined}><Person id={Number(option.value)} name={option.label} size={22} aria-hidden />{option.label}</Group>
                )}
                onChange={(next) => {
                  const ids = next.map(Number)
                  for (const id of ids) if (!detail.assigneeIds.includes(id)) void toggle('assignee', id, true)
                  for (const id of detail.assigneeIds) if (!ids.includes(id)) void toggle('assignee', id, false)
                }}
              />
              <LabelPicker
                boardId={board.id}
                labels={board.labels}
                picked={detail.labelIds}
                onToggle={(id, on) => void toggle('label', id, on)}
                onChanged={() => client.invalidateQueries({ queryKey: ['board', board.id] })}
                onNested={onNested}
              />
              <Select
                ref={priorityInput}
                label="Prioritas"
                placeholder="Belum ada"
                clearable
                clearSectionMode="clear"
                allowDeselect={false}
                // Harus undefined: focus trap Mantine juga melewati aria-hidden="false".
                clearButtonProps={{ 'aria-label': 'Hapus prioritas', 'aria-hidden': undefined, tabIndex: 0 }}
                onClear={() => priorityInput.current?.focus()}
                data={priorities.map((p) => ({ value: String(p.value), label: p.label }))}
                value={values.priority === null ? null : String(values.priority)}
                leftSection={<IconFlag size={16} color={values.priority === null ? undefined : `var(--mantine-color-${priorityOf(values.priority)?.color}-6)`} />}
                onChange={(v) => pick('priority', v === null ? null : Number(v))}
              />
              {conflict('priority', priorityOf(card.priority)?.label ?? 'Belum ada')}
              {fieldError('priority')}
              {!card.template && (
                <>
              <DatePickerInput
                {...datePicker}
                ref={startInput}
                label="Mulai"
                clearButtonProps={{ 'aria-label': 'Hapus tanggal mulai' }}
                maxDate={values.dueDate ?? undefined}
                value={values.startDate}
                onChange={(v) => {
                  pick('startDate', v)
                  if (v === null) startInput.current?.focus() // tombol hapusnya ikut hilang
                }}
              />
              {conflict('startDate', dateOf(card.startDate))}
              {fieldError('startDate')}
              <DatePickerInput
                {...datePicker}
                ref={dueInput}
                label="Deadline"
                clearButtonProps={{ 'aria-label': 'Hapus deadline' }}
                minDate={values.startDate ?? undefined}
                value={values.dueDate}
                onChange={(v) => {
                  pick('dueDate', v)
                  if (v === null) dueInput.current?.focus()
                }}
              />
              {conflict('dueDate', dateOf(card.dueDate))}
              {fieldError('dueDate')}
              <Select
                label="Ulangi"
                className="wide"
                allowDeselect={false}
                disabled={card.dueDate === null}
                leftSection={<IconRepeat size={16} />}
                description={card.dueDate === null ? 'Isi deadline dulu.' : card.repeat && 'Card berikutnya dibuat otomatis saat card ini masuk ke list paling kanan.'}
                data={[{ value: 'none', label: 'Tidak berulang' }, ...repeats]}
                value={card.repeat ?? 'none'}
                onChange={(v) => void setRepeat(v === 'none' ? null : v as Repeat)}
              />
                </>
              )}
              <Stack visibleFrom="sm" gap="md">{actions}</Stack>
            </SimpleGrid>
          </div>
        )}
      </div>

      <Modal opened={confirming} onClose={() => setConfirming(false)} title={<Text fw={700}>{card.template ? 'Hapus template ini?' : 'Hapus card ini?'}</Text>}>
        <Text size="sm">{card.template ? 'Card yang sudah dibuat dari template ini tidak ikut terhapus.' : 'Card beserta komentar dan lampirannya terhapus dan tidak bisa dikembalikan.'}</Text>
        <Stack mt="sm"><ErrorText error={remove.error} /></Stack>
        <Group justify="flex-end" mt="lg" gap="sm">
          <Button variant="default" data-autofocus onClick={() => setConfirming(false)}>Batal</Button>
          <BusyButton color="red.9" busy={remove.isPending} onClick={() => remove.mutate()}>{card.template ? 'Hapus template' : 'Hapus card'}</BusyButton>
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
