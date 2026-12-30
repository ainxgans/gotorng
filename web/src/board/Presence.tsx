import { Avatar, Group, Text, Tooltip } from '@mantine/core'
import { Person } from '../Person'
import type { OnlineUser } from '../types'

function Faces({ users, max, size }: { users: OnlineUser[]; max: number; size: number }) {
  const rest = users.slice(max)
  const names = rest.map((u) => u.name).join(', ')
  return (
    <Avatar.Group spacing={6}>
      {users.slice(0, max).map((u) => <Person key={u.id} id={u.id} name={u.name} size={size} />)}
      {rest.length > 0 && (
        <Tooltip label={names} events={{ hover: true, focus: true, touch: true }}>
          <Avatar component="button" type="button" className="more" size={size} radius={Math.round(size / 3.6)} aria-label={`${rest.length} lainnya: ${names}`}>
            +{rest.length}
          </Avatar>
        </Tooltip>
      )}
    </Avatar.Group>
  )
}

// Hanya "Menyambung ulang…" yang diumumkan; perubahan daftar online tidak.
export function Presence({ online, connected }: { online: OnlineUser[]; connected: boolean | undefined }) {
  return (
    <>
      <Text role="status" className="reconnect" fz={{ base: 'xs', sm: 'sm' }} c="dimmed" ta="right" maw={{ base: 90, sm: 'none' }}>{connected === false && 'Menyambung ulang…'}</Text>
      {connected && online.length > 0 && (
        <Group gap={8} wrap="nowrap" role="group" aria-label={`${online.length} online`}>
          <span className="live" aria-hidden="true" />
          <Text size="sm" c="dimmed" visibleFrom="sm" aria-hidden="true">{online.length} online</Text>
          <Group hiddenFrom="sm"><Faces users={online} max={2} size={28} /></Group>
          <Group visibleFrom="sm"><Faces users={online} max={5} size={32} /></Group>
        </Group>
      )}
    </>
  )
}
