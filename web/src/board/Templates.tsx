import { Box, Group, Modal, Stack, Text } from '@mantine/core'
import { useMutation } from '@tanstack/react-query'
import { Link } from 'react-router'
import type { Board, BoardList } from '../types'
import { BusyButton, ErrorText } from '../ui'

/** Daftar template board. Kalau dibuka dari sebuah list, tiap template bisa langsung dipakai di list itu. */
export function Templates({ board, list, opened, onClose, onUse }: {
  board: Board
  list?: BoardList
  opened: boolean
  onClose: () => void
  onUse: (listId: number, templateId: number) => Promise<unknown>
}) {
  const use = useMutation({ mutationFn: (id: number) => onUse(list!.id, id), onSuccess: onClose })
  return (
    <Modal opened={opened} onClose={onClose} onExitTransitionEnd={use.reset} title={<Text fw={700}>{list ? `Buat card di ${list.name}` : 'Template'}</Text>}>
      <Stack gap={8}>
        <ErrorText error={use.error} />
        {board.templates.length === 0 && (
          <Text size="sm" c="dimmed">Belum ada template. Buka card yang mau dijadikan contoh, lalu pilih Simpan sebagai template.</Text>
        )}
        {board.templates.map((t) => (
          <Group key={t.id} className="row" wrap="nowrap">
            <Box component={Link} to={`/b/${board.id}/c/${t.id}`} state={{ fromBoard: true }} className="rowlink" onClick={onClose}>
              <Text size="sm" fw={600}>{t.title}</Text>
              <Text size="xs" c="dimmed">Lihat atau ubah</Text>
            </Box>
            {list && (
              <BusyButton size="xs" variant="default" flex="none" aria-label={`Pakai ${t.title}`} busy={use.isPending && use.variables === t.id} onClick={() => { if (!use.isPending) use.mutate(t.id) }}>Pakai</BusyButton>
            )}
          </Group>
        ))}
      </Stack>
    </Modal>
  )
}
