import type { CollectionEntry, CollectionMetadata } from '@/lib/types/collection'

import {
  mapMiniatureCollectionToCollectionEntry,
  mapUserMiniatureToCollectionEntry,
  mapMiniatureWishlistToCollectionEntry,
  mapTCGCollectionToCollectionEntry,
  mapUserGameExpansionToCollectionEntry,
  mapUserGameToCollectionEntry,
} from './adapter'

export interface RPGCatalogItemInput {
  game_id: string
  rpg?: {
    id?: string | null
    name?: string | null
  } | {
    id?: string | null
    name?: string | null
  }[] | null
}

export interface CollectionQueryInputs {
  userGames?: Array<{
    id: string
    game_id: string
    status?: string | null
    game?: {
      id?: string | null
      name?: string | null
      image_url?: string | null
      thumbnail_url?: string | null
      category?: string | null
      year?: number | null
      min_players?: number | null
      max_players?: number | null
      min_playtime?: number | null
      max_playtime?: number | null
      bgg_rating?: number | null
    } | null
  }>
  tcgCollection?: Array<{
    id: string
    card_id?: string | null
    quantity?: number | null
    condition?: string | null
    foil?: boolean | null
    card?: {
      id?: string | null
      external_id?: string | null
      name?: string | null
      tcg_system?: string | null
      set_name?: string | null
      set_code?: string | null
      rarity?: string | null
      image_url?: string | null
      mana_cost?: string | null
      type_line?: string | null
      card_type?: string | null
      cmc?: number | null
      price_usd?: number | null
    } | null
  }>
  miniatureCollection?: Array<{
    id: string
    army_id?: string | null
    army_name?: string | null
    unit_id?: string | null
    owned?: boolean | null
    model_count?: number | null
    points_total?: number | null
    paint_status?: string | null
    custom_name?: string | null
    upgrades?: unknown
    is_warlord?: boolean | null
    unit?: {
      id?: string | null
      name?: string | null
      unit_type?: string | null
      base_points?: number | null
      model_count_min?: number | null
      model_count_max?: number | null
      image_url?: string | null
      image_source_url?: string | null
      faction?: {
        id?: string | null
        name?: string | null
        system?: {
          id?: string | null
          code?: string | null
          name?: string | null
        } | null
      } | null
    } | null
  }>
  userMiniatures?: Array<{
    id: string
    name: string
    system_name?: string | null
    faction_name?: string | null
    unit_type?: string | null
    model_count?: number | null
    points_total?: number | null
    paint_status?: string | null
    image_url?: string | null
    notes?: string | null
  }>
  miniatureWishlist?: Array<{
    id: string
    unit_id?: string | null
    created_at?: string | null
    unit?: {
      id?: string | null
      name?: string | null
      unit_type?: string | null
      base_points?: number | null
      model_count_min?: number | null
      model_count_max?: number | null
      image_url?: string | null
      image_source_url?: string | null
      faction?: {
        id?: string | null
        name?: string | null
        system?: {
          id?: string | null
          code?: string | null
          name?: string | null
        } | null
      } | null
    } | null
  }>
  expansions?: Array<{
    id: string
    game_expansion_id?: string | null
    user_id?: string | null
    status?: string | null
    game_expansion?: {
      id?: string | null
      base_game_id?: string | null
      name?: string | null
      year?: number | null
      image_url?: string | null
      base_game?: {
        id?: string | null
        name?: string | null
        category?: string | null
      } | null
    } | null
  }>
  rpgCatalogItems?: RPGCatalogItemInput[]
}

const DOMAIN_ORDER: Record<string, number> = {
  board_game: 0,
  rpg: 1,
  tcg: 2,
  miniature: 3,
}

interface RPGGroupMeta {
  id: string
  name: string
  totalItemCount: number
  ownedItemCount: number
}

function enrichRPGEntry(entry: CollectionEntry, groups: RPGGroupMeta[]): CollectionEntry {
  if (entry.domain !== 'rpg' || groups.length === 0) {
    return entry
  }

  const metadata: CollectionMetadata = {
    ...entry.metadata,
    rpg_catalogs: groups,
  }

  return { ...entry, metadata }
}

function buildRPGGroupMetadata(
  userGames: CollectionQueryInputs['userGames'],
  catalogItems: RPGCatalogItemInput[],
): Map<string, RPGGroupMeta[]> {
  const totalByGroup = new Map<string, RPGGroupMeta>()
  const gamesByGroup = new Map<string, Set<string>>()

  for (const item of catalogItems) {
    const relations = Array.isArray(item.rpg) ? item.rpg : item.rpg ? [item.rpg] : []
    for (const relation of relations) {
      if (!relation.id || !relation.name) continue
      const gameIds = gamesByGroup.get(relation.id) ?? new Set<string>()
      gameIds.add(item.game_id)
      gamesByGroup.set(relation.id, gameIds)
      totalByGroup.set(relation.id, {
        id: relation.id,
        name: relation.name,
        totalItemCount: 0,
        ownedItemCount: 0,
      })
    }
  }

  for (const [groupId, group] of totalByGroup) {
    const gameIds = gamesByGroup.get(groupId) ?? new Set<string>()
    group.totalItemCount = gameIds.size
    group.ownedItemCount = (userGames ?? []).filter(
      (userGame) => userGame.game?.category === 'rpg' && gameIds.has(userGame.game_id),
    ).length
  }

  const byGameId = new Map<string, RPGGroupMeta[]>()
  for (const item of catalogItems) {
    const relations = Array.isArray(item.rpg) ? item.rpg : item.rpg ? [item.rpg] : []
    const groups = relations
      .map((relation) => (relation.id ? totalByGroup.get(relation.id) : null))
      .filter((group): group is RPGGroupMeta => Boolean(group))
      .sort((left, right) => left.name.localeCompare(right.name))

    if (groups.length > 0) {
      byGameId.set(item.game_id, groups)
    }
  }

  return byGameId
}

export function getCollectionEntries({
  userGames = [],
  tcgCollection = [],
  miniatureCollection = [],
  userMiniatures = [],
  miniatureWishlist = [],
  expansions = [],
  rpgCatalogItems = [],
}: CollectionQueryInputs = {}): CollectionEntry[] {
  const entries: CollectionEntry[] = []
  const seen = new Set<string>()
  const rpgGroupsByGameId = buildRPGGroupMetadata(userGames, rpgCatalogItems)

  const pushIfUnique = (entry: CollectionEntry) => {
    const identityKey = `${entry.domain}:${entry.ownershipId}`
    if (seen.has(identityKey)) {
      return
    }
    seen.add(identityKey)
    entries.push(entry)
  }

  for (const row of userGames) {
    const mapped = mapUserGameToCollectionEntry(row)
    pushIfUnique(enrichRPGEntry(mapped, rpgGroupsByGameId.get(row.game_id) ?? []))
  }

  // TCG ownership rows can represent multiple physical copies of the same
  // card. Group identical card variants so the collection shows one entry
  // with an aggregate quantity.
  const tcgGroups = new Map<string, typeof tcgCollection[number][]>()
  for (const row of tcgCollection) {
    // Prefer the card's catalog identity, but fall back to stable card
    // attributes as the catalog can contain duplicate rows for the same
    // printed card (for example, imported from different providers).
    const cardIdentity = [
      row.card?.tcg_system ?? 'unknown',
      (row.card?.name ?? '').trim().toLocaleLowerCase(),
      row.card?.set_code ?? row.card?.set_name ?? 'unknown-set',
      row.card?.rarity ?? '',
    ].join('|')
    const key = [
      cardIdentity,
      row.condition ?? 'near_mint',
      row.foil ? 'foil' : 'nonfoil',
    ].join(':')
    const group = tcgGroups.get(key) ?? []
    group.push(row)
    tcgGroups.set(key, group)
  }

  for (const rows of tcgGroups.values()) {
    const first = rows[0]
    const mapped = mapTCGCollectionToCollectionEntry({
      ...first,
      quantity: rows.reduce((sum, row) => sum + (row.quantity ?? 1), 0),
    })
    mapped.metadata = {
      ...mapped.metadata,
      ownership_ids: rows.map((row) => row.id),
    }
    pushIfUnique(mapped)
  }

  // Miniatures can also have multiple ownership rows for the same unit.
  // Keep different armies and paint states separate, but aggregate copies
  // within the same army/state.
  const miniatureGroups = new Map<string, typeof miniatureCollection[number][]>()
  for (const row of miniatureCollection) {
    if (row.owned !== true) continue
    const key = [
      row.unit_id ?? row.unit?.id ?? row.id,
      row.army_id ?? 'no-army',
      row.paint_status ?? 'unpainted',
    ].join(':')
    const group = miniatureGroups.get(key) ?? []
    group.push(row)
    miniatureGroups.set(key, group)
  }

  for (const rows of miniatureGroups.values()) {
    const first = rows[0]
    const mapped = mapMiniatureCollectionToCollectionEntry({
      ...first,
      model_count: rows.reduce((sum, row) => sum + (row.model_count ?? 1), 0),
      points_total: rows.reduce((sum, row) => sum + (row.points_total ?? 0), 0),
    })
    mapped.metadata = {
      ...mapped.metadata,
      ownership_ids: rows.map((row) => row.id),
    }
    pushIfUnique(mapped)
  }

  // User-created miniatures are private collection entries and never enter the shared catalogue.
  for (const row of userMiniatures) {
    pushIfUnique(mapUserMiniatureToCollectionEntry(row))
  }

  for (const row of miniatureWishlist) {
    pushIfUnique(mapMiniatureWishlistToCollectionEntry(row))
  }

  for (const row of expansions) {
    const mapped = mapUserGameExpansionToCollectionEntry(row)
    if (mapped) {
      pushIfUnique(mapped)
    }
  }

  return entries.sort((left, right) => {
    const domainDelta = (DOMAIN_ORDER[left.domain] ?? 99) - (DOMAIN_ORDER[right.domain] ?? 99)
    if (domainDelta !== 0) {
      return domainDelta
    }

    const nameDelta = left.displayName.localeCompare(right.displayName)
    if (nameDelta !== 0) {
      return nameDelta
    }

    return left.ownershipId.localeCompare(right.ownershipId)
  })
}
