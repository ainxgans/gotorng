import { Typography } from '@mantine/core'
import type { ReactNode } from 'react'
import Markdown, { type Components } from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { isOwnFile } from './markdown'
import { isMention } from './mention'

// URL berbahaya (mis. javascript:) sudah dikosongkan react-markdown; jangan jadikan link.
const outside = (href: string | undefined, children: ReactNode, title?: string) =>
  href ? <a href={href} title={title} target="_blank" rel="noopener noreferrer">{children}</a> : <span>{children}</span>

const components: Components = {
  a: ({ href, children, title, node }) =>
    isMention(href) ? <span className="mention">{children}</span> :
    // Gambar di dalam link sudah jadi link sendiri, jadi link luarnya ditaruh di sebelahnya.
    node?.children.some((c) => c.type === 'element' && c.tagName === 'img')
      ? <>{children} ({outside(href, 'tautan', title)})</>
      : outside(href, children, title),
  img: ({ src, alt, title }) =>
    isOwnFile(src)
      ? <a href={src} target="_blank" rel="noopener noreferrer"><img src={src} alt={alt || 'Gambar'} title={title} loading="lazy" /></a>
      // Gambar luar tidak dimuat otomatis, supaya server luar tidak bisa melacak siapa yang membaca card.
      : outside(typeof src === 'string' ? src : undefined, alt || 'Gambar', title),
}

export function Rendered({ children }: { children: string }) {
  return (
    <Typography fz="sm" className="markdown">
      <Markdown remarkPlugins={[remarkGfm]} components={components}>{children}</Markdown>
    </Typography>
  )
}
