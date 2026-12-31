import { Divider, Modal, PasswordInput, Stack, Text } from '@mantine/core'
import { notifications } from '@mantine/notifications'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import type { FormEvent } from 'react'
import { api } from './api'
import type { User } from './types'
import { BusyButton, ErrorText, NameForm } from './ui'

const saved = (message: string) => notifications.show({ color: 'green', message, closeButtonProps: { 'aria-label': 'Tutup' } })

export function Account({ me, opened, onClose }: { me: User; opened: boolean; onClose: () => void }) {
  const client = useQueryClient()
  return (
    <Modal opened={opened} onClose={onClose} title={<Text fw={700}>Akun</Text>}>
      <Stack gap="lg">
        <NameForm
          label="Nama"
          initial={me.name}
          submit="Simpan nama"
          create={(name) => api<User>('/api/me', { method: 'PATCH', body: { name } })}
          onDone={(user) => {
            client.setQueryData(['me'], user)
            void client.invalidateQueries({ predicate: (q) => q.queryKey[0] !== 'me' })
            saved('Nama diganti')
          }}
        />
        <Divider />
        <PasswordForm email={me.email} />
      </Stack>
    </Modal>
  )
}

function PasswordForm({ email }: { email: string }) {
  const change = useMutation({ mutationFn: (body: object) => api<void>('/api/me/password', { method: 'POST', body }) })
  function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const form = e.currentTarget
    const { current, password } = Object.fromEntries(new FormData(form))
    if (!change.isPending) change.mutate({ current, password }, { onSuccess: () => { form.reset(); saved('Password diganti. Perangkat lain sudah dikeluarkan.') } })
  }
  return (
    <form onSubmit={onSubmit}>
      <Stack>
        <input type="email" name="username" autoComplete="username" value={email} readOnly hidden />
        <PasswordInput name="current" label="Password sekarang" autoComplete="current-password" required />
        <PasswordInput name="password" label="Password baru" description="Minimal 8 karakter" autoComplete="new-password" minLength={8} required />
        <ErrorText error={change.error} />
        <BusyButton type="submit" busy={change.isPending}>Ganti password</BusyButton>
      </Stack>
    </form>
  )
}
