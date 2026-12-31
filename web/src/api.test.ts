import { afterEach, expect, test, vi } from 'vitest'
import { api, ApiError, makeQueryClient, safeNext } from './api'

afterEach(() => vi.unstubAllGlobals())

const respond = (status: number, body: string | null) =>
  vi.stubGlobal('fetch', vi.fn(async () => new Response(body, { status })))

const failure = () => api('/api/x').then(() => expect.unreachable(), (e: ApiError) => e)

test('safeNext hanya menerima path di origin sendiri', () => {
  expect(safeNext('/b/1')).toBe('/b/1')
  expect(safeNext('/b/1/c/2?x=1#y')).toBe('/b/1/c/2?x=1#y')
  for (const bad of [null, '', 'b/1', '//evil.com', '/\\evil.com', '/\t/evil.com', 'https://evil.com']) {
    expect(safeNext(bad)).toBe('/')
  }
})

test('409 melempar ApiError dengan status dan data', async () => {
  respond(409, '{"error":"Sudah diubah","card":{"id":1}}')
  const e = await failure()
  expect(e).toBeInstanceOf(ApiError)
  expect(e).toMatchObject({ status: 409, message: 'Sudah diubah', data: { card: { id: 1 } } })
})

test('204 menghasilkan undefined', async () => {
  respond(204, null)
  await expect(api('/api/logout', { method: 'POST' })).resolves.toBeUndefined()
})

test('body dikirim sebagai JSON', async () => {
  respond(200, '{"id":1}')
  await expect(api('/api/login', { method: 'POST', body: { email: 'a' } })).resolves.toEqual({ id: 1 })
  expect(fetch).toHaveBeenCalledWith('/api/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: '{"email":"a"}',
  })
})

test('server tidak terjangkau atau balasan bukan JSON memberi pesan yang jelas', async () => {
  vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('Failed to fetch') }))
  expect(await failure()).toMatchObject({ status: 0, message: expect.stringContaining('Tidak bisa menghubungi server') })
  for (const status of [200, 502]) {
    respond(status, '<html>Bad Gateway</html>')
    expect(await failure()).toMatchObject({ status, message: expect.stringContaining('tidak dikenali') })
  }
})

test('401 dari query atau mutation mana pun mengosongkan me', async () => {
  respond(401, '{"error":"Silakan masuk terlebih dahulu"}')
  const client = makeQueryClient()
  const run = [
    () => client.fetchQuery({ queryKey: ['x'], queryFn: () => api('/api/x') }),
    () => client.getMutationCache().build(client, { mutationFn: () => api('/api/x') }).execute(undefined),
  ]
  for (const call of run) {
    client.setQueryData(['me'], { id: 1 })
    await expect(call()).rejects.toBeInstanceOf(ApiError)
    expect(client.getQueryData(['me'])).toBeNull()
  }
  expect(fetch).toHaveBeenCalledTimes(2)
})
