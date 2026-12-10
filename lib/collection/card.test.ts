import assert from 'node:assert/strict'
import test from 'node:test'

import { buildMiniatureCardsFromEntries } from './card'
import type { CollectionEntry } from '@/lib/types/collection'

function miniatureEntry(pointsTotal: number | null): CollectionEntry {
  return {
    domain: 'miniature',
    catalogId: 'unit-1',
    ownershipId: 'ownership-1',
    displayName: 'Intercessor Squad',
    image: null,
    status: 'owned',
    detailTarget: null,
    metadata: {
      model_count: 5,
      points_total: pointsTotal,
      system: 'wh40k',
      system_name: 'Warhammer 40,000',
    },
  }
}

test('miniature cards do not present zero as a valid points cost', () => {
  const [item] = buildMiniatureCardsFromEntries([miniatureEntry(0)])
  assert.equal(item.card.kind, 'miniature')
  if (item.card.kind !== 'miniature') return
  assert.equal(item.card.pointsTotal, null)
})

test('miniature cards preserve a positive points cost', () => {
  const [item] = buildMiniatureCardsFromEntries([miniatureEntry(95)])
  assert.equal(item.card.kind, 'miniature')
  if (item.card.kind !== 'miniature') return
  assert.equal(item.card.pointsTotal, 95)
})

test('miniature cards keep an unknown points cost unavailable', () => {
  const [item] = buildMiniatureCardsFromEntries([miniatureEntry(null)])
  assert.equal(item.card.kind, 'miniature')
  if (item.card.kind !== 'miniature') return
  assert.equal(item.card.pointsTotal, null)
})
