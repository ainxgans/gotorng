import { Alert, Button, Group, Modal, Skeleton, Stack, Text, TextInput, Title, VisuallyHidden, type ButtonProps, type ElementProps } from '@mantine/core'
import { useMutation } from '@tanstack/react-query'
import { Component, useEffect, useRef, useState, type FormEvent, type ReactNode, type RefObject } from 'react'
import { Link, useLocation } from 'react-router'

export function Logo() {
  return (
    <Group gap={9} wrap="nowrap">
      <svg width="24" height="24" viewBox="0 0 24 24" aria-hidden="true">
        <rect x="1" y="3" width="6" height="18" rx="2" fill="#53b383" />
        <rect x="9" y="3" width="6" height="11" rx="2" fill="#f2b632" />
        <rect x="17" y="3" width="6" height="15" rx="2" fill="#7ac49f" />
      </svg>
      <Text component="span" fw={700} size="lg" lh={1}>gotong</Text>
    </Group>
  )
}

// Tetap bisa difokus selama menunggu: tombol `disabled` membuat fokus jatuh ke body.
export function BusyButton({ busy, children, onClick, ...props }: ButtonProps & ElementProps<'button', keyof ButtonProps> & { busy: boolean }) {
  return (
    <>
      <Button
        {...props}
        aria-label={busy ? undefined : props['aria-label']}
        aria-disabled={busy || undefined}
        data-disabled={busy || undefined}
        onClick={(e) => (busy ? e.preventDefault() : onClick?.(e))}
      >
        {busy ? 'Memproses…' : children}
      </Button>
      <VisuallyHidden role="status">{busy && 'Memproses…'}</VisuallyHidden>
    </>
  )
}

export function Message({ title }: { title: string }) {
  return (
    <Stack align="center" ta="center" maw={440} mx="auto" px="md" py={64}>
      <Title order={1} size="h3">{title}</Title>
      <Button component={Link} to="/" variant="light">Kembali ke beranda</Button>
    </Stack>
  )
}

export function LoadError({ error, onRetry }: { error: Error; onRetry: () => void }) {
  return (
    <Alert color="red" role="alert" mb="md">
      <Group justify="space-between" gap="sm">
        <Text size="sm">{error.message}</Text>
        <Button size="xs" variant="default" onClick={onRetry}>Coba lagi</Button>
      </Group>
    </Alert>
  )
}

export function ErrorText({ error }: { error: Error | null }) {
  return error && <Alert color="red" role="alert">{error.message}</Alert>
}

export function ConfirmButton(props: {
  label: string
  ariaLabel?: string
  title: string
  children: ReactNode
  pending: boolean
  onConfirm: () => void
  focusAfter?: RefObject<HTMLElement | null> // dipakai bila tombol ini hilang setelah dikonfirmasi
  onOpenChange?: (opened: boolean) => void
}) {
  const [opened, setOpened] = useState(false)
  const { onOpenChange } = props
  useEffect(() => {
    if (!opened) return
    onOpenChange?.(true)
    return () => onOpenChange?.(false)
  }, [opened, onOpenChange])
  const trigger = useRef<HTMLButtonElement>(null)
  const close = (target: HTMLElement | null = trigger.current) => {
    setOpened(false)
    target?.focus()
  }

  return (
    <>
      <BusyButton
        ref={trigger}
        busy={props.pending}
        variant="default"
        size="xs"
        aria-label={props.ariaLabel}
        onClick={() => setOpened(true)}
      >
        {props.label}
      </BusyButton>
      <Modal opened={opened} onClose={() => close()} returnFocus={false} title={<Text fw={700}>{props.title}</Text>}>
        <Text size="sm">{props.children}</Text>
        <Group justify="flex-end" mt="lg" gap="sm">
          <Button variant="default" data-autofocus onClick={() => close()}>Batal</Button>
          <Button
            color="red.9"
            onClick={() => {
              close(props.focusAfter?.current ?? trigger.current)
              props.onConfirm()
            }}
          >
            {props.label}
          </Button>
        </Group>
      </Modal>
    </>
  )
}

export function NameForm<T>(props: { label: string; initial?: string; submit: string; create: (name: string) => Promise<T>; onDone: (result: T) => void }) {
  const create = useMutation({ mutationFn: props.create, onSuccess: props.onDone })

  function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    create.mutate(String(new FormData(e.currentTarget).get('name')))
  }

  return (
    <form onSubmit={onSubmit}>
      <Stack>
        <TextInput name="name" label={props.label} defaultValue={props.initial} maxLength={100} required data-autofocus autoComplete="off" />
        <ErrorText error={create.error} />
        <BusyButton type="submit" busy={create.isPending}>{props.submit}</BusyButton>
      </Stack>
    </form>
  )
}

export function PageSkeleton({ component = 'main' }: { component?: 'main' | 'div' }) {
  return (
    <Stack component={component} maw={440} mx="auto" px="md" py={64} aria-busy="true">
      <VisuallyHidden>Memuat…</VisuallyHidden>
      <Skeleton height={32} width={200} />
      <Skeleton height={180} />
    </Stack>
  )
}

type BoundaryState = { path: string; error: unknown }

class Boundary extends Component<{ path: string; children: ReactNode }, BoundaryState> {
  state: BoundaryState = { path: this.props.path, error: null }

  // Pindah halaman menghapus keadaan gagal.
  static getDerivedStateFromProps({ path }: { path: string }, state: BoundaryState) {
    return path === state.path ? null : { path, error: null }
  }

  static getDerivedStateFromError(error: unknown) {
    return { error }
  }

  render() {
    const { error } = this.state
    if (!error) return this.props.children
    // Nama 'ChunkError' dipasang oleh lazyPage di main.tsx.
    const chunk = error instanceof Error && error.name === 'ChunkError'
    const message = chunk ? 'Halaman gagal dimuat.' : 'Terjadi kesalahan di halaman ini.'
    return (
      <Stack maw={440} mx="auto" px="md" py={64}>
        <LoadError error={new Error(message)} onRetry={() => location.reload()} />
      </Stack>
    )
  }
}

export function CardSkeleton() {
  return (
    <Stack aria-busy="true">
      <VisuallyHidden>Memuat card…</VisuallyHidden>
      <Skeleton height={32} width="70%" />
      <Skeleton height={120} />
      <Skeleton height={200} />
    </Stack>
  )
}

export function RouteBoundary({ children }: { children: ReactNode }) {
  return <Boundary path={useLocation().pathname}>{children}</Boundary>
}
