import { Avatar, Tooltip, type AvatarProps, type ElementProps } from '@mantine/core'

// Semua cukup kontras dengan teks putih.
const colors = ['#0b7a5c', '#b8470b', '#8a3a9e', '#1b62b0', '#a5243d', '#4f5b93', '#7a5c00', '#3f6b21']

type Props = AvatarProps & ElementProps<'div', keyof AvatarProps | 'id'> & { id: number; name: string; size?: number }

export function Person({ id, name, size = 26, ...rest }: Props) {
  return (
    <Tooltip label={name}>
      <Avatar
        size={size}
        radius={Math.round(size / 3.6)}
        name={name}
        color={colors[(id - 1) % colors.length]}
        variant="filled"
        role="img"
        aria-label={name}
        {...rest}
      />
    </Tooltip>
  )
}
