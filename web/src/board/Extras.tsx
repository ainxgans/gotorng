import { ActionIcon, Button, Checkbox, ColorSwatch, FileButton, Group, Image, Input, Menu, Modal, Popover, Progress, SimpleGrid, Stack, Text, TextInput, UnstyledButton } from '@mantine/core'
import { useMutation } from '@tanstack/react-query'
import { IconCheck, IconDots, IconDownload, IconFile, IconPaperclip, IconPencil, IconPhoto, IconPlus, IconTag, IconTrash, IconX } from '@tabler/icons-react'
import { useEffect, useRef, useState, type DragEvent, type FormEvent } from 'react'
import { api } from '../api'
import type { CardDetail, CardFile, CheckItem, Label } from '../types'
import { BusyButton, ErrorText } from '../ui'
import { formatWhen } from './activity'
import { LabelBadge } from './LabelBadge'
import { QuickAdd } from './ListColumn'
import { fileSize, isAudio, isImage, isVideo, labelColors } from './props'

/** Menjalankan aksi kecil di card: tampil seketika, lalu disamakan lagi dengan server. */
export type Act = (method: string, path: string, body: unknown, change: (old: CardDetail) => CardDetail) => Promise<void>

export function Checklist({ cardId, items, act, readOnly }: { cardId: number; items: CheckItem[]; act: Act; readOnly: boolean }) {
  const [adding, setAdding] = useState(false)
  const addButton = useRef<HTMLButtonElement>(null)
  const done = items.filter((i) => i.done).length
  const patch = (id: number, change: Partial<CheckItem>) =>
    act('PATCH', `/api/checklist/${id}`, change, (old) => ({ ...old, checklist: old.checklist.map((i) => (i.id === id ? { ...i, ...change } : i)) }))

  return (
    <section aria-label="Checklist">
      <Group justify="space-between" mb={6} mih={26}>
        <Text fw={700} size="sm">Checklist{items.length > 0 && ` (${done}/${items.length})`}</Text>
        {!readOnly && !adding && (
          <Button ref={addButton} size="compact-sm" variant="subtle" leftSection={<IconPlus size={14} />} onClick={() => setAdding(true)}>Tambah</Button>
        )}
      </Group>
      {items.length > 0 && <Progress value={(done / items.length) * 100} size={6} mb="xs" color={done === items.length ? 'green' : undefined} aria-label="Progres checklist" />}
      <Stack gap={2}>
        {items.map((item) => (
          <CheckRow
            key={item.id}
            item={item}
            readOnly={readOnly}
            onPatch={(change) => patch(item.id, change)}
            onDelete={() => {
              addButton.current?.focus()
              void act('DELETE', `/api/checklist/${item.id}`, undefined, (old) => ({ ...old, checklist: old.checklist.filter((i) => i.id !== item.id) }))
            }}
          />
        ))}
        {adding && (
          <QuickAdd
            label="Isi checklist baru"
            placeholder="Tulis, lalu Enter"
            maxLength={500}
            onAdd={async (text) => {
              const created = await api<CheckItem>(`/api/cards/${cardId}/checklist`, { method: 'POST', body: { text } })
              await act('', '', undefined, (old) =>
                old.checklist.some((i) => i.id === created.id) ? old : { ...old, checklist: [...old.checklist, created] })
            }}
            onClose={(byKeyboard) => { setAdding(false); if (byKeyboard) requestAnimationFrame(() => addButton.current?.focus()) }}
          />
        )}
      </Stack>
    </section>
  )
}

function CheckRow({ item, readOnly, onPatch, onDelete }: { item: CheckItem; readOnly: boolean; onPatch: (change: Partial<CheckItem>) => void; onDelete: () => void }) {
  const [text, setText] = useState<string>() // undefined: tidak sedang diubah
  function save() {
    const next = text?.trim()
    setText(undefined)
    if (next && next !== item.text) onPatch({ text: next })
  }
  return (
    <Group className="checkrow" gap="xs" wrap="nowrap">
      <Checkbox size="md" checked={item.done} disabled={readOnly} aria-label={item.text} onChange={(e) => onPatch({ done: e.currentTarget.checked })} />
      <TextInput
        variant="unstyled"
        size="sm"
        flex={1}
        maxLength={500}
        readOnly={readOnly}
        aria-label={`Ubah ${item.text}`}
        className={item.done ? 'checked' : undefined}
        value={text ?? item.text}
        onChange={(e) => setText(e.currentTarget.value)}
        onBlur={save}
        onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur() }}
      />
      {!readOnly && <ActionIcon variant="subtle" color="gray" aria-label={`Hapus ${item.text}`} onClick={onDelete}><IconX size={15} /></ActionIcon>}
    </Group>
  )
}

export function Files({ files, coverId, uploading, readOnly, onAdd, onDelete, onCover, onNested }: {
  files: CardFile[]
  coverId: number | null
  uploading: number
  readOnly: boolean
  onAdd: (files: File[]) => void
  onDelete: (file: CardFile) => void
  onCover: (id: number | null) => void
  onNested: (open: boolean) => void
}) {
  const [openId, setOpenId] = useState<number>()
  const [deleting, setDeleting] = useState<CardFile>()
  const [over, setOver] = useState(false)
  const addButton = useRef<HTMLButtonElement>(null)
  const open = files.find((f) => f.id === openId)
  const nested = !!open || !!deleting
  useEffect(() => {
    if (!nested) return
    onNested(true)
    return () => onNested(false)
  }, [nested, onNested])

  const drop = readOnly ? {} : {
    onDragOver: (e: DragEvent) => { if (e.dataTransfer.types.includes('Files')) { e.preventDefault(); setOver(true) } },
    onDragLeave: () => setOver(false),
    onDrop: (e: DragEvent) => { e.preventDefault(); setOver(false); onAdd([...e.dataTransfer.files]) },
  }

  return (
    <section aria-label="Lampiran" className="files" data-over={over || undefined} {...drop}>
      <Group justify="space-between" mb={6} mih={26}>
        <Text fw={700} size="sm">Lampiran{files.length > 0 && ` (${files.length})`}</Text>
        {!readOnly && (
          <FileButton multiple onChange={onAdd}>
            {(props) => <Button {...props} ref={addButton} size="compact-sm" variant="subtle" leftSection={<IconPaperclip size={14} />}>Tambah file</Button>}
          </FileButton>
        )}
      </Group>
      <Text size="sm" c="dimmed" role="status">
        {uploading > 0 ? `Mengunggah ${uploading} file…` : files.length === 0 && 'Belum ada file. Seret ke sini, maksimal 50 MB per file.'}
      </Text>
      {files.length > 0 && (
        <SimpleGrid cols={{ base: 2, sm: 3 }} spacing="sm" mt={uploading ? 'xs' : 0}>
          {files.map((f) => {
            const src = `/api/files/${f.id}`
            const viewable = isImage(f.mime) || isVideo(f.mime) || isAudio(f.mime)
            const thumb = isImage(f.mime) ? <img src={src} alt="" loading="lazy" />
              : isVideo(f.mime) ? <video src={`${src}#t=0.1`} preload="metadata" muted />
              : <IconFile size={30} stroke={1.4} aria-hidden="true" />
            return (
              <div key={f.id} className="file">
                {viewable
                  ? <UnstyledButton className="thumb" aria-label={`Lihat ${f.name}`} onClick={() => setOpenId(f.id)}>{thumb}</UnstyledButton>
                  : <a className="thumb" href={`${src}?download`} aria-label={`Unduh ${f.name}`}>{thumb}</a>}
                <Group gap={4} wrap="nowrap" p={8} pr={4}>
                  <div className="filename">
                    <Text size="xs" fw={600} truncate title={f.name}>{f.name}</Text>
                    <Text size="xs" c="dimmed" truncate>{fileSize(f.size)}{f.id === coverId && ', sampul'}</Text>
                  </div>
                  <Menu position="bottom-end" withinPortal={false}>
                    <Menu.Target><ActionIcon variant="subtle" color="gray" aria-label={`Menu ${f.name}`}><IconDots size={16} /></ActionIcon></Menu.Target>
                    <Menu.Dropdown>
                      <Menu.Item component="a" href={`${src}?download`} leftSection={<IconDownload size={15} />}>Unduh</Menu.Item>
                      {!readOnly && isImage(f.mime) && (
                        <Menu.Item leftSection={<IconPhoto size={15} />} onClick={() => onCover(f.id === coverId ? null : f.id)}>
                          {f.id === coverId ? 'Lepas sampul' : 'Jadikan sampul'}
                        </Menu.Item>
                      )}
                      {!readOnly && <Menu.Item color="red" leftSection={<IconTrash size={15} />} onClick={() => setDeleting(f)}>Hapus</Menu.Item>}
                    </Menu.Dropdown>
                  </Menu>
                </Group>
              </div>
            )
          })}
        </SimpleGrid>
      )}
      <Modal opened={!!open} onClose={() => setOpenId(undefined)} size="xl" title={<Text fw={700}>{open?.name}</Text>}>
        {open && (
          <Stack gap="sm">
            {isImage(open.mime) ? <Image src={`/api/files/${open.id}`} alt={open.name} fit="contain" mah="70vh" />
              : isVideo(open.mime) ? <video className="player" src={`/api/files/${open.id}`} controls />
              : <audio className="player" src={`/api/files/${open.id}`} controls />}
            <Text size="xs" c="dimmed">{open.userName}, {formatWhen(open.createdAt)}, {fileSize(open.size)}</Text>
          </Stack>
        )}
      </Modal>
      <Modal opened={!!deleting} onClose={() => setDeleting(undefined)} title={<Text fw={700}>Hapus file ini?</Text>}>
        <Text size="sm">{deleting?.name} terhapus untuk semua orang, dan juga hilang dari deskripsi atau komentar yang memakainya.</Text>
        <Group justify="flex-end" mt="lg" gap="sm">
          <Button variant="default" data-autofocus onClick={() => setDeleting(undefined)}>Batal</Button>
          <Button color="red.9" onClick={() => { onDelete(deleting!); setDeleting(undefined); requestAnimationFrame(() => addButton.current?.focus()) }}>Hapus file</Button>
        </Group>
      </Modal>
    </section>
  )
}

export function LabelPicker({ boardId, labels, picked, onToggle, onChanged, onNested }: {
  boardId: number
  labels: Label[]
  picked: number[]
  onToggle: (id: number, on: boolean) => void
  onChanged: () => Promise<unknown>
  onNested: (open: boolean) => void
}) {
  const [opened, setOpened] = useState(false)
  const [form, setForm] = useState<Label | 'new'>()
  useEffect(() => {
    if (!opened) return
    onNested(true)
    return () => onNested(false)
  }, [opened, onNested])
  const own = labels.filter((l) => picked.includes(l.id))

  return (
    <div>
      <Input.Label labelElement="div">Label</Input.Label>
      <Popover opened={opened} onChange={setOpened} onClose={() => setForm(undefined)} withinPortal={false} width={270} position="bottom-start" trapFocus shadow="md">
        <Popover.Target>
          <UnstyledButton className="labelbox" aria-label={`Label: ${own.map((l) => l.name).join(', ') || 'belum ada'}`} onClick={() => setOpened(!opened)}>
            {own.length ? own.map((l) => <LabelBadge key={l.id} label={l} />) : <Group gap={6} c="dimmed"><IconTag size={15} /><Text size="sm">Belum ada</Text></Group>}
          </UnstyledButton>
        </Popover.Target>
        <Popover.Dropdown>
          {form ? (
            <LabelForm key={form === 'new' ? 'new' : form.id} boardId={boardId} label={form === 'new' ? undefined : form}
              onClose={() => setForm(undefined)}
              onSaved={async (created) => { await onChanged(); if (created) onToggle(created.id, true); setForm(undefined) }} />
          ) : (
            <Stack gap={6}>
              {labels.length === 0 && <Text size="sm" c="dimmed">Board ini belum punya label.</Text>}
              <Stack gap={6} mah={240} className="labellist">
                {labels.map((l) => (
                  <Group key={l.id} gap="xs" wrap="nowrap" justify="space-between">
                    <Checkbox checked={picked.includes(l.id)} label={<LabelBadge label={l} />} onChange={(e) => onToggle(l.id, e.currentTarget.checked)} />
                    <ActionIcon variant="subtle" color="gray" aria-label={`Ubah label ${l.name}`} onClick={() => setForm(l)}><IconPencil size={15} /></ActionIcon>
                  </Group>
                ))}
              </Stack>
              <Button size="xs" variant="light" leftSection={<IconPlus size={14} />} onClick={() => setForm('new')}>Label baru</Button>
            </Stack>
          )}
        </Popover.Dropdown>
      </Popover>
    </div>
  )
}

function LabelForm({ boardId, label, onClose, onSaved }: { boardId: number; label?: Label; onClose: () => void; onSaved: (created?: Label) => Promise<void> }) {
  const [name, setName] = useState(label?.name ?? '')
  const [color, setColor] = useState(label?.color ?? 'green')
  const [sure, setSure] = useState(false)
  const save = useMutation({
    mutationFn: () => label
      ? api<undefined>(`/api/labels/${label.id}`, { method: 'PATCH', body: { name, color } })
      : api<Label>(`/api/boards/${boardId}/labels`, { method: 'POST', body: { name, color } }),
    onSuccess: (created) => onSaved(created),
  })
  const remove = useMutation({ mutationFn: () => api<void>(`/api/labels/${label!.id}`, { method: 'DELETE' }), onSuccess: () => onSaved() })
  function submit(e: FormEvent) {
    e.preventDefault()
    if (name.trim() && !save.isPending) save.mutate()
  }
  return (
    <form onSubmit={submit}>
      <Stack gap="xs">
        <TextInput label="Nama label" size="xs" data-autofocus autoFocus maxLength={40} value={name} onChange={(e) => setName(e.currentTarget.value)} />
        <Group gap={6} role="radiogroup" aria-label="Warna label">
          {labelColors.map((c) => (
            <ColorSwatch key={c.value} component="button" type="button" role="radio" aria-checked={color === c.value} aria-label={c.label} title={c.label}
              size={22} color={`var(--mantine-color-${c.value}-6)`} className="swatch" onClick={() => setColor(c.value)}>
              {color === c.value && <IconCheck size={14} color={c.value === 'yellow' ? '#14201a' : '#fff'} />}
            </ColorSwatch>
          ))}
        </Group>
        <ErrorText error={save.error ?? remove.error} />
        <Group gap="xs">
          <BusyButton type="submit" size="xs" busy={save.isPending}>Simpan</BusyButton>
          <Button size="xs" variant="default" onClick={onClose}>Batal</Button>
          {label && (
            <BusyButton size="xs" variant="subtle" color="red" ml="auto" busy={remove.isPending} onClick={() => (sure ? remove.mutate() : setSure(true))}>
              {sure ? 'Yakin hapus?' : 'Hapus'}
            </BusyButton>
          )}
        </Group>
        {sure && <Text size="xs" c="dimmed">Label ini akan lepas dari semua card.</Text>}
      </Stack>
    </form>
  )
}
