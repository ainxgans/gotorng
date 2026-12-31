import { expect, it } from 'vitest'
import { fitsEditor } from './markdown'
import { isMention, mentionQuery, plainText, suggest } from './mention'

it('mengenali @ yang sedang diketik, bukan alamat email', () => {
  expect(mentionQuery('halo @')).toBe('')
  expect(mentionQuery('@bu')).toBe('bu')
  expect(mentionQuery('tanya @budi san')).toBe('budi san')
  expect(mentionQuery('kirim ke ani@rt')).toBeUndefined()
  expect(mentionQuery('halo')).toBeUndefined()
})

it('mencari dari awal setiap kata di nama', () => {
  const people = [{ id: 1, name: 'Budi Santoso' }, { id: 2, name: 'Ani Budiman' }, { id: 3, name: 'Cici' }]
  expect(suggest(people, 'bud').map((p) => p.id)).toEqual([1, 2])
  expect(suggest(people, 'budi s').map((p) => p.id)).toEqual([1])
  expect(suggest(people, 'di')).toEqual([])
  expect(suggest(people, '')).toHaveLength(3)
})

it('cuplikan bersih dari penanda Markdown, juga saat terpotong', () => {
  expect(plainText('## Halo\n\n**[@Budi](/u/2)** lihat ![foto](/api/files/3)\n- satu')).toBe('Halo @Budi lihat foto satu')
  expect(plainText('tanya [@Budi](/u')).toBe('tanya @Budi')
})

it('mention hanya link ke user, dan aman dibuka editor', () => {
  expect(isMention('/u/12')).toBe(true)
  for (const href of ['/u/12/x', 'https://jahat.id/u/1', undefined]) expect(isMention(href)).toBe(false)
  expect(fitsEditor('halo [@Budi S.](/u/2) apa kabar')).toBe(true)
})
