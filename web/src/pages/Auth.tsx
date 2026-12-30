import { Anchor, PasswordInput, Stack, Text, TextInput, Title } from '@mantine/core'
import { IconAt, IconLock, IconUser } from '@tabler/icons-react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import type { FormEvent } from 'react'
import { Link, Navigate, useLocation, useSearchParams } from 'react-router'
import { api, safeNext, useMe } from '../api'
import type { User } from '../types'
import { BusyButton, ErrorText, Logo, PageSkeleton } from '../ui'
import BoardPreview from './BoardPreview'

export default function Auth({ mode }: { mode: 'masuk' | 'daftar' }) {
  const register = mode === 'daftar'
  const client = useQueryClient()
  const me = useMe()
  const { search } = useLocation()
  const [params] = useSearchParams()
  const submit = useMutation({
    mutationFn: (body: object) => api<User>(register ? '/api/register' : '/api/login', { method: 'POST', body }),
    onSuccess: async (user) => {
      await client.cancelQueries()
      client.removeQueries({ predicate: (q) => q.queryKey[0] !== 'me' })
      client.setQueryData(['me'], user)
    },
  })

  if (me.data) return <Navigate to={safeNext(params.get('next'))} replace />
  if (!me.isFetched) return <PageSkeleton />

  function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    submit.mutate(Object.fromEntries(new FormData(e.currentTarget)))
  }

  return (
    <div className="login">
      <Stack component="main" className="loginform" justify="center" gap="lg">
        <Logo />
        <div>
          <Title order={1} size={30}>{register ? 'Buat akun' : 'Masuk ke gotong'}</Title>
          <Text c="dimmed" mt={4}>
            {register ? 'Setelah ini kamu bisa membuat workspace atau gabung lewat link.' : 'Lihat siapa mengerjakan apa, langsung saat berubah.'}
          </Text>
        </div>
        <form onSubmit={onSubmit}>
          <Stack>
            {register && <TextInput name="name" label="Nama" size="md" leftSection={<IconUser size={17} />} autoComplete="name" maxLength={100} required />}
            <TextInput name="email" label="Email" type="email" size="md" leftSection={<IconAt size={17} />} autoComplete="email" required />
            <PasswordInput
              name="password"
              label="Password"
              size="md"
              leftSection={<IconLock size={17} />}
              description={register ? 'Minimal 8 karakter' : undefined}
              autoComplete={register ? 'new-password' : 'current-password'}
              minLength={register ? 8 : undefined}
              required
            />
            <ErrorText error={submit.error} />
            <BusyButton type="submit" size="md" busy={submit.isPending}>{register ? 'Daftar' : 'Masuk'}</BusyButton>
          </Stack>
        </form>
        <Text size="sm">
          {register ? 'Sudah punya akun? ' : 'Belum punya akun? '}
          <Anchor component={Link} to={{ pathname: register ? '/masuk' : '/daftar', search }} fw={600}>
            {register ? 'Masuk' : 'Daftar'}
          </Anchor>
        </Text>
      </Stack>
      <BoardPreview />
    </div>
  )
}
