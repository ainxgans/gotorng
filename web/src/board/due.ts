export interface DueLabel {
  text: string
  tone: 'late' | 'today' | 'normal'
}

// Dihitung di UTC supaya jumlah hari tidak meleset oleh zona waktu atau jam musim panas.
const utc = (date: string) => {
  const [y, m, d] = date.split('-').map(Number)
  return Date.UTC(y, m - 1, d)
}
const short: Intl.DateTimeFormatOptions = { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' }
const sameYear = new Intl.DateTimeFormat('id-ID', short)
const otherYear = new Intl.DateTimeFormat('id-ID', { ...short, year: 'numeric' })

export function dueLabel(dueDate: string, today: string): DueLabel {
  const days = (utc(dueDate) - utc(today)) / 86_400_000
  if (days < 0) return { text: `Terlambat ${-days} hari`, tone: 'late' }
  if (days === 0) return { text: 'Hari ini', tone: 'today' }
  const format = dueDate.slice(0, 4) === today.slice(0, 4) ? sameYear : otherYear
  return { text: format.format(utc(dueDate)), tone: 'normal' }
}
