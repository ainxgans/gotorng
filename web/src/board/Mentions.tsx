import { Group, Popover } from '@mantine/core'
import { useId } from '@mantine/hooks'
import type { Editor } from '@tiptap/react'
import { useEffect, useState, type RefObject } from 'react'
import { Person } from '../Person'
import type { OnlineUser } from '../types'
import { mentionHref, mentionQuery, suggest } from './mention'

type Asking = { from: number; to: number; query: string }

// Posisi @ yang sedang diketik di depan kursor. Mention yang sudah jadi berupa link, jadi tidak dihitung.
function asking(editor: Editor): Asking | undefined {
  const { selection, doc, schema } = editor.state
  const { $from, empty, from: to } = selection
  if (!empty || !editor.isFocused || !editor.isEditable || editor.isActive('codeBlock') || editor.isActive('code')) return
  const query = mentionQuery($from.parent.textBetween(0, $from.parentOffset, undefined, '\ufffc'))
  if (query === undefined) return
  const from = to - query.length - 1
  return doc.rangeHasMark(from, from + 1, schema.marks.link) ? undefined : { from, to, query }
}

type Props = {
  editor: Editor
  people: OnlineUser[]
  keyRef: RefObject<(e: KeyboardEvent) => boolean> // dipanggil editor untuk tiap tombol; true berarti sudah ditangani
}

/** Daftar saran saat mengetik @; fokus tetap di editor. */
export function Mentions({ editor, people, keyRef }: Props) {
  const id = useId()
  const [active, setActive] = useState(0)
  const [closed, setClosed] = useState<number>() // posisi @ yang daftarnya ditutup dengan Escape
  const at = asking(editor)
  if (closed !== undefined && at?.from !== closed) setClosed(undefined) // @ yang baru membuka daftar lagi
  const found = at && at.from !== closed ? suggest(people, at.query) : []
  const open = found.length > 0
  const index = Math.min(active, found.length - 1)

  function pick(person: OnlineUser) {
    if (!at) return
    setActive(0)
    editor.chain().focus().insertContentAt({ from: at.from, to: at.to }, [
      { type: 'text', text: `@${person.name.replace(/[[\]\\]/g, '')}`, marks: [{ type: 'link', attrs: { href: mentionHref(person.id) } }] },
      { type: 'text', text: ' ' },
    ]).run()
  }

  useEffect(() => {
    keyRef.current = (e) => {
      if (!open || e.isComposing) return false
      if (e.key === 'ArrowDown') setActive((index + 1) % found.length)
      else if (e.key === 'ArrowUp') setActive((index - 1 + found.length) % found.length)
      else if (e.key === 'Enter' || e.key === 'Tab') pick(found[index])
      else if (e.key === 'Escape') setClosed(at?.from)
      else {
        setActive(0)
        return false
      }
      e.preventDefault()
      return true
    }
  })

  const option = open ? `${id}-${found[index].id}` : undefined
  useEffect(() => {
    if (!option) return
    const { dom } = editor.view
    // Atribut pertama membuat Escape hanya menutup daftar ini, bukan drawer di belakangnya.
    const attrs = { 'data-mantine-stop-propagation': 'true', 'aria-controls': id, 'aria-activedescendant': option }
    for (const [name, value] of Object.entries(attrs)) dom.setAttribute(name, value)
    return () => { for (const name of Object.keys(attrs)) dom.removeAttribute(name) }
  }, [editor, id, option])

  if (!at || !open) return null
  const caret = editor.view.coordsAtPos(at.from)
  const box = editor.view.dom.getBoundingClientRect()
  return (
    <div style={{ position: 'absolute', left: caret.left - box.left, top: caret.top - box.top, height: caret.bottom - caret.top }}>
      <Popover opened position="bottom-start" width={230} shadow="md" returnFocus={false} withinPortal>
        <Popover.Target><span style={{ display: 'block', width: 1, height: '100%' }} /></Popover.Target>
        <Popover.Dropdown p={4} id={id} role="listbox" aria-label="Sebut anggota">
          {found.map((p, i) => (
            <div
              key={p.id}
              id={`${id}-${p.id}`}
              role="option"
              aria-selected={i === index}
              className="mentionoption"
              onMouseEnter={() => setActive(i)}
              onMouseDown={(e) => { e.preventDefault(); pick(p) }}
            >
              <Group gap="xs" wrap="nowrap"><Person id={p.id} name={p.name} size={22} aria-hidden />{p.name}</Group>
            </div>
          ))}
        </Popover.Dropdown>
      </Popover>
    </div>
  )
}
