import { Button, Checkbox, Popover, Stack, Text } from '@mantine/core'
import { IconFilter } from '@tabler/icons-react'
import type { Label } from '../types'
import { LabelBadge } from './LabelBadge'
import { nothing, priorities, type Picked } from './props'

export function Filters({ labels, picked, onChange }: { labels: Label[]; picked: Picked; onChange: (picked: Picked) => void }) {
  const count = picked.labels.length + picked.priorities.length
  return (
    <Popover width={230} position="bottom-start" trapFocus shadow="md">
      <Popover.Target>
        <Button size="xs" variant={count ? 'filled' : 'default'} leftSection={<IconFilter size={14} />}>{count ? `Saring (${count})` : 'Saring'}</Button>
      </Popover.Target>
      <Popover.Dropdown>
        <Stack gap="md">
          {labels.length > 0 && (
            <Checkbox.Group label="Label" value={picked.labels.map(String)} onChange={(v) => onChange({ ...picked, labels: v.map(Number) })}>
              <Stack gap={8} mt={6} mah={220} className="labellist">
                {labels.map((l) => <Checkbox key={l.id} value={String(l.id)} label={<LabelBadge label={l} />} />)}
              </Stack>
            </Checkbox.Group>
          )}
          <Checkbox.Group label="Prioritas" value={picked.priorities.map(String)} onChange={(v) => onChange({ ...picked, priorities: v.map(Number) })}>
            <Stack gap={8} mt={6}>{[...priorities].reverse().map((p) => <Checkbox key={p.value} value={String(p.value)} label={p.label} />)}</Stack>
          </Checkbox.Group>
          {labels.length === 0 && <Text size="xs" c="dimmed">Label yang dibuat di detail card akan muncul di sini.</Text>}
          <Button size="xs" variant="default" disabled={count === 0} onClick={() => onChange(nothing)}>Hapus saringan</Button>
        </Stack>
      </Popover.Dropdown>
    </Popover>
  )
}
