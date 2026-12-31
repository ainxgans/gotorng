import { Badge, Box, Group, Modal, Stack, Text, TextInput } from '@mantine/core'
import { useDebouncedValue } from '@mantine/hooks'
import { IconSearch } from '@tabler/icons-react'
import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { useState } from 'react'
import { Link } from 'react-router'
import { api } from './api'
import { plainText } from './board/mention'
import type { FoundCard } from './types'
import { LoadError } from './ui'

export function Search({ opened, onClose }: { opened: boolean; onClose: () => void }) {
  return (
    <Modal opened={opened} onClose={onClose} centered={false} size="lg" title={<Text fw={700}>Cari card</Text>}>
      <SearchBox onPick={onClose} />
    </Modal>
  )
}

function SearchBox({ onPick }: { onPick: () => void }) {
  const [text, setText] = useState('')
  const [q] = useDebouncedValue(text.trim(), 250)
  const query = useQuery({
    queryKey: ['search', q],
    queryFn: () => api<FoundCard[]>(`/api/search?q=${encodeURIComponent(q)}`),
    enabled: q.length >= 2,
    placeholderData: keepPreviousData,
  })
  const found = q.length >= 2 ? query.data : undefined
  return (
    <Stack gap="sm">
      <TextInput data-autofocus autoComplete="off" aria-label="Kata kunci" placeholder="Judul atau isi card" maxLength={100} leftSection={<IconSearch size={16} />}
        value={text} onChange={(e) => setText(e.currentTarget.value)} />
      {query.isError && <LoadError error={query.error} onRetry={() => query.refetch()} />}
      <Text size="xs" c="dimmed" role="status">
        {q.length < 2 ? 'Ketik minimal 2 huruf. Pencarian mencakup semua board dan arsip.'
          : !found ? !query.isError && 'Mencari…'
          : found.length === 0 ? 'Tidak ada card yang cocok.'
          : found.length === 30 ? '30 hasil pertama. Persempit kata kuncinya kalau belum ketemu.' : `${found.length} card ditemukan`}
      </Text>
      <Stack gap={6}>
        {found?.map((card) => (
          <Link key={card.id} to={`/b/${card.boardId}/c/${card.id}`} className="row" onClick={onPick}>
            <Box flex={1} miw={0}>
              <Text size="sm" fw={600}>{card.title}</Text>
              {card.snippet && <Text size="xs" lineClamp={2}>{plainText(card.snippet)}</Text>}
              <Text size="xs" c="dimmed">{card.boardName} / {card.listName}</Text>
            </Box>
            {card.archived && <Group><Badge variant="light" color="gray" radius="sm" tt="none" className="quiet">Arsip</Badge></Group>}
          </Link>
        ))}
      </Stack>
    </Stack>
  )
}
