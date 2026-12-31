type Named = { id: number; name: string }

export const mentionHref = (id: number) => `/u/${id}`
export const isMention = (href: unknown): href is string => typeof href === 'string' && /^\/u\/\d+$/.test(href)

/** Yang sedang diketik setelah @ di ujung teks; undefined bila bukan mention, misalnya alamat email. */
export const mentionQuery = (before: string) => /(?:^|[\s(])@([^@\n]{0,40})$/u.exec(before)?.[1]

/** Cocok kalau salah satu kata di namanya diawali kata kunci. */
export const suggest = <T extends Named>(people: T[], query: string): T[] =>
  people.filter((p) => ` ${p.name}`.toLowerCase().includes(` ${query.toLowerCase()}`)).slice(0, 6)

/** Markdown jadi teks satu baris untuk cuplikan. Cuplikan bisa terpotong di tengah link. */
export const plainText = (md: string) =>
  md.replace(/!?\[([^\]]*)\]\([^)]*\)?/g, '$1').replace(/[*_~`]{2,}|^[#>\s-]+/gm, '').replace(/\\([^\w\s])/g, '$1').replace(/\s+/g, ' ').trim()
