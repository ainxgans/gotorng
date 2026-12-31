import '@mantine/tiptap/styles.css'
import { Button, FileButton, Group, Text, Textarea } from '@mantine/core'
import { Link, RichTextEditor } from '@mantine/tiptap'
import { IconMarkdown, IconPhotoPlus } from '@tabler/icons-react'
import Placeholder from '@tiptap/extension-placeholder'
import { Markdown } from '@tiptap/markdown'
import { useEditor, type Editor as Tiptap } from '@tiptap/react'
import { useEffect, useRef, useState } from 'react'
import type { CardFile, OnlineUser } from '../types'
import { baseExtensions, fitsEditor } from './markdown'
import { Mentions } from './Mentions'

type Props = {
  value: string // Markdown
  onChange: (value: string) => void
  onUpload: (file: File) => Promise<CardFile | undefined> // undefined: gagal dan sudah diberitahukan
  onUploading?: (busy: boolean) => void
  people: OnlineUser[] // yang bisa disebut dengan @
  label: string
  placeholder?: string
  readOnly?: boolean
  autoFocus?: boolean
  maxLength: number
}

const labels = {
  boldControlLabel: 'Tebal', italicControlLabel: 'Miring', strikeControlLabel: 'Coret', codeControlLabel: 'Kode',
  h2ControlLabel: 'Judul besar', h3ControlLabel: 'Judul kecil', bulletListControlLabel: 'Daftar', orderedListControlLabel: 'Daftar bernomor',
  blockquoteControlLabel: 'Kutipan', codeBlockControlLabel: 'Blok kode', linkControlLabel: 'Tautan', unlinkControlLabel: 'Hapus tautan',
  undoControlLabel: 'Urungkan', redoControlLabel: 'Ulangi',
  linkEditorInputLabel: 'Alamat tautan', linkEditorInputPlaceholder: 'https://contoh.id', linkEditorSave: 'Simpan',
  linkEditorExternalLink: 'Buka di tab baru', linkEditorInternalLink: 'Buka di tab yang sama',
}

const modeButton = { size: 'compact-xs', variant: 'subtle', color: 'gray' } as const

export function Editor(props: Props) {
  const [raw, setRaw] = useState(() => !fitsEditor(props.value))
  if (!raw) return <Visual {...props} onRaw={() => setRaw(true)} />
  const fits = fitsEditor(props.value)
  return (
    <div>
      <Textarea
        autoFocus={props.autoFocus}
        autosize
        minRows={5}
        maxRows={20}
        maxLength={props.maxLength}
        readOnly={props.readOnly}
        aria-label={props.label}
        placeholder={props.placeholder}
        value={props.value}
        onChange={(e) => props.onChange(e.currentTarget.value)}
      />
      <Group justify="space-between" mt={4} gap="xs">
        <Text size="xs" c="dimmed">{fits ? 'Ditulis sebagai Markdown.' : 'Tabel atau daftar tugas di sini hanya bisa diubah sebagai Markdown.'}</Text>
        {fits && <Button {...modeButton} onClick={() => setRaw(false)}>Editor visual</Button>}
      </Group>
    </div>
  )
}

const fileName = (file: CardFile) => file.name.replace(/[[\]\\]/g, '')

function Visual({ value, onChange, onUpload, onUploading, onRaw, people, label, placeholder, readOnly, autoFocus }: Props & { onRaw: () => void }) {
  const shown = useRef(value) // Markdown yang sedang ada di editor
  const self = useRef<Tiptap | null>(null)
  const [uploads, setUploads] = useState(0)
  const mentionKey = useRef<(e: KeyboardEvent) => boolean>(() => false)
  const live = useRef({ onChange, onUpload, onUploading, onRaw })
  useEffect(() => { live.current = { onChange, onUpload, onUploading, onRaw } })

  async function insert(files: File[]) {
    setUploads((n) => n + files.length)
    for (const file of files) {
      const saved = await live.current.onUpload(file)
      setUploads((n) => n - 1)
      const editor = self.current
      if (!saved || !editor || editor.isDestroyed) continue
      const src = `/api/files/${saved.id}`
      const node = saved.mime.startsWith('image/')
        ? { type: 'image', attrs: { src, alt: fileName(saved) } }
        : { type: 'text', text: fileName(saved), marks: [{ type: 'link', attrs: { href: src } }] }
      editor.chain().insertContent([node, { type: 'text', text: ' ' }]).run()
    }
  }

  const editor = useEditor({
    shouldRerenderOnTransaction: true,
    extensions: [...baseExtensions, Link, Placeholder.configure({ placeholder }), Markdown],
    content: value,
    contentType: 'markdown',
    autofocus: autoFocus ? 'end' : false,
    editable: !readOnly,
    editorProps: {
      attributes: { 'aria-label': label, role: 'textbox', 'aria-multiline': 'true' },
      handleKeyDown: (_, e) => mentionKey.current(e),
      handlePaste: (_, e) => {
        const files = [...(e.clipboardData?.files ?? [])]
        // Tempelan dari pengolah kata membawa teks sekaligus gambarnya; yang dipakai teksnya.
        if (!files.length || e.clipboardData?.getData('text/plain')) return false
        void insert(files)
        return true
      },
      handleDrop: (_, e) => {
        const files = [...(e.dataTransfer?.files ?? [])]
        if (!files.length) return false
        e.preventDefault()
        void insert(files)
        return true
      },
    },
    onUpdate: ({ editor }) => {
      shown.current = editor.isEmpty ? '' : editor.getMarkdown()
      live.current.onChange(shown.current)
    },
  })
  useEffect(() => { self.current = editor }, [editor])
  useEffect(() => { editor.setEditable(!readOnly, false) }, [editor, readOnly])
  useEffect(() => {
    if (value === shown.current) return
    shown.current = value
    if (fitsEditor(value)) editor.commands.setContent(value, { contentType: 'markdown', emitUpdate: false })
    else live.current.onRaw()
  }, [editor, value])

  const busy = uploads > 0
  useEffect(() => {
    if (!busy) return
    live.current.onUploading?.(true)
    return () => live.current.onUploading?.(false)
  }, [busy])

  return (
    <div>
      <RichTextEditor editor={editor} labels={labels} className="editor">
        {!readOnly && (
          <RichTextEditor.Toolbar>
            <RichTextEditor.ControlsGroup><RichTextEditor.Bold /><RichTextEditor.Italic /><RichTextEditor.Strikethrough /><RichTextEditor.Code /></RichTextEditor.ControlsGroup>
            <RichTextEditor.ControlsGroup><RichTextEditor.H2 /><RichTextEditor.H3 /></RichTextEditor.ControlsGroup>
            <RichTextEditor.ControlsGroup><RichTextEditor.BulletList /><RichTextEditor.OrderedList /><RichTextEditor.Blockquote /><RichTextEditor.CodeBlock /></RichTextEditor.ControlsGroup>
            <RichTextEditor.ControlsGroup>
              <RichTextEditor.Link />
              <FileButton multiple onChange={(files) => void insert(files)}>
                {(button) => (
                  <RichTextEditor.Control {...button} aria-label="Sisipkan gambar atau file" title="Sisipkan gambar atau file">
                    <IconPhotoPlus size={16} stroke={1.5} />
                  </RichTextEditor.Control>
                )}
              </FileButton>
            </RichTextEditor.ControlsGroup>
          </RichTextEditor.Toolbar>
        )}
        <div style={{ position: 'relative' }}>
          <RichTextEditor.Content />
          <Mentions editor={editor} people={people} keyRef={mentionKey} />
        </div>
      </RichTextEditor>
      {!readOnly && (
        <Group justify="space-between" mt={4} gap="xs">
          <Text size="xs" c="dimmed" role="status">{busy ? 'Mengunggah…' : 'Ketik @ untuk menyebut orang, atau tempel gambar.'}</Text>
          <Button {...modeButton} leftSection={<IconMarkdown size={14} />} onClick={onRaw}>Markdown</Button>
        </Group>
      )}
    </div>
  )
}
