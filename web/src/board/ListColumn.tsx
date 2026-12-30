import { ActionIcon, Badge, Box, Group, Menu, Paper, Stack, Text, TextInput, Title, Tooltip, VisuallyHidden } from '@mantine/core'
import { useReducedMotion } from '@mantine/hooks'
import { SortableContext, useSortable, verticalListSortingStrategy } from '@dnd-kit/sortable'
import { IconAlignLeft, IconCalendarEvent, IconDots, IconMessageCircle, IconPencil, IconPlus, IconTrash, IconUserPlus } from '@tabler/icons-react'
import { useMutation } from '@tanstack/react-query'
import { useRef, useState, type CSSProperties, type FormEvent } from 'react'
import { Person } from '../Person'
import type { BoardCard, BoardList } from '../types'
import { dueLabel } from './due'

const dueColor = { late: 'red', today: 'orange', normal: 'gray' }
const dueClass = { late: undefined, today: 'today', normal: 'quiet' }

type Names = Map<number, string>

export function CardFace({ card, done, today, names, lifted, flash }: { card: BoardCard; done: boolean; today: string; names: Names; lifted?: boolean; flash?: boolean }) {
  const due = !done && card.dueDate ? dueLabel(card.dueDate, today) : null
  const hasMeta = !done || card.assigneeId !== null || card.hasDescription || card.commentCount > 0
  return (
    <Paper className="card" data-lifted={lifted || undefined} data-flash={flash || undefined} data-late={due?.tone === 'late' || undefined} p="sm">
      <Text fw={600} size="sm" lh={1.35} c={done ? 'dimmed' : undefined}>{card.title}</Text>
      {hasMeta && (
        <Group gap={8} mt={10} mih={26} wrap="nowrap" className="cardmeta">
          {due && (
            <Badge className={dueClass[due.tone]} variant="light" color={dueColor[due.tone]} radius="sm" tt="none" fw={600} leftSection={<IconCalendarEvent size={13} aria-hidden="true" />}>
              {due.text}
            </Badge>
          )}
          {card.hasDescription && <IconAlignLeft size={15} className="meta" role="img" aria-label="Ada deskripsi" />}
          {card.commentCount > 0 && (
            <Group gap={3} wrap="nowrap" className="meta">
              <IconMessageCircle size={15} aria-hidden="true" />
              <Text size="xs">{card.commentCount}<VisuallyHidden> komentar</VisuallyHidden></Text>
            </Group>
          )}
          <Box ml="auto">
            {card.assigneeId !== null ? (
              <Person id={card.assigneeId} name={names.get(card.assigneeId) ?? 'Anggota'} />
            ) : !done && (
              <Tooltip label="Belum ada penanggung jawab">
                <span className="nobody" role="img" aria-label="Belum ada penanggung jawab"><IconUserPlus size={14} aria-hidden="true" /></span>
              </Tooltip>
            )}
          </Box>
        </Group>
      )}
    </Paper>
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

export function ListColumn({ list, cards, color, done, today, names, dragging, holding, highlighted, onOpen, onAdd, onRename, onDelete }: {
  list: BoardList
  cards: BoardCard[] // yang lolos saringan
  color: string
  done: boolean
  today: string
  names: Names
  dragging: 'card' | 'list' | null
  holding: boolean // card yang sedang diseret ada di list ini
  highlighted: ReadonlySet<number>
  onOpen: (cardId: number) => void
  onAdd: (title: string) => Promise<unknown>
  onRename: () => void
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
            <Menu.Item leftSection={<IconPencil size={15} />} onClick={onRename}>Ganti nama</Menu.Item>
            {list.cards.length === 0 ? (
              <Menu.Item color="red" leftSection={<IconTrash size={15} />} onClick={onDelete}>Hapus list</Menu.Item>
            ) : (
              <Menu.Label>Kosongkan list untuk menghapusnya</Menu.Label>
            )}
          </Menu.Dropdown>
        </Menu>
      </Group>
      <SortableContext items={cards.map((c) => `c${c.id}`)} strategy={verticalListSortingStrategy}>
        <Stack gap={8} className="cards">
          {cards.map((card) => (
            <SortableCard key={card.id} card={card} flash={highlighted.has(card.id)} done={done} today={today} names={names} listDragging={dragging === 'list'} onOpen={onOpen} />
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

function SortableCard({ card, flash, done, today, names, listDragging, onOpen }: {
  card: BoardCard
  flash: boolean
  done: boolean
  today: string
  names: Names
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
      <CardFace card={card} done={done} today={today} names={names} flash={flash} />
    </div>
  )
}
