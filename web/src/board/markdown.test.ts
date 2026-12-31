import { describe, expect, it } from 'vitest'
import { fitsEditor, isOwnFile, keepLines } from './markdown'

describe('fitsEditor', () => {
  it('menerima yang bisa disimpan ulang tanpa kehilangan isi', () => {
    for (const md of ['', '# Judul\n\n**tebal** _miring_ ~~coret~~\n\n- a\n  - b\n\n1. x', '```js\nlet a = 1 < 2\n```', 'a_b_c & <tag> 1 * 2',
      'teks ![foto](/api/files/3)', 'https://contoh.id/a_b', '> kutip', '<img src=x onerror=alert(1)>']) {
      expect(fitsEditor(md), md).toBe(true)
    }
  })

  it('menolak yang isinya akan hilang', () => {
    expect(fitsEditor('| a | b |\n|---|---|\n| 1 | 2 |')).toBe(false)
    expect(fitsEditor('- [ ] tugas\n- [x] beres')).toBe(false)
  })
})

describe('isOwnFile', () => {
  it('hanya file di aplikasi ini', () => {
    expect(isOwnFile('/api/files/12')).toBe(true)
    for (const src of ['https://jahat.id/api/files/12', '//jahat.id/api/files/1', '/api/files/1/../../logout', 'data:image/png;base64,x', undefined]) {
      expect(isOwnFile(src)).toBe(false)
    }
  })
})

it('keepLines menjaga baris baru tanpa menggandakan yang sudah ada', () => {
  expect(keepLines('a\nb  \nc\n\nd')).toBe('a  \nb  \nc  \n  \nd')
})
