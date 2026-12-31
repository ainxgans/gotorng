import { describe, expect, it } from 'vitest'
import { ApiError, guardSession, makeQueryClient, reportError } from './api'

const expired = new ApiError(401, 'x')

describe('sesi berakhir', () => {
  it('keluar terpusat, kecuali penjaga menahan karena ada tulisan', () => {
    const client = makeQueryClient()
    client.setQueryData(['me'], { id: 1 })
    let asked = 0
    const release = guardSession(() => ++asked > 0)
    reportError(client, expired)
    expect(client.getQueryData(['me'])).toEqual({ id: 1 })
    reportError(client, new ApiError(500, 'x'))
    expect(asked).toBe(1)
    release()
    reportError(client, expired)
    expect(client.getQueryData(['me'])).toBeNull()
  })
})
