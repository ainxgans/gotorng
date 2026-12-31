import { ActionIcon, Avatar, Badge, Box, Group, Menu, Paper, Stack, Text, TextInput, Title, Tooltip, VisuallyHidden } from '@mantine/core'
import { useReducedMotion } from '@mantine/hooks'
import { SortableContext, useSortable, verticalListSortingStrategy } from '@dnd-kit/sortable'
import { IconAlignLeft, IconArchive, IconCalendarEvent, IconDots, IconFlag, IconFlagFilled, IconListCheck, IconMessageCircle, IconPaperclip, IconPencil, IconPlus, IconRepeat, IconTemplate, IconTrash, IconUserPlus } from '@tabler/icons-react'
import { useMutation } from '@tanstack/react-query'
import { useRef, useState, type CSSProperties, type FormEvent } from 'react'
import { Person } from '../Person'
import type { BoardCard, BoardList, Label } from '../types'
import { dueLabel } from './due'
import { LabelBadge } from './LabelBadge'
import { priorityOf, repeats } from './props'

const dueColor = { late: 'red', today: 'orange', normal: 'gray' }
const dueClass = { late: undefined, today: 'today', normal: 'quiet' }

type Names = Map<number, string>

type Labels = Map<number, Label>

const dayText = new Intl.DateTimeFormat('id-ID', { day: 'numeric', month: 'short', timeZone: 'UTC' })

export function CardFace({ card, done, today, names, labels, lifted, flash }: { card: BoardCard; done: boolean; today: string; names: Names; labels: Labels; lifted?: boolean; flash?: boolean }) {
  const due = !done && card.dueDate ? dueLabel(card.dueDate, today) : null
  // Tanggal mulai hanya berguna sebelum card dimulai.
  const start = !done && !due && card.startDate && card.startDate > today ? card.startDate : null
  const priority = done ? undefined : priorityOf(card.priority)
  const own = card.labelIds.flatMap((id) => labels.get(id) ?? [])
  const people = card.assigneeIds
  const repeat = repeats.find((r) => r.value === card.repeat)?.label.toLowerCase()
  const hasMeta = !done || !!repeat || people.length > 0 || card.hasDescription || card.commentCount > 0 || card.attachmentCount > 0 || card.checkTotal > 0
  return (
    <Paper className="card" data-lifted={lifted || undefined} data-flash={flash || undefined} data-late={due?.tone === 'late' || undefined}>
      {/* ponytail: gambar asli, bukan thumbnail; buat versi kecil di server kalau board terasa berat. */}
      {card.coverId !== null && <img className="cover" src={`/api/files/${card.coverId}`} alt="" loading="lazy" draggable={false} />}
      <Box p="sm">
        {own.length > 0 && <Group gap={4} mb={6}>{own.map((l) => <LabelBadge key={l.id} label={l} />)}</Group>}
        <Text fw={600} size="sm" lh={1.35} c={done ? 'dimmed' : undefined}>{card.title}</Text>
        {hasMeta && (
          <Group gap={8} mt={10} mih={26} wrap="nowrap" align="flex-end">
            <Group gap="6px 8px" mih={26} className="cardmeta">
              {priority && (
                <Tooltip label={`Prioritas ${priority.label.toLowerCase()}`}>
                  <span className="flag" role="img" aria-label={`Prioritas ${priority.label.toLowerCase()}`} style={{ '--l': `var(--mantine-color-${priority.color}-8)`, '--d': `var(--mantine-color-${priority.color}-4)` } as CSSProperties}>
                    {priority.value > 2 ? <IconFlagFilled size={16} /> : <IconFlag size={16} />}
                  </span>
                </Tooltip>
              )}
              {due && (
                <Badge className={dueClass[due.tone]} variant="light" color={dueColor[due.tone]} radius="sm" tt="none" fw={600} leftSection={<IconCalendarEvent size={13} aria-hidden="true" />}>
                  {due.text}
                </Badge>
              )}
              {start && <Text size="xs" className="meta">Mulai {dayText.format(new Date(start))}</Text>}
              {repeat && <IconRepeat size={15} className="meta" role="img" aria-label={`Berulang ${repeat}`} />}
              {card.hasDescription && <IconAlignLeft size={15} className="meta" role="img" aria-label="Ada deskripsi" />}
              {card.checkTotal > 0 && <Count icon={IconListCheck} text={`${card.checkDone}/${card.checkTotal}`} label="checklist selesai" />}
              {card.attachmentCount > 0 && <Count icon={IconPaperclip} text={card.attachmentCount} label="lampiran" />}
              {card.commentCount > 0 && <Count icon={IconMessageCircle} text={card.commentCount} label="komentar" />}
            </Group>
            <Box ml="auto" flex="none">
              {people.length > 0 ? (
                <Avatar.Group spacing={2}>
                  {people.slice(0, people.length > 3 ? 2 : 3).map((id) => <Person key={id} id={id} name={names.get(id) ?? 'Anggota'} />)}
                  {people.length > 3 && (
                    <Avatar size={26} radius={6} role="img" aria-label={`dan ${people.length - 2} orang lagi`}>+{people.length - 2}</Avatar>
                  )}
                </Avatar.Group>
              ) : !done && (
                <Tooltip label="Belum ada penanggung jawab">
                  <span className="nobody" role="img" aria-label="Belum ada penanggung jawab"><IconUserPlus size={14} aria-hidden="true" /></span>
                </Tooltip>
              )}
            </Box>
          </Group>
        )}
      </Box>
    </Paper>
  )
}

function Count({ icon: Icon, text, label }: { icon: typeof IconPlus; text: string | number; label: string }) {
  return (
    <Group gap={3} wrap="nowrap" className="meta">
      <Icon size={15} aria-hidden="true" />
      <Text size="xs">{text}<VisuallyHidden> {label}</VisuallyHidden></Text>
    </Group>
  )
}

/** Isian di tempat: Enter menyimpan dan tetap terbuka, Escape menutup. Teks tidak hilang kalau gagal. */
export function QuickAdd({ label, placeholder, maxLength, onAdd, onClose }: {
  label: string
  placeholder: string
  maxLength: number
  onAdd: (text: string) => Promise<unknown>
  onClose?: (byKeyboard: boolean) => void
}) {
  const input = useRef<HTMLInputElement>(null)
  const add = useMutation({ mutationFn: onAdd, onSuccess: () => { if (input.current) input.current.value = '' } })

  function submit(e: FormEvent) {
    e.preventDefault()
    const text = input.current?.value.trim()
    if (text && !add.isPending) add.mutate(text)
  }

  return (
    <form onSubmit={submit} aria-busy={add.isPending}>
      <TextInput
        ref={input}
        autoFocus
        autoComplete="off"
        aria-label={label}
        placeholder={placeholder}
        maxLength={maxLength}
        readOnly={add.isPending}
        error={add.error?.message}
        onKeyDown={(e) => { if (e.key === 'Escape') onClose?.(true) }}
        onBlur={() => { if (!input.current?.value && !add.isPending) onClose?.(false) }}
      />
    </form>
  )
}

export function ListColumn({ list, cards, color, done, today, names, labels, dragging, holding, highlighted, onOpen, onAdd, onTemplate, onRename, onArchive, onDelete }: {
  list: BoardList
  cards: BoardCard[] // yang lolos saringan
  color: string
  done: boolean
  today: string
  names: Names
  labels: Labels
  dragging: 'card' | 'list' | null
  holding: boolean // card yang sedang diseret ada di list ini
  highlighted: ReadonlySet<number>
  onOpen: (cardId: number) => void
  onAdd: (title: string) => Promise<unknown>
  onTemplate: () => void
  onRename: () => void
  onArchive: () => void
  onDelete: () => void
}) {
  const reduce = useReducedMotion()
  const [adding, setAdding] = useState(false)
  const addButton = useRef<HTMLButtonElement>(null)
  const s = useSortable({ id: `l${list.id}`, attributes: { roleDescription: 'list yang bisa digeser' }, transition: reduce ? null : undefined })
  const style = {
    '--c': `var(--mantine-color-${color}-5)`,
    transform: s.transform ? `translate3d(${s.transform.x}px, ${s.transform.y}px, 0)` : undefined,
    transition: s.transition,
  } as CSSProperties

  return (
    <section ref={s.setNodeRef} className="col" style={style} aria-label={list.name} data-over={holding || undefined} data-dragging={s.isDragging || undefined}>
      <Group className="colhead" gap={8} wrap="nowrap" {...s.listeners}>
        <Title order={2} size="sm" fw={700} miw={0}>
          <span ref={s.setActivatorNodeRef} className="grip" {...s.attributes}>{list.name}</span>
        </Title>
        <Badge size="sm" variant="light" color={color} c="var(--mantine-color-text)" radius="sm" className={color === 'gray' ? 'quiet' : undefined} flex="none">{cards.length}</Badge>
        <ActionIcon ref={addButton} ml="auto" variant="subtle" color="gray" aria-label={`Tambah card di ${list.name}`} onClick={() => setAdding(true)}>
          <IconPlus size={16} />
        </ActionIcon>
        <Menu position="bottom-end">
          <Menu.Target>
            <ActionIcon variant="subtle" color="gray" aria-label={`Menu ${list.name}`}><IconDots size={16} /></ActionIcon>
          </Menu.Target>
          <Menu.Dropdown>
            <Menu.Item leftSection={<IconTemplate size={15} />} onClick={onTemplate}>Buat dari template</Menu.Item>
            <Menu.Item leftSection={<IconPencil size={15} />} onClick={onRename}>Ganti nama</Menu.Item>
            {list.cards.length === 0 ? (
              <Menu.Item color="red" leftSection={<IconTrash size={15} />} onClick={onDelete}>Hapus list</Menu.Item>
            ) : (
              <>
                <Menu.Item leftSection={<IconArchive size={15} />} onClick={onArchive}>Arsipkan semua card</Menu.Item>
                <Menu.Label>Kosongkan list untuk menghapusnya</Menu.Label>
              </>
            )}
          </Menu.Dropdown>
        </Menu>
      </Group>
      <SortableContext items={cards.map((c) => `c${c.id}`)} strategy={verticalListSortingStrategy}>
        <Stack gap={8} className="cards">
          {cards.map((card) => (
            <SortableCard key={card.id} card={card} flash={highlighted.has(card.id)} done={done} today={today} names={names} labels={labels} listDragging={dragging === 'list'} onOpen={onOpen} />
          ))}
          {cards.length === 0 && !adding && (
            <Text size="sm" c="dimmed" ta="center" className="emptylane">
              {list.cards.length ? 'Tidak ada yang cocok dengan saringan' : 'Seret card ke sini'}
            </Text>
          )}
          {adding && (
            <QuickAdd
              label={`Judul card baru di ${list.name}`}
              placeholder="Judul card, lalu Enter"
              maxLength={200}
              onAdd={onAdd}
              onClose={(byKeyboard) => { setAdding(false); if (byKeyboard) addButton.current?.focus() }}
            />
          )}
        </Stack>
      </SortableContext>
    </section>
  )
}

function SortableCard({ card, flash, done, today, names, labels, listDragging, onOpen }: {
  card: BoardCard
  flash: boolean
  done: boolean
  today: string
  names: Names
  labels: Labels
  listDragging: boolean
  onOpen: (cardId: number) => void
}) {
  const reduce = useReducedMotion()
  const s = useSortable({
    id: `c${card.id}`,
    attributes: { roleDescription: 'card yang bisa digeser' },
    disabled: { droppable: listDragging },
    transition: reduce ? null : undefined,
  })
  return (
    <div
      ref={s.setNodeRef}
      className="cardslot"
      data-card={card.id}
      {...s.attributes}
      {...s.listeners}
      onClick={() => onOpen(card.id)}
      onKeyDown={(e) => {
        // Spasi mengangkat card, Enter membukanya.
        s.listeners?.onKeyDown(e)
        if (e.key === 'Enter' && !s.isDragging) onOpen(card.id)
      }}
      style={{
        transform: s.transform ? `translate3d(${s.transform.x}px, ${s.transform.y}px, 0)` : undefined,
        transition: s.transition,
        opacity: s.isDragging ? 0.35 : 1,
      }}
    >
      <CardFace card={card} done={done} today={today} names={names} labels={labels} flash={flash} />
    </div>
  )
}
