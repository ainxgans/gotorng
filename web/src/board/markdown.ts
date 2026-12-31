import { mergeAttributes } from '@tiptap/core'
import Image from '@tiptap/extension-image'
import { MarkdownManager } from '@tiptap/markdown'
import StarterKit from '@tiptap/starter-kit'

export const isOwnFile = (src: unknown): src is string => typeof src === 'string' && /^\/api\/files\/\d+$/.test(src)

/** Gambar dari server luar tampil sebagai teks, supaya server itu tidak bisa melacak siapa yang membuka card. */
const SafeImage = Image.extend({
  renderHTML({ HTMLAttributes }) {
    if (isOwnFile(HTMLAttributes.src)) return ['img', mergeAttributes(this.options.HTMLAttributes, HTMLAttributes)]
    return ['span', { class: 'outsideimg', title: String(HTMLAttributes.src ?? '') }, `Gambar: ${HTMLAttributes.alt || HTMLAttributes.src || ''}`]
  },
}).configure({ inline: true })

// Link ditambahkan terpisah oleh editor (versi Mantine dengan Ctrl+K).
export const baseExtensions = [StarterKit.configure({ underline: false, link: false }), SafeImage]

const manager = new MarkdownManager({ extensions: [StarterKit.configure({ underline: false }), SafeImage] })
const entities: Record<string, string> = { '&lt;': '<', '&gt;': '>', '&amp;': '&', '&nbsp;': ' ', '&quot;': '"' }
const words = (md: string) => md.replace(/&(lt|gt|amp|nbsp|quot);/g, (e) => entities[e]).match(/[\p{L}\p{N}]+/gu) ?? []
const taskItem = /^\s*(?:[-*+]|\d+[.)])\s+\[[ xX]\]\s/m

/**
 * Apakah editor visual bisa membuka tulisan ini tanpa menghilangkan isinya. Tabel dan daftar tugas,
 * misalnya, dibuang oleh editor, jadi tulisan seperti itu diedit sebagai Markdown mentah.
 */
export function fitsEditor(md: string): boolean {
  if (taskItem.test(md)) return false
  const left = new Map<string, number>()
  for (const w of words(manager.serialize(manager.parse(md)))) left.set(w, (left.get(w) ?? 0) + 1)
  return words(md).every((w) => {
    const n = left.get(w) ?? 0
    left.set(w, n - 1)
    return n > 0
  })
}

/** Komentar memperlakukan setiap baris baru sebagai baris baru, seperti saat diketik. */
export const keepLines = (md: string) => md.replace(/(?<! {2})\n/g, '  \n')
