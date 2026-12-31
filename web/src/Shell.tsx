import { ActionIcon, AppShell, Badge, Box, Burger, Group, Indicator, Menu, NavLink, SegmentedControl, Skeleton, Stack, Text, Tooltip, UnstyledButton, VisuallyHidden, useMantineColorScheme, type MantineColorScheme } from '@mantine/core'
import { useDisclosure, useHotkeys, useMediaQuery } from '@mantine/hooks'
import { Notifications } from '@mantine/notifications'
import '@mantine/notifications/styles.css'
import { IconBell, IconChecklist, IconHome, IconLayoutKanban, IconLogout, IconSearch, IconSelector, IconSettings, IconUser } from '@tabler/icons-react'
import { Suspense, useEffect, useRef, useState, type RefObject } from 'react'
import { flushSync } from 'react-dom'
import { Link, Outlet, useLocation } from 'react-router'
import { Account } from './Account'
import { useLogout, useMe, useWorkspaces } from './api'
import { useInbox } from './inbox'
import { Person } from './Person'
import { Search } from './Search'
import { membersLabel } from './theme'
import { Logo, PageSkeleton, RouteBoundary } from './ui'

export default function Shell() {
  const [opened, nav] = useDisclosure(false)
  const mobile = useMediaQuery('(max-width: 47.99em)')
  const { pathname } = useLocation()
  const main = useRef<HTMLElement>(null)
  const previous = useRef(pathname)
  const burger = useRef<HTMLButtonElement>(null)
  const covering = mobile && opened
  const unread = useInbox().data?.unread ?? 0
  const [searching, search] = useDisclosure(false)
  useHotkeys([['mod+K', search.open]])

  // Ditutup sinkron dulu: selama nav terbuka isi masih inert dan tidak bisa difokus.
  function closeNav(focus: RefObject<HTMLElement | null>) {
    flushSync(nav.close)
    focus.current?.focus()
  }

  useEffect(() => {
    if (!covering) return
    const onKey = (e: KeyboardEvent) => {
      // Escape di menu akun hanya menutup menunya.
      if (e.key === 'Escape' && !(e.target as Element).closest('[role="menu"]')) closeNav(burger)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })

  // Tombol pemicu navigasi bisa ikut hilang; fokus dikembalikan ke isi, bukan dibiarkan di body.
  useEffect(() => {
    if (previous.current === pathname) return
    previous.current = pathname
    if (document.activeElement === document.body) main.current?.focus()
  }, [pathname])

  return (
    <>
      <Notifications position="bottom-right" />
      <Search opened={searching} onClose={search.close} />
      <a href="#isi" className="skip" onClick={(e) => { e.preventDefault(); closeNav(main) }}>Langsung ke isi</a>
      <AppShell navbar={{ width: 256, breakpoint: 'sm', collapsed: { mobile: !opened } }} header={{ height: { base: 52, sm: 0 } }}>
        <AppShell.Header hiddenFrom="sm" className="mobilebar">
          <Group h="100%" px="md">
            <Burger ref={burger} opened={opened} onClick={nav.toggle} size="sm" color="#fff" aria-label="Menu" aria-expanded={opened} />
            <Logo />
            <Indicator ml="auto" disabled={!unread} color="red.9" size={16} offset={4} label={unread > 9 ? '9+' : unread}>
              <ActionIcon component={Link} to="/notifikasi" size="lg" variant="subtle" className="onDark" aria-label={unread ? `Notifikasi, ${unread} belum dibaca` : 'Notifikasi'}>
                <IconBell size={20} />
              </ActionIcon>
            </Indicator>
          </Group>
        </AppShell.Header>
        <AppShell.Navbar
          p="sm"
          className="nav"
          aria-label="Navigasi utama"
          inert={mobile && !opened}
          onClick={(e) => { if (covering && (e.target as Element).closest('a')) closeNav(main) }}
        >
          <Sidebar pathname={pathname} unread={unread} onSearch={() => { nav.close(); search.open() }} />
        </AppShell.Navbar>
        <AppShell.Main id="isi" ref={main} tabIndex={-1} inert={covering}>
          <RouteBoundary>
            <Suspense fallback={<PageSkeleton component="div" />}>
              <Outlet />
            </Suspense>
          </RouteBoundary>
        </AppShell.Main>
      </AppShell>
    </>
  )
}

function Sidebar({ pathname, unread, onSearch }: { pathname: string; unread: number; onSearch: () => void }) {
  const [account, setAccount] = useState(false)
  const { data: me } = useMe()
  const workspaces = useWorkspaces()
  const logout = useLogout()
  const { colorScheme, setColorScheme } = useMantineColorScheme()
  const boardId = Number(pathname.match(/^\/b\/(\d+)/)?.[1])

  return (
    <>
      <Box px={8} mb="lg" visibleFrom="sm"><Logo /></Box>
      <NavLink component={Link} to="/" label="Beranda" leftSection={<IconHome size={17} />} active={pathname === '/'} aria-current={pathname === '/' ? 'page' : undefined} />
      <NavLink component={Link} to="/tugas" label="Tugas saya" leftSection={<IconChecklist size={17} />} active={pathname === '/tugas'} aria-current={pathname === '/tugas' ? 'page' : undefined} />
      <NavLink
        component={Link}
        to="/notifikasi"
        label="Notifikasi"
        leftSection={<IconBell size={17} />}
        active={pathname === '/notifikasi'}
        aria-current={pathname === '/notifikasi' ? 'page' : undefined}
        rightSection={unread > 0 && (
          <Badge size="sm" color="red.9" variant="filled">{unread > 99 ? '99+' : unread}<VisuallyHidden> belum dibaca</VisuallyHidden></Badge>
        )}
      />
      <NavLink component="button" type="button" label="Cari" title="Ctrl+K" leftSection={<IconSearch size={17} />} onClick={onSearch} />
      <Box flex={1} mt="md" mih={0} style={{ overflowY: 'auto' }}>
        {workspaces.isPending && (
          <Stack gap="sm" px={12} aria-busy="true">
            <VisuallyHidden>Memuat daftar board…</VisuallyHidden>
            {[110, 180, 150, 170].map((w) => <Skeleton key={w} height={16} width={w} opacity={0.2} />)}
          </Stack>
        )}
        {workspaces.isError && (
          <Box px={12} mb="md" role="alert">
            <Text size="xs">{workspaces.error.message}</Text>
            <UnstyledButton className="retry" onClick={() => workspaces.refetch()}>Coba lagi</UnstyledButton>
          </Box>
        )}
        {workspaces.data?.length === 0 && <Text size="sm" px={12} className="faint">Belum ada workspace.</Text>}
        {workspaces.data?.map((w) => (
          <Box key={w.id} mb="md">
            <Group justify="space-between" wrap="nowrap" px={12} mb={4}>
              <Text size="xs" fw={600} className="faint" truncate>{w.name}</Text>
              <ActionIcon component={Link} to={`/w/${w.id}`} size={28} variant="subtle" className="onDark" aria-label={`${membersLabel(w.role)} ${w.name}`}>
                <IconSettings size={14} />
              </ActionIcon>
            </Group>
            {w.boards.length === 0 && <Text size="xs" px={12} className="faint">Belum ada board.</Text>}
            {w.boards.map((b) => (
              <NavLink
                key={b.id}
                component={Link}
                to={`/b/${b.id}`}
                label={b.name}
                leftSection={<IconLayoutKanban size={17} />}
                active={boardId === b.id}
                aria-current={boardId === b.id ? 'page' : undefined}
                rightSection={b.overdueCount > 0 && (
                  <Tooltip label={`${b.overdueCount} card terlambat`}>
                    <Badge size="sm" color="red.9" variant="filled" circle>
                      <span aria-hidden="true">{b.overdueCount}</span>
                      <VisuallyHidden>{b.overdueCount} card terlambat</VisuallyHidden>
                    </Badge>
                  </Tooltip>
                )}
              />
            ))}
          </Box>
        ))}
      </Box>
      {logout.isError && <Text size="xs" px={12} mb="xs" role="alert">{logout.error.message}</Text>}
      <VisuallyHidden role="status">{logout.isPending && 'Memproses…'}</VisuallyHidden>
      {me && (
        <Menu width="target" position="top" menuItemTabIndex={0}>
          <Menu.Target>
            <UnstyledButton className="me">
              <Group gap="sm" wrap="nowrap">
                <Person id={me.id} name={me.name} size={32} aria-hidden />
                <Box flex={1} miw={0}>
                  <Text size="sm" fw={600} truncate>{me.name}</Text>
                  <Text size="xs" className="faint" truncate>{logout.isPending ? 'Memproses…' : me.email}</Text>
                </Box>
                <IconSelector size={16} aria-hidden="true" />
              </Group>
            </UnstyledButton>
          </Menu.Target>
          <Menu.Dropdown>
            <Menu.Label>Tampilan</Menu.Label>
            <SegmentedControl
              fullWidth
              size="xs"
              mx={6}
              mb={6}
              aria-label="Tampilan"
              value={colorScheme}
              onChange={(v) => setColorScheme(v as MantineColorScheme)}
              data={[{ value: 'light', label: 'Terang' }, { value: 'dark', label: 'Gelap' }, { value: 'auto', label: 'Sistem' }]}
            />
            <Menu.Divider />
            <Menu.Item leftSection={<IconUser size={15} />} onClick={() => setAccount(true)}>Akun</Menu.Item>
            <Menu.Item leftSection={<IconLogout size={15} />} onClick={() => { if (!logout.isPending) logout.mutate() }}>Keluar</Menu.Item>
          </Menu.Dropdown>
        </Menu>
      )}
      {me && <Account me={me} opened={account} onClose={() => setAccount(false)} />}
    </>
  )
}
