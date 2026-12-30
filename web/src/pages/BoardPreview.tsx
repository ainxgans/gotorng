import { ActionIcon, Avatar, Badge, Box, Button, Group, Paper, Progress, Stack, Text } from '@mantine/core'
import { IconAlertTriangle, IconAlignLeft, IconCalendarEvent, IconDots, IconMessageCircle, IconPlus, IconUserOff, IconUserPlus } from '@tabler/icons-react'
import type { CSSProperties } from 'react'
import { Person } from '../Person'
import { listColor } from '../theme'

// Ilustrasi di halaman masuk; semua isinya contoh.
const people = ['Ana Lestari', 'Budi Santoso', 'Sari Wulandari', 'Joko Prasetyo']

type Sample = { title: string; who?: number; due?: [string, 'red' | 'orange' | 'gray']; comments?: number; text?: boolean }

const lists: { name: string; cards: Sample[] }[] = [
  { name: 'Belum mulai', cards: [
    { title: 'Beli cat tembok dan kuas', who: 2, due: ['Sab, 2 Jan', 'gray'], comments: 2, text: true },
    { title: 'Pinjam tangga lipat', comments: 1 },
    { title: 'Tentukan menu makan siang untuk yang ikut kerja bakti', due: ['Min, 3 Jan', 'gray'] },
    { title: 'Cetak pengumuman untuk grup warga', who: 1, due: ['Sen, 4 Jan', 'gray'] },
  ] },
  { name: 'Dikerjakan', cards: [
    { title: 'Pasang lampu teras', who: 3, due: ['Terlambat 2 hari', 'red'], comments: 3, text: true },
    { title: 'Kumpulkan iuran bahan', who: 1, due: ['Hari ini', 'orange'], comments: 5, text: true },
    { title: 'Gambar ulang denah pos', who: 4, due: ['Rab, 6 Jan', 'gray'], text: true },
  ] },
  { name: 'Menunggu bahan', cards: [{ title: 'Ganti genteng yang pecah', who: 4, due: ['Sab, 2 Jan', 'gray'], comments: 1 }] },
  { name: 'Selesai', cards: [
    { title: 'Ukur atap yang bocor', who: 4, comments: 2 },
    { title: 'Izin ke Pak RT', who: 1 },
    { title: 'Bongkar papan lama', who: 2, comments: 1 },
  ] },
]

const total = lists.reduce((sum, l) => sum + l.cards.length, 0)

function Face({ card, done }: { card: Sample; done: boolean }) {
  const [due, color] = card.due ?? []
  return (
    <Paper className="card" data-late={color === 'red' || undefined} p="sm">
      <Text fw={600} size="sm" lh={1.35} c={done ? 'dimmed' : undefined}>{card.title}</Text>
      <Group gap={8} mt={10} mih={26} wrap="nowrap" className="cardmeta">
        {due && (
          <Badge className={color === 'orange' ? 'today' : color === 'gray' ? 'quiet' : undefined} variant="light" color={color} radius="sm" tt="none" fw={600} leftSection={<IconCalendarEvent size={13} />}>
            {due}
          </Badge>
        )}
        {card.text && <IconAlignLeft size={15} className="meta" />}
        {card.comments && <Group gap={3} wrap="nowrap" className="meta"><IconMessageCircle size={15} /><Text size="xs">{card.comments}</Text></Group>}
        <Box ml="auto">
          {card.who ? <Person id={card.who} name={people[card.who - 1]} /> : <span className="nobody"><IconUserPlus size={14} /></span>}
        </Box>
      </Group>
    </Paper>
  )
}

export default function BoardPreview() {
  return (
    <div className="preview" inert aria-hidden="true">
      <div>
        <Stack gap={0} h="100%">
          <Box px="lg" pt="md" pb="sm" className="boardhead">
            <Group justify="space-between" wrap="nowrap">
              <div>
                <Text size="xs" c="dimmed" fw={600}>RT 04</Text>
                <Text fw={700} className="boardtitle">Renovasi pos ronda</Text>
              </div>
              <Group gap="md" wrap="nowrap">
                <Group gap={8} wrap="nowrap">
                  <span className="live" />
                  <Text size="sm" c="dimmed">3 online</Text>
                  <Avatar.Group spacing={6}>{people.slice(0, 3).map((name, i) => <Person key={name} id={i + 1} name={name} size={32} />)}</Avatar.Group>
                </Group>
                <Button leftSection={<IconUserPlus size={16} />}>Undang</Button>
              </Group>
            </Group>
            <Group mt="sm" gap="sm" justify="space-between">
              <Group gap={6}>
                {people.map((name, i) => <Person key={name} id={i + 1} name={name} size={28} />)}
                <Button size="xs" variant="default" leftSection={<IconUserOff size={14} />}>Belum dipegang</Button>
                <Button size="xs" variant="default" leftSection={<IconAlertTriangle size={14} />}>Terlambat</Button>
              </Group>
              <Group gap="sm" w={300} wrap="nowrap">
                <Progress.Root size={8} flex={1}>
                  {lists.map((l, i) => {
                    const color = listColor(i, lists.length)
                    return <Progress.Section key={l.name} value={(l.cards.length / total) * 100} color={color === 'gray' ? 'gray.4' : color} />
                  })}
                </Progress.Root>
                <Text size="xs" c="dimmed">{lists[lists.length - 1].cards.length} dari {total} selesai</Text>
              </Group>
            </Group>
          </Box>
          <Group align="flex-start" gap="md" wrap="nowrap" className="lanerow">
            {lists.map((l, i) => {
              const color = listColor(i, lists.length)
              return (
                <div key={l.name} className="col" style={{ '--c': `var(--mantine-color-${color}-5)` } as CSSProperties}>
                  <Group className="colhead" gap={8} wrap="nowrap">
                    <Text fw={700} size="sm">{l.name}</Text>
                    <Badge size="sm" variant="light" color={color} c="var(--mantine-color-text)" radius="sm" className={color === 'gray' ? 'quiet' : undefined}>{l.cards.length}</Badge>
                    <ActionIcon ml="auto" variant="subtle" color="gray"><IconPlus size={16} /></ActionIcon>
                    <ActionIcon variant="subtle" color="gray"><IconDots size={16} /></ActionIcon>
                  </Group>
                  <Stack gap={8} className="cards">
                    {l.cards.map((card) => <Face key={card.title} card={card} done={color === 'green'} />)}
                  </Stack>
                </div>
              )
            })}
          </Group>
        </Stack>
      </div>
    </div>
  )
}
