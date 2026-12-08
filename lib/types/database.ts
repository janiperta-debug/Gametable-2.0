// Database types matching Supabase schema

export type GameExternalSource = 'rpggeek' | 'grimoirecodexdb' | 'google_books'

export interface GameExternalId {
  id: string
  game_id: string
  source: GameExternalSource
  external_id: string
  source_url: string | null
  created_at: string
}

export interface RPGProductDetails {
  id: string
  game_id: string
  subtitle: string | null
  product_type: string | null
  edition: string | null
  language: string | null
  publisher: string | null
  isbn_10: string | null
  isbn_13: string | null
  page_count: number | null
  physical_format: string | null
  release_date: string | null
  authors: string[]
  illustrators: string[]
  series_name: string | null
  original_title: string | null
  dimensions: Record<string, unknown>
  metadata: Record<string, unknown>
  created_at: string
  updated_at: string
}

export interface Game {
  id: string
  bgg_id: number | null
  name: string
  year: number | null
  category: string | null
  min_players: number | null
  max_players: number | null
  min_playtime: number | null
  max_playtime: number | null
  bgg_rating: number | null
  game_system: string | null
  image_url: string | null
  thumbnail_url: string | null
  description: string | null
  created_at: string | null
}

export interface UserGame {
  id: string
  user_id: string
  game_id: string
  status: 'owned' | 'wishlist' | 'previously_owned'
  condition: 'mint' | 'like_new' | 'good' | 'fair' | 'poor' | null
  personal_rating: number | null
  play_count: number
  notes: string | null
  custom_image_url?: string | null
  added_at: string | null
}

export interface OwnedExpansion {
  id: string
  base_game_id: string
  name: string
  year: number | null
  image_url: string | null
  owned: boolean
}

export interface UserGameWithGame extends UserGame {
  game: Game
  expansions?: OwnedExpansion[]
  ownedExpansionCount?: number
  totalExpansionCount?: number
}

export interface Profile {
  id: string
  username: string | null
  display_name: string | null
  avatar_url: string | null
  bio: string | null
  xp: number
  level: number
  location: string | null
  role: string | null
  theme: string
  show_collection: boolean
  preferences: Record<string, unknown>
  unlocked_themes: string[]
  created_at: string | null
}

// BGG API types
export interface BGGSearchResult {
  id: number
  name: string
  yearPublished: number | null
  thumbnail?: string | null
  type?: 'base' | 'expansion'
  baseGame?: { bggId: number; name: string } | null
}

export interface BGGGameDetails {
  id: number
  name: string
  yearPublished: number | null
  minPlayers: number | null
  maxPlayers: number | null
  minPlaytime: number | null
  maxPlaytime: number | null
  rating: number | null
  image: string | null
  thumbnail: string | null
  description: string | null
  gameSystem?: string | null
  isExpansion?: boolean
  baseGame?: { bggId: number; name: string } | null
  expansions?: BGGExpansion[]
}

export interface BGGExpansion {
  bggId: number
  name: string
  year: number | null
  image: string | null
}
