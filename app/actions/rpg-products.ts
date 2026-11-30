'use server'

import { revalidatePath } from 'next/cache'
import { createClient } from '@/lib/supabase/server'
import type { RPGProductDetails } from '@/lib/types/database'

export type RPGProductDetailsInput = Omit<
  RPGProductDetails,
  'id' | 'game_id' | 'created_at' | 'updated_at'
>

const textOrNull = (value: unknown, maxLength = 500): string | null => {
  if (typeof value !== 'string') return null
  const trimmed = value.trim()
  return trimmed ? trimmed.slice(0, maxLength) : null
}

const stringArray = (value: unknown, maxItems = 50): string[] => {
  if (!Array.isArray(value)) return []
  return value
    .filter((item): item is string => typeof item === 'string')
    .map((item) => item.trim())
    .filter(Boolean)
    .slice(0, maxItems)
}

const jsonObject = (value: unknown): Record<string, unknown> => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {}
  return value as Record<string, unknown>
}

function normalizeDetails(input: Partial<RPGProductDetailsInput>) {
  const pageCount =
    typeof input.page_count === 'number' && Number.isInteger(input.page_count) && input.page_count > 0
      ? input.page_count
      : null

  const releaseDate = textOrNull(input.release_date, 10)
  const validReleaseDate =
    releaseDate && /^\d{4}-\d{2}-\d{2}$/.test(releaseDate) ? releaseDate : null

  return {
    subtitle: textOrNull(input.subtitle),
    product_type: textOrNull(input.product_type, 100),
    edition: textOrNull(input.edition, 100),
    language: textOrNull(input.language, 100),
    publisher: textOrNull(input.publisher, 200),
    isbn_10: textOrNull(input.isbn_10, 32),
    isbn_13: textOrNull(input.isbn_13, 32),
    page_count: pageCount,
    physical_format: textOrNull(input.physical_format, 100),
    release_date: validReleaseDate,
    authors: stringArray(input.authors),
    illustrators: stringArray(input.illustrators),
    series_name: textOrNull(input.series_name),
    original_title: textOrNull(input.original_title),
    dimensions: jsonObject(input.dimensions),
    metadata: jsonObject(input.metadata),
  }
}

/**
 * Loads the optional RPG-specific metadata for one catalog product.
 * The product itself remains in the shared games table.
 */
export async function getRPGProductDetails(gameId: string) {
  if (typeof gameId !== 'string' || !gameId.trim()) {
    return { success: false as const, error: 'Invalid RPG product ID', details: null }
  }

  const supabase = await createClient()
  const { data, error } = await supabase
    .from('rpg_product_details')
    .select('*')
    .eq('game_id', gameId)
    .maybeSingle()

  if (error) {
    console.error('Error fetching RPG product details:', error)
    return { success: false as const, error: error.message, details: null }
  }

  return { success: true as const, details: data as RPGProductDetails | null }
}

/**
 * Creates or updates RPG-specific metadata.
 * Writes are limited to RPG products already present in the user's collection.
 */
export async function saveRPGProductDetails(
  gameId: string,
  input: Partial<RPGProductDetailsInput>,
) {
  if (typeof gameId !== 'string' || !gameId.trim()) {
    return { success: false as const, error: 'Invalid RPG product ID' }
  }

  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    return { success: false as const, error: 'Invalid RPG product details' }
  }

  const supabase = await createClient()
  const { data: { user }, error: authError } = await supabase.auth.getUser()

  if (authError || !user) {
    return { success: false as const, error: 'Not authenticated' }
  }

  const { data: ownedProduct, error: productError } = await supabase
    .from('user_games')
    .select('game:games!inner(id, category)')
    .eq('user_id', user.id)
    .eq('game_id', gameId)
    .eq('game.category', 'rpg')
    .maybeSingle()

  if (productError) {
    console.error('Error checking RPG product ownership:', productError)
    return { success: false as const, error: productError.message }
  }

  if (!ownedProduct) {
    return { success: false as const, error: 'You can only edit RPG products in your collection' }
  }

  const payload = {
    game_id: gameId,
    ...normalizeDetails(input),
    updated_at: new Date().toISOString(),
  }

  const { data, error } = await supabase
    .from('rpg_product_details')
    .upsert(payload, { onConflict: 'game_id' })
    .select('*')
    .single()

  if (error) {
    console.error('Error saving RPG product details:', error)
    return { success: false as const, error: error.message }
  }

  revalidatePath('/collection')
  revalidatePath(`/game/${gameId}`)

  return { success: true as const, details: data as RPGProductDetails }
}
