import type { CollectionDomain, CollectionEntry, CollectionMetadata, CollectionStatus } from '@/lib/types/collection'

interface GameRowLike {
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
  game_system?: string | null
}

interface UserGameRowLike {
  id: string
  game_id: string
  status?: string | null
  custom_image_url?: string | null
  game?: GameRowLike | null
}

interface TCGCardRowLike {
  id?: string | null
  external_id?: string | null
  name?: string | null
  tcg_system?: string | null
  set_name?: string | null
  set_code?: string | null
  collector_number?: string | null
  language?: string | null
  rarity?: string | null
  image_url?: string | null
  mana_cost?: string | null
  type_line?: string | null
  card_type?: string | null
  cmc?: number | null
  price_usd?: number | null
}

/**
 * `tcg_collection` has no `status` column in production — every row in this
 * table represents an owned card. Wishlist is tracked separately in
 * `tcg_wishlist` and is intentionally out of scope for this mapper.
 */
interface TCGCollectionRowLike {
  id: string
  card_id?: string | null
  quantity?: number | null
  condition?: string | null
  foil?: boolean | null
  custom_image_url?: string | null
  card?: TCGCardRowLike | null
}

interface MiniatureSystemRowLike {
  id?: string | null
  code?: string | null
  name?: string | null
}

interface MiniatureFactionRowLike {
  id?: string | null
  name?: string | null
  system?: MiniatureSystemRowLike | null
}

interface MiniatureUnitRowLike {
  id?: string | null
  name?: string | null
  unit_type?: string | null
  base_points?: number | null
  model_count_min?: number | null
  model_count_max?: number | null
  image_url?: string | null
  image_source_url?: string | null
  faction?: MiniatureFactionRowLike | null
}

/**
 * `mini_army_units` has no `status` column in production. Ownership is
 * represented by the `owned` boolean directly on the row.
 */
interface MiniatureCollectionRowLike {
  id: string
  army_id?: string | null
  army_name?: string | null
  game_id?: string | null
  game_name?: string | null
  unit_id?: string | null
  owned?: boolean | null
  model_count?: number | null
  points_total?: number | null
  paint_status?: string | null
  custom_name?: string | null
  upgrades?: unknown
  is_warlord?: boolean | null
  custom_image_url?: string | null
  unit?: MiniatureUnitRowLike | null
}

interface UserMiniatureRowLike {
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
}

export function mapUserMiniatureToCollectionEntry(row: UserMiniatureRowLike): CollectionEntry {
  return {
    domain: 'miniature',
    catalogId: `user-miniature-${row.id}`,
    ownershipId: row.id,
    displayName: row.name,
    image: row.image_url ?? null,
    status: 'owned',
    detailTarget: "/collection/miniatures/" + row.id,
    metadata: {
      is_custom: true,
      model_count: row.model_count ?? 1,
      points_total: row.points_total ?? null,
      paint_status: row.paint_status ?? null,
      unit_type: row.unit_type ?? null,
      faction: row.faction_name ?? null,
      system_name: row.system_name ?? null,
      game_name: row.system_name ?? null,
      army_name: row.faction_name ?? null,
      notes: row.notes ?? null,
    },
  }
}

interface MiniatureWishlistRowLike {
  id: string
  unit_id?: string | null
  created_at?: string | null
  unit?: MiniatureUnitRowLike | null
}

function normalizeStatus(status?: string | null): CollectionStatus {
  switch (status) {
    case 'wishlist':
      return 'wishlist'
    case 'previously_owned':
      return 'previously_owned'
    case 'owned':
      return 'owned'
    case undefined:
    case null:
      return 'owned'
    default:
      throw new Error(`Unsupported collection status: ${String(status)}`)
  }
}

function buildGameMetadata(game: GameRowLike | null | undefined): CollectionMetadata {
  const metadata: CollectionMetadata = {}

  if (!game) {
    return metadata
  }

  if (game.year != null) metadata.year = game.year
  if (game.category) metadata.category = game.category
  if (game.min_players != null || game.max_players != null) {
    metadata.players = {
      min: game.min_players ?? null,
      max: game.max_players ?? null,
    }
  }
  if (game.min_playtime != null || game.max_playtime != null) {
    metadata.playtime = {
      min: game.min_playtime ?? null,
      max: game.max_playtime ?? null,
    }
  }
  if (game.bgg_rating != null) metadata.rating = game.bgg_rating
  if (game.game_system) metadata.game_system = game.game_system

  return metadata
}

export function mapUserGameToCollectionEntry(row: UserGameRowLike): CollectionEntry {
  const game = row.game ?? null
  const normalizedStatus = normalizeStatus(row.status)
  const catalogId = game?.id ?? row.game_id
  const category = game?.category?.toLowerCase() || ''
  const domain: CollectionDomain = category === 'rpg' || category.includes('role')
    ? 'rpg'
    : category.includes('miniature') || category.includes('wargame')
      ? 'miniature'
      : 'board_game'

  return {
    domain,
    catalogId,
    ownershipId: row.id,
    displayName: game?.name ?? 'Unknown game',
    image: row.custom_image_url ?? game?.image_url ?? game?.thumbnail_url ?? null,
    status: normalizedStatus,
    detailTarget: catalogId ? `/game/${catalogId}` : null,
    metadata: buildGameMetadata(game),
  }
}

export function mapTCGCollectionToCollectionEntry(row: TCGCollectionRowLike): CollectionEntry {
  const card = row.card ?? null
  const catalogId = card?.id ?? row.card_id ?? 'unknown-card'
  const metadata: CollectionMetadata = {
    quantity: row.quantity ?? 1,
  }

  if (row.condition) metadata.condition = row.condition
  if (row.foil != null) metadata.foil = row.foil
  if (card?.tcg_system) metadata.tcg_system = card.tcg_system
  if (card?.external_id) metadata.external_id = card.external_id
  if (card?.set_name) metadata.set_name = card.set_name
  if (card?.set_code) metadata.set_code = card.set_code
  if (card?.collector_number) metadata.collector_number = card.collector_number
  if (card?.language) metadata.language = card.language
  if (card?.rarity) metadata.rarity = card.rarity
  if (card?.mana_cost) metadata.mana_cost = card.mana_cost
  if (card?.type_line || card?.card_type) metadata.type_line = card?.type_line ?? card?.card_type ?? null
  if (card?.cmc != null) metadata.cmc = card.cmc

  return {
    domain: 'tcg',
    catalogId,
    ownershipId: row.id,
    displayName: card?.name ?? 'Unknown card',
    image: row.custom_image_url ?? card?.image_url ?? null,
    status: 'owned',
    detailTarget: null,
    metadata,
  }
}

function buildMiniatureMetadata(row: MiniatureCollectionRowLike | MiniatureWishlistRowLike): CollectionMetadata {
  const unit = row.unit ?? null
  const faction = unit?.faction ?? null
  const system = faction?.system ?? null
  const metadata: CollectionMetadata = {}

  if ('model_count' in row && row.model_count != null) metadata.model_count = row.model_count
  if ('points_total' in row && row.points_total != null) metadata.points_total = row.points_total
  if ('paint_status' in row && row.paint_status) metadata.paint_status = row.paint_status
  if ('army_id' in row && row.army_id) metadata.army_id = row.army_id
  if ('army_name' in row && row.army_name) metadata.army_name = row.army_name
  if ('game_id' in row && row.game_id) metadata.game_id = row.game_id
  if ('game_name' in row && row.game_name) metadata.game_name = row.game_name
  if ('custom_name' in row && row.custom_name) metadata.custom_name = row.custom_name
  if ('upgrades' in row && row.upgrades != null) metadata.upgrades = row.upgrades
  if ('is_warlord' in row && row.is_warlord != null) metadata.is_warlord = row.is_warlord
  if (unit?.unit_type) metadata.unit_type = unit.unit_type
  if (unit?.base_points != null) metadata.base_points = unit.base_points
  if (unit?.model_count_min != null) metadata.model_count_min = unit.model_count_min
  if (unit?.model_count_max != null) metadata.model_count_max = unit.model_count_max
  if (faction?.name) metadata.faction = faction.name
  if (system?.code) metadata.system = system.code
  if (system?.name) metadata.system_name = system.name

  return metadata
}

/**
 * Maps an owned `mini_army_units` row to the shared CollectionEntry model.
 */
export function mapMiniatureCollectionToCollectionEntry(row: MiniatureCollectionRowLike): CollectionEntry {
  if (row.owned !== true) {
    throw new Error(
      `mapMiniatureCollectionToCollectionEntry received a mini_army_units row (${row.id}) that is not owned=true; only owned=true rows represent the Collection.`,
    )
  }

  const unit = row.unit ?? null
  const catalogId = unit?.id ?? row.unit_id ?? 'unknown-unit'

  return {
    domain: 'miniature',
    catalogId,
    ownershipId: row.id,
    displayName: row.custom_name || unit?.name || 'Unknown miniature',
    image: unit?.image_url ?? unit?.image_source_url ?? null,
    status: 'owned',
    detailTarget: "/collection/miniatures/" + row.id,
    metadata: { ...buildMiniatureMetadata(row), is_custom: false },
  }
}

/**
 * Maps the first-class `miniature_wishlist` row into the same CollectionEntry
 * model as owned Miniatures, so Wishlist remains a shared Collection view.
 */
export function mapMiniatureWishlistToCollectionEntry(row: MiniatureWishlistRowLike): CollectionEntry {
  const unit = row.unit ?? null
  const catalogId = unit?.id ?? row.unit_id ?? 'unknown-unit'

  return {
    domain: 'miniature',
    catalogId,
    ownershipId: row.id,
    displayName: unit?.name ?? 'Unknown miniature',
    image: unit?.image_url ?? unit?.image_source_url ?? null,
    status: 'wishlist',
    detailTarget: null,
    metadata: buildMiniatureMetadata(row),
  }
}

export function mapUserGameExpansionToCollectionEntry(row: {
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
}): CollectionEntry | null {
  const expansion = row.game_expansion ?? null
  if (!expansion) {
    return null
  }

  const baseGame = expansion.base_game ?? null
  const catalogId = expansion.id ?? row.game_expansion_id ?? 'unknown-expansion'
  const hrefTarget = baseGame?.id ? `/game/${baseGame.id}` : null
  const domain: CollectionDomain = baseGame?.category === 'rpg' ? 'rpg' : 'board_game'

  const metadata: CollectionMetadata = {
    expansion_name: expansion.name ?? null,
    base_game_id: expansion.base_game_id ?? null,
    base_game_name: baseGame?.name ?? null,
    year: expansion.year ?? null,
  }

  return {
    domain,
    catalogId,
    ownershipId: row.id,
    displayName: expansion.name ?? baseGame?.name ?? 'Unknown expansion',
    image: expansion.image_url ?? null,
    status: normalizeStatus(row.status),
    detailTarget: hrefTarget,
    metadata,
  }
}
