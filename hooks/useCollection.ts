'use client'

import { useState, useEffect, useCallback } from 'react'
import { createClient } from '@/lib/supabase/client'
import { getCollectionEntries } from '@/lib/collection/orchestrator'
import type { CollectionEntry } from '@/lib/types/collection'
import type { UserGameWithGame, OwnedExpansion } from '@/lib/types/database'

export function useCollection() {
  const [games, setGames] = useState<UserGameWithGame[]>([])
  const [collectionEntries, setCollectionEntries] = useState<CollectionEntry[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  const fetchGames = useCallback(async () => {
    const supabase = createClient()
    
    const { data: { user } } = await supabase.auth.getUser()
    if (!user) {
      setLoading(false)
      setError('Not authenticated')
      return
    }

    const { data, error: fetchError } = await supabase
      .from('user_games')
      .select(`
        *,
        game:games(*)
      `)
      .eq('user_id', user.id)
      .order('added_at', { ascending: false })

    if (fetchError) {
      setError(fetchError.message)
      setLoading(false)
      return
    }

    const directGameIds = (data || []).map((ug) => ug.game_id)

    const { data: ownedExpData } = await supabase
      .from('user_game_expansions')
      .select('game_expansion_id, game_expansion:game_expansions(id, base_game_id)')
      .eq('user_id', user.id)

    const ownedExpansionIds = new Set<string>()
    const expansionOnlyBaseIds = new Set<string>()
    for (const row of ownedExpData || []) {
      const rel = row.game_expansion as unknown as { id: string; base_game_id: string }[] | { id: string; base_game_id: string } | null
      const exp = Array.isArray(rel) ? rel[0] : rel
      if (exp?.id) ownedExpansionIds.add(exp.id)
      if (exp?.base_game_id && !directGameIds.includes(exp.base_game_id)) {
        expansionOnlyBaseIds.add(exp.base_game_id)
      }
    }

    const expansionOnlyHostRows: UserGameWithGame[] = []
    if (expansionOnlyBaseIds.size > 0) {
      const { data: hostGames } = await supabase
        .from('games')
        .select('*')
        .in('id', Array.from(expansionOnlyBaseIds))

      for (const g of hostGames || []) {
        expansionOnlyHostRows.push({
          id: `expansion-host-${g.id}`,
          user_id: user.id,
          game_id: g.id,
          game: g,
          status: 'owned',
          added_at: new Date().toISOString(),
          expansions: [],
          ownedExpansionCount: 0,
          totalExpansionCount: 0,
        } as unknown as UserGameWithGame)
      }
    }

    const allGameIds = [...directGameIds, ...Array.from(expansionOnlyBaseIds)]
    const expansionsByGameId = new Map<string, OwnedExpansion[]>()

    if (allGameIds.length > 0) {
      const { data: catalog } = await supabase
        .from('game_expansions')
        .select('id, base_game_id, name, year, image_url')
        .in('base_game_id', allGameIds)
        .order('sort_order', { ascending: true })
        .order('year', { ascending: true })

      for (const exp of catalog || []) {
        const list = expansionsByGameId.get(exp.base_game_id) || []
        list.push({ ...exp, owned: ownedExpansionIds.has(exp.id) })
        expansionsByGameId.set(exp.base_game_id, list)
      }
    }

    const attachExpansions = (ug: UserGameWithGame): UserGameWithGame => {
      const expansions = expansionsByGameId.get(ug.game_id) || []
      return {
        ...ug,
        expansions,
        ownedExpansionCount: expansions.filter((e) => e.owned).length,
        totalExpansionCount: expansions.length,
      }
    }

    const directRows = (data || []).map(attachExpansions)
    const hostRows = expansionOnlyHostRows.map(attachExpansions)
    const mergedRows = [...directRows, ...hostRows]

    const [tcgResult, miniResult, miniWishlistResult, rpgCatalogResult, userMiniaturesResult] = await Promise.all([
      supabase
        .from('tcg_collection')
        .select(`
          id,
          quantity,
          condition,
          foil,
          added_at,
          card:tcg_cards (
            id,
            external_id,
            name,
            tcg_system,
            set_name,
            set_code,
            rarity,
            image_url,
            mana_cost,
            type_line,
            card_type,
            cmc,
            price_usd
          )
        `)
        .eq('user_id', user.id)
        .order('added_at', { ascending: false }),
      supabase
        .from('mini_army_units')
        .select(`
          id,
          army_id,
          model_count,
          points_total,
          paint_status,
          custom_name,
          upgrades,
          is_warlord,
          owned,
          unit:mini_units (
            id,
            name,
            unit_type,
            base_points,
            model_count_min,
            model_count_max,
            image_url,
            image_source_url,
            faction:mini_factions (
              id,
              name,
              system:mini_systems (
                id,
                code,
                name
              )
            )
          )
        `)
        .eq('user_id', user.id)
        .eq('owned', true),
      supabase
        .from('miniature_wishlist')
        .select(`
          id,
          unit_id,
          created_at,
          unit:mini_units (
            id,
            name,
            unit_type,
            base_points,
            model_count_min,
            model_count_max,
            image_url,
            image_source_url,
            faction:mini_factions (
              id,
              name,
              system:mini_systems (
                id,
                code,
                name
              )
            )
          )
        `)
        .eq('user_id', user.id)
        .order('created_at', { ascending: false }),
      supabase
        .from('rpg_catalog_items')
        .select('game_id, rpg:rpg_catalog(id, name)'),
      supabase
        .from('user_miniatures')
        .select('id, name, system_name, faction_name, unit_type, model_count, points_total, paint_status, image_url, notes, created_at')
        .eq('user_id', user.id)
        .order('created_at', { ascending: false }),
    ])

    if (miniWishlistResult.error) {
      console.error('Miniatures wishlist fetch error:', miniWishlistResult.error)
    }
    if (userMiniaturesResult.error) {
      console.error('Custom miniatures fetch error:', userMiniaturesResult.error)
    }

    const miniatureRows = miniResult.data || []
    const armyIds = [...new Set(miniatureRows.map((row) => row.army_id).filter(Boolean))]
    const armiesById = new Map<string, { name: string; gameId: string | null; gameName: string | null }>()
    if (armyIds.length > 0) {
      const { data: armies } = await supabase
        .from('mini_armies')
        .select('id, name, game_id, game:games(id, name)')
        .eq('user_id', user.id)
        .in('id', armyIds)

      for (const army of armies || []) {
        const game = Array.isArray(army.game) ? army.game[0] : army.game
        armiesById.set(army.id, {
          name: army.name,
          gameId: army.game_id ?? null,
          gameName: game?.name ?? null,
        })
      }
    }

    const miniatureCollection = miniatureRows.map((row) => {
      const army = row.army_id ? armiesById.get(row.army_id) ?? null : null
      return {
        ...row,
        army_name: army?.name ?? null,
        game_id: army?.gameId ?? null,
        game_name: army?.gameName ?? null,
      }
    })

    setGames(mergedRows)
    setCollectionEntries(
      getCollectionEntries({
        userGames: mergedRows,
        tcgCollection: tcgResult.data || [],
        miniatureCollection,
        userMiniatures: userMiniaturesResult.data || [],
        miniatureWishlist: miniWishlistResult.data || [],
        rpgCatalogItems: rpgCatalogResult.data || [],
      })
    )
    setError(null)
    setLoading(false)
  }, [])

  useEffect(() => {
    fetchGames()
  }, [fetchGames])

  useEffect(() => {
    const supabase = createClient()
    
    const channel = supabase
      .channel('user_games_changes')
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'user_games',
        },
        () => {
          fetchGames()
        }
      )
      .subscribe()

    return () => {
      supabase.removeChannel(channel)
    }
  }, [fetchGames])

  return { games, collectionEntries, loading, error, refetch: fetchGames }
}
