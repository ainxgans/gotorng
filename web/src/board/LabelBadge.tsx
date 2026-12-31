import { Badge } from '@mantine/core'
import type { Label } from '../types'

export function LabelBadge({ label }: { label: Label }) {
  return (
    <Badge className="labelbadge" variant="light" color={label.color} c="var(--mantine-color-text)" radius="sm" tt="none" fw={600}
      leftSection={<span className="dot" style={{ background: `var(--mantine-color-${label.color}-6)` }} />}>
      {label.name}
    </Badge>
  )
}
