'use server'

import { createClient } from '@/lib/supabase/server'
import { revalidatePath } from 'next/cache'
import type { BGGGameDetails } from '@/lib/types/database'
import { awardXP } from './xp'

const XP_FOR_ADDING_GAME = 10

export async function getUserGames() {
  const supabase = await createClient()
  
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) {
    return { error: 'Not authenticated', games: [] }
  }

  const { data, error } = await supabase
    .from('user_games')
    .select(`
      *,
      game:games(*)
    `)
    .eq('user_id', user.id)
    .order('added_at', { ascending: false })

  if (error) {
    console.error('Error fetching user games:', error)
    return { error: error.message, games: [] }
  }

  // Count owned expansions per base game so the collection card can show a
  // "N expansions" badge. One extra query, mapped in memory.
  const { data: ownedExpansions } = await supabase
    .from('user_game_expansions')
    .select('game_expansion:game_expansions(base_game_id)')
    .eq('user_id', user.id)

  const expansionCountByGameId = new Map<string, number>()
  for (const row of ownedExpansions || []) {
    // Supabase types embedded relations as an array; take the first.
    const rel = row.game_expansion as unknown as { base_game_id: string }[] | { base_game_id: string } | null
    const baseGameId = Array.isArray(rel) ? rel[0]?.base_game_id : rel?.base_game_id
    if (baseGameId) {
      expansionCountByGameId.set(baseGameId, (expansionCountByGameId.get(baseGameId) || 0) + 1)
    }
  }

  const games = (data || []).map((ug) => ({
    ...ug,
    ownedExpansionCount: expansionCountByGameId.get(ug.game_id) || 0,
  }))

  return { games, error: null }
}

export type GameCategory = 'board_game' | 'rpg' | 'trading_card' | 'miniature'

export type AddGameResult = {
  success?: boolean
  error?: string
  gameId?: string
  expansionId?: string
}

// Adds an expansion (as classified by BGG) to the catalog + the user's owned
// expansions. Ensures the base game exists in `games` first so the expansion
// always has a host to nest under. Never creates a standalone user_games row.
async function addExpansionToCollection(
  supabase: Awaited<ReturnType<typeof createClient>>,
  userId: string,
  bggDetails: BGGGameDetails,
  isImport: boolean = false
): Promise<AddGameResult> {
  if (!bggDetails.baseGame) {
    console.error('Expansion has no base game link:', bggDetails.name)
    return { error: 'Expansion is missing its base game' }
  }

  // 1. Ensure the base game exists in `games` (create a minimal row if not).
  let baseGameId: string
  const { data: existingBase } = await supabase
    .from('games')
    .select('id')
    .eq('bgg_id', bggDetails.baseGame.bggId)
    .single()

  if (existingBase) {
    baseGameId = existingBase.id
  } else {
    const { data: newBase, error: baseError } = await supabase
      .from('games')
      .insert({
        bgg_id: bggDetails.baseGame.bggId,
        name: bggDetails.baseGame.name,
        category: 'board_game',
      })
      .select('id')
      .single()

    if (baseError || !newBase) {
      console.error('Error creating base game for expansion:', baseError?.message)
      return { error: baseError?.message || 'Could not create base game' }
    }
    baseGameId = newBase.id
  }

  // 2. Upsert the expansion into the shared catalog (bgg_id is globally unique).
  const { data: expansion, error: expError } = await supabase
    .from('game_expansions')
    .upsert(
      {
        base_game_id: baseGameId,
        bgg_id: bggDetails.id,
        name: bggDetails.name,
        year: bggDetails.yearPublished,
        image_url: bggDetails.image,
      },
      { onConflict: 'bgg_id' }
    )
    .select('id')
    .single()

  if (expError || !expansion) {
    console.error('Error upserting expansion:', expError?.message)
    return { error: expError?.message || 'Could not save expansion' }
  }

  // 3. Mark ownership (idempotent — ignore unique-violation).
  const { data: ownership, error: ownError } = await supabase
    .from('user_game_expansions')
    .insert({ user_id: userId, game_expansion_id: expansion.id })
    .select('id')
    .single()

  if (ownError && ownError.code !== '23505') {
    console.error('Error marking expansion ownership:', ownError.message)
    return { error: ownError.message }
  }
  const ownershipId = ownership?.id ?? (await supabase
    .from('user_game_expansions')
    .select('id')
    .eq('user_id', userId)
    .eq('game_expansion_id', expansion.id)
    .single()).data?.id

  if (!isImport) {
    if (ownershipId) await awardXP(userId, 'add_expansion', 5, ownershipId)
  }
  revalidatePath('/collection')
  return { success: true, gameId: baseGameId, expansionId: expansion.id }
}

export async function addGameToCollection(
  bggDetails: BGGGameDetails,
  status: 'owned' | 'wishlist' = 'owned',
  category: GameCategory = 'board_game',
  isManualEntry: boolean = false,
  isImport: boolean = false
  ): Promise<AddGameResult> {
  console.log("addGameToCollection called:", { bggDetails, status, category, isManualEntry, isImport })
  
  const supabase = await createClient()
  
  const { data: { user } } = await supabase.auth.getUser()
  console.log("Current user:", user?.id)
  
  if (!user) {
    console.log("No user authenticated")
    return { error: 'Not authenticated' }
  }

  // If BGG classified this title as an expansion, it belongs in the
  // game_expansions catalog + user_game_expansions ownership — NEVER as a
  // standalone user_games entry. Route it there and stop.
  if (category === 'board_game' && bggDetails.isExpansion && !isManualEntry) {
    return addExpansionToCollection(supabase, user.id, bggDetails, isImport)
  }

  // For manual entries, we don't have a bgg_id
  let gameId: string

  if (isManualEntry) {
    console.log("Processing manual entry for:", bggDetails.name)
    
    // For manual entries, check by name to avoid duplicates
    const { data: existingGame, error: checkError } = await supabase
      .from('games')
      .select('id')
      .eq('name', bggDetails.name)
      .eq('category', category)
      .is('bgg_id', null)
      .single()

    console.log("Existing game check:", { existingGame, checkError })

    if (existingGame) {
      gameId = existingGame.id
      console.log("Using existing game ID:", gameId)
    } else {
      // Insert manual game entry
      console.log("Inserting new manual game entry")
      const { data: newGame, error: gameError } = await supabase
        .from('games')
        .insert({
          name: bggDetails.name,
          year: bggDetails.yearPublished,
          min_players: bggDetails.minPlayers,
          max_players: bggDetails.maxPlayers,
          min_playtime: bggDetails.minPlaytime,
          max_playtime: bggDetails.maxPlaytime,
          description: bggDetails.description,
          game_system: bggDetails.gameSystem ?? null,
          image_url: bggDetails.image,
          thumbnail_url: bggDetails.thumbnail,
          category,
        })
        .select('id')
        .single()

      console.log("Insert result:", { newGame, gameError })

      if (gameError) {
        console.error('Error inserting manual game:', gameError)
        return { error: gameError.message }
      }
      gameId = newGame.id
      console.log("Created new game with ID:", gameId)
    }
  } else {
    // Check if game already exists by bgg_id
    const { data: existingGame } = await supabase
      .from('games')
      .select('id')
      .eq('bgg_id', bggDetails.id)
      .single()

    if (existingGame) {
      gameId = existingGame.id
    } else {
      // Insert the game from API
      const { data: newGame, error: gameError } = await supabase
        .from('games')
        .insert({
          bgg_id: bggDetails.id,
          name: bggDetails.name,
          year: bggDetails.yearPublished,
          min_players: bggDetails.minPlayers,
          max_players: bggDetails.maxPlayers,
          min_playtime: bggDetails.minPlaytime,
          max_playtime: bggDetails.maxPlaytime,
          bgg_rating: bggDetails.rating,
          image_url: bggDetails.image,
          thumbnail_url: bggDetails.thumbnail,
          description: bggDetails.description,
          category,
        })
        .select('id')
        .single()

      if (gameError) {
        console.error('Error inserting game:', gameError)
        return { error: gameError.message }
      }
      gameId = newGame.id
    }
  }

  // Check if user already has this game
  const { data: existingUserGame } = await supabase
    .from('user_games')
    .select('id, status')
    .eq('user_id', user.id)
    .eq('game_id', gameId)
    .single()

  if (existingUserGame) {
    if (existingUserGame.status !== 'wishlist' || status !== 'owned') {
      return { error: 'Game already in your collection' }
    }

    const { error: transitionError } = await supabase
      .from('user_games')
      .update({ status: 'owned' })
      .eq('id', existingUserGame.id)
      .eq('user_id', user.id)

    if (transitionError) {
      return { error: transitionError.message }
    }
    if (!isImport) {
      await awardXP(user.id, 'add_game', XP_FOR_ADDING_GAME, existingUserGame.id)
    }
    revalidatePath('/collection')
    return { success: true, gameId }
  }

  // Add to user's collection
  const { data: userGame, error: userGameError } = await supabase
    .from('user_games')
    .insert({
      user_id: user.id,
      game_id: gameId,
      status,
      play_count: 0,
    })
    .select('id')
    .single()

  if (userGameError) {
    console.error('Error adding game to collection:', userGameError)
    return { error: userGameError.message }
  }

  // Populate the shared expansion catalog for board games (best effort — never
  // block adding the game itself if this fails).
  if (category === 'board_game' && bggDetails.expansions?.length) {
    const rows = bggDetails.expansions
      .filter((e) => e.bggId)
      .map((e, i) => ({
        base_game_id: gameId,
        bgg_id: e.bggId,
        name: e.name,
        year: e.year,
        image_url: e.image,
        sort_order: i,
      }))

    if (rows.length) {
      const { error: expError } = await supabase
        .from('game_expansions')
        .upsert(rows, { onConflict: 'bgg_id' })
      if (expError) {
        console.error('Error upserting expansions:', expError.message)
      }
    }
  }

  // Award XP using the centralized server action
  if (!isImport) {
    const amount = bggDetails.isExpansion ? 5 : XP_FOR_ADDING_GAME
    const reason = bggDetails.isExpansion ? 'add_expansion' : 'add_game'
    if (userGame?.id) await awardXP(user.id, reason, amount, userGame.id)
  } else {
    const { awardCategoryImportXP } = await import("@/lib/xp-engine")
    await awardCategoryImportXP(user.id, category === "board_game" ? "board_game" : "rpg")
  }

  revalidatePath('/collection')
  return { success: true, gameId }
}

export async function removeGameFromCollection(userGameId: string): Promise<{ success: boolean; error?: string }> {
  if (!userGameId) return { success: false, error: 'Missing collection entry ID' }

  const supabase = await createClient()

  const { data: { user } } = await supabase.auth.getUser()
  if (!user) {
    return { success: false, error: 'Not authenticated' }
  }

  const { data: deletedRow, error } = await supabase
    .from('user_games')
    .delete()
    .eq('id', userGameId)
    .eq('user_id', user.id)
    .select('id')
    .maybeSingle()

  if (error) {
    console.error('Error removing game from collection:', { userGameId, userId: user.id, error })
    return { success: false, error: error.message }
  }

  if (!deletedRow) {
    console.warn('Game collection entry was not deleted because no matching owned row was found:', { userGameId, userId: user.id })
    return { success: false, error: 'Merkintää ei poistettu. Tietuetta ei löytynyt tai sitä ei voi poistaa.' }
  }

  revalidatePath('/collection')
  revalidatePath('/game/' + deletedRow.id)
  return { success: true }
}

export async function updateUserGame(
  userGameId: string,
  updates: {
    status?: 'owned' | 'wishlist' | 'previously_owned'
    condition?: 'mint' | 'like_new' | 'good' | 'fair' | 'poor'
    personal_rating?: number
    notes?: string
    custom_image_url?: string | null
    condition_public?: boolean
    personal_rating_public?: boolean
    notes_public?: boolean
  }
) {
  const supabase = await createClient()
  
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) {
    return { error: 'Not authenticated' }
  }

  if (updates.custom_image_url !== undefined && updates.custom_image_url !== null) {
    const publicGameCoverPrefix = `${process.env.NEXT_PUBLIC_SUPABASE_URL}/storage/v1/object/public/game-covers/`
    if (!process.env.NEXT_PUBLIC_SUPABASE_URL || !updates.custom_image_url.startsWith(publicGameCoverPrefix)) {
      return { error: "Invalid game image URL" }
    }
  }

  const { error } = await supabase
    .from('user_games')
    .update(updates)
    .eq('id', userGameId)
    .eq('user_id', user.id)

  if (error) {
    console.error('Error updating game:', error)
    return { error: error.message }
  }

  revalidatePath('/collection')
  return { success: true }
}

export async function updateGame(
  gameId: string,
  updates: {
    name?: string
    year?: number | null
    min_players?: number | null
    max_players?: number | null
    min_playtime?: number | null
    max_playtime?: number | null
    description?: string | null
  }
) {
  const supabase = await createClient()
  
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) {
    return { error: 'Not authenticated' }
  }

  // Verify user owns this game before allowing edit
  const { data: userGame } = await supabase
    .from('user_games')
    .select('id')
    .eq('user_id', user.id)
    .eq('game_id', gameId)
    .maybeSingle()

  if (!userGame) {
    return { error: 'You can only edit games in your collection' }
  }

  const personalUpdates = {
    ...(updates.name !== undefined ? { personal_name: updates.name } : {}),
    ...(updates.year !== undefined ? { personal_year: updates.year } : {}),
    ...(updates.min_players !== undefined ? { personal_min_players: updates.min_players } : {}),
    ...(updates.max_players !== undefined ? { personal_max_players: updates.max_players } : {}),
    ...(updates.min_playtime !== undefined ? { personal_min_playtime: updates.min_playtime } : {}),
    ...(updates.max_playtime !== undefined ? { personal_max_playtime: updates.max_playtime } : {}),
    ...(updates.description !== undefined ? { personal_description: updates.description } : {}),
  }

  const { error } = await supabase
    .from('user_games')
    .update(personalUpdates)
    .eq('id', userGame.id)
    .eq('user_id', user.id)

  if (error) {
    console.error('Error updating game:', error)
    return { error: error.message }
  }

  revalidatePath('/collection')
  revalidatePath(`/game/${gameId}`)
  return { success: true }
}

// Correct a shared games-catalog category. Board games and RPGs can be
// reclassified between each other. Legacy BGG-backed rows accidentally stored
// as TCG/miniature may only be corrected back to board_game; real TCG and
// miniature collections use separate catalog/ownership models.
export async function reclassifyGameCategory(
  gameId: string,
  category: 'board_game' | 'rpg'
) {
  if (!gameId || !['board_game', 'rpg'].includes(category)) {
    return { error: 'Virheellinen kategoriakorjaus.' }
  }

  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return { error: 'Not authenticated' }

  const { data: ownership } = await supabase
    .from('user_games')
    .select('id')
    .eq('user_id', user.id)
    .eq('game_id', gameId)
    .maybeSingle()
  if (!ownership) return { error: 'Et voi korjata peliä, jota ei ole kokoelmassasi.' }

  const { data: current, error: readError } = await supabase
    .from('games')
    .select('id, category, bgg_id')
    .eq('id', gameId)
    .maybeSingle()
  if (readError || !current) return { error: readError?.message || 'Peliä ei löytynyt.' }

  const isLegacyBggMisclassification =
    (current.category === 'trading_card' || current.category === 'miniature') &&
    !!current.bgg_id

  if (isLegacyBggMisclassification) {
    // These are legacy rows in the shared BGG games catalog, not entries in
    // the dedicated TCG/miniature collection tables. Only restore them to
    // their correct board-game category.
    if (category !== 'board_game') {
      return { error: 'BGG-tuodun kortti- tai miniatyyrikategoriaan luokitellun pelin voi korjata vain lautapeliksi.' }
    }
  } else if (!['board_game', 'rpg'].includes(current.category)) {
    return { error: 'Tämän tietuetyypin kategoriaa ei voi korjata tässä näkymässä.' }
  }

  if (current.category === category) return { success: true, unchanged: true }

  if (category === 'rpg') {
    const { count } = await supabase
      .from('game_expansions')
      .select('id', { count: 'exact', head: true })
      .eq('base_game_id', gameId)
    if ((count ?? 0) > 0) {
      return { error: 'Tällä lautapelillä on lisäosia. Siirtoa roolipeliksi ei voi tehdä ennen niiden käsittelyä.' }
    }
  }

  const { error } = await supabase
    .from('games')
    .update({ category })
    .eq('id', gameId)
  if (error) return { error: error.message }

  revalidatePath('/collection')
  revalidatePath(`/game/${gameId}`)
  return { success: true }
}

// Fetch a game by its UUID for the game detail page
export async function getGameById(gameId: string) {
  const supabase = await createClient()
  
  const { data: game, error } = await supabase
    .from('games')
    .select('*')
    .eq('id', gameId)
    .maybeSingle()

  if (error) {
    console.error('Error fetching game:', error)
    return { error: error.message, game: null, userGame: null }
  }

  if (!game) {
    return { error: 'Game not found', game: null, userGame: null }
  }

  // RPG source/catalog memberships enrich the RPG detail view.
  const { data: rpgLinks } = await supabase
    .from('rpg_catalog_items')
    .select('rpg:rpg_catalog(id, name)')
    .eq('game_id', gameId)

  const rpgCatalogs = (rpgLinks ?? [])
    .flatMap((row) => {
      const relation = row.rpg as unknown as { id: string; name: string } | { id: string; name: string }[] | null
      return Array.isArray(relation) ? relation : relation ? [relation] : []
    })
    .filter((item) => item.id && item.name)

  // Check if current user owns this game
  const { data: { user } } = await supabase.auth.getUser()
  let userGame = null
  
  if (user) {
    const { data } = await supabase
      .from('user_games')
      .select('*')
      .eq('user_id', user.id)
      .eq('game_id', gameId)
      .maybeSingle()
    userGame = data
  }

  // Present personal overrides to the owner while preserving the shared catalog row.
  const displayGame = userGame ? {
    ...game,
    name: userGame.personal_name ?? game.name,
    year: userGame.personal_year ?? game.year,
    min_players: userGame.personal_min_players ?? game.min_players,
    max_players: userGame.personal_max_players ?? game.max_players,
    min_playtime: userGame.personal_min_playtime ?? game.min_playtime,
    max_playtime: userGame.personal_max_playtime ?? game.max_playtime,
    description: userGame.personal_description ?? game.description,
  } : game

  return { game: displayGame, userGame, rpgCatalogs, error: null }
}

// List the expansion catalog for a base game, flagging which ones the current
// user owns.
export async function getGameExpansions(gameId: string) {
  const supabase = await createClient()

  const { data: expansions, error } = await supabase
    .from('game_expansions')
    .select('*')
    .eq('base_game_id', gameId)
    .order('sort_order', { ascending: true })
    .order('year', { ascending: true })

  if (error) {
    console.error('Error fetching expansions:', error)
    return { error: error.message, expansions: [] }
  }

  const { data: { user } } = await supabase.auth.getUser()
  let ownedIds = new Set<string>()

  if (user && expansions?.length) {
    const { data: owned } = await supabase
      .from('user_game_expansions')
      .select('game_expansion_id')
      .eq('user_id', user.id)
      .in('game_expansion_id', expansions.map((e) => e.id))
    ownedIds = new Set((owned || []).map((o) => o.game_expansion_id))
  }

  return {
    expansions: (expansions || []).map((e) => ({ ...e, owned: ownedIds.has(e.id) })),
    error: null,
  }
}

// Toggle whether the current user owns a given expansion.
export async function toggleGameExpansionOwnership(
  gameExpansionId: string,
  owned: boolean,
  gameId?: string
) {
  const supabase = await createClient()

  const { data: { user } } = await supabase.auth.getUser()
  if (!user) {
    return { error: 'Not authenticated' }
  }

  if (owned) {
    const { error } = await supabase
      .from('user_game_expansions')
      .insert({ user_id: user.id, game_expansion_id: gameExpansionId })
    // Ignore unique-violation (already owned) so the action is idempotent.
    if (error && error.code !== '23505') {
      console.error('Error adding expansion ownership:', error)
      return { error: error.message }
    }
  } else {
    const { error } = await supabase
      .from('user_game_expansions')
      .delete()
      .eq('user_id', user.id)
      .eq('game_expansion_id', gameExpansionId)
    if (error) {
      console.error('Error removing expansion ownership:', error)
      return { error: error.message }
    }
  }

  revalidatePath('/collection')
  if (gameId) revalidatePath(`/game/${gameId}`)
  return { success: true }
}
