import { expect, it } from 'vitest'
import { matches, nothing } from './props'

it('label saling melengkapi, label dan prioritas saling mempersempit', () => {
  const card = { labelIds: [1, 2], priority: 3 }
  expect(matches(card, nothing)).toBe(true)
  expect(matches(card, { labels: [2, 9], priorities: [] })).toBe(true)
  expect(matches(card, { labels: [9], priorities: [] })).toBe(false)
  expect(matches(card, { labels: [1], priorities: [4] })).toBe(false)
  expect(matches({ labelIds: [], priority: null }, { labels: [], priorities: [1] })).toBe(false)
})
