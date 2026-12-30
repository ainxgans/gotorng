import { createTheme, Modal, PasswordInput, TextInput, Tooltip } from '@mantine/core'
import type { Role } from './types'

const font = "'Instrument Sans Variable', system-ui, sans-serif"

export const theme = createTheme({
  fontFamily: font,
  headings: { fontFamily: font, fontWeight: '700' },
  primaryColor: 'hutan',
  primaryShade: { light: 7, dark: 7 },
  defaultRadius: 'md',
  cursorType: 'pointer',
  activeClassName: 'press',
  respectReducedMotion: true,
  components: {
    Tooltip: Tooltip.extend({ defaultProps: { openDelay: 350 } }),
    Modal: Modal.extend({ defaultProps: { centered: true, closeButtonProps: { 'aria-label': 'Tutup' } } }),
    TextInput: TextInput.extend({ defaultProps: { withAsterisk: false } }),
    PasswordInput: PasswordInput.extend({
      defaultProps: { withAsterisk: false, visibilityToggleButtonProps: { 'aria-label': 'Tampilkan password' } },
    }),
  },
  colors: {
    dark: ['#e4ece7', '#c3cfc8', '#a5b5ac', '#7c8c83', '#46544c', '#34403b', '#26302b', '#1d2522', '#161c19', '#101513'],
    hutan: ['#eaf7f1', '#d5ecdf', '#a9d8c0', '#7ac49f', '#53b383', '#3ba972', '#2c8f5e', '#1c7049', '#125a39', '#07412a'],
  },
})

const first = ['gray', 'blue', 'yellow']
const later = ['grape', 'cyan', 'orange']

// List paling kanan berarti "selesai", kecuali board hanya punya satu list.
export function listColor(index: number, count: number): string {
  if (count > 1 && index === count - 1) return 'green'
  return first[index] ?? later[index % later.length]
}

// Hanya owner yang bisa mengundang.
export const membersLabel = (role: Role) => (role === 'owner' ? 'Anggota dan undangan' : 'Anggota')
