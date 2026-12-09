import { createClient } from "@/lib/supabase/server"
import { createServiceClient } from "@/lib/supabase/service"
import { notFound } from "next/navigation"
import { PublicProfileClient } from "./public-profile-client"

// Disable caching - always fetch fresh data
export const dynamic = 'force-dynamic'

interface PageProps {
  params: Promise<{ username: string }>
}

export default async function PublicProfilePage({ params }: PageProps) {
  const { username } = await params
  const supabase = await createClient()

  // Check if UUID or username
  const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(username)

  // Query profile directly
  const { data: profile } = isUuid
    ? await supabase
        .from("profiles")
        .select("id, display_name, username, avatar_url, bio, location, xp, level, show_collection, game_interests, preferences")
        .eq("id", username)
        .maybeSingle()
    : await supabase
        .from("profiles")
        .select("id, display_name, username, avatar_url, bio, location, xp, level, show_collection, game_interests, preferences")
        .eq("username", username)
        .maybeSingle()

  if (!profile) {
    notFound()
  }

  // Get game_interests directly from profile
  const gameInterests = profile.game_interests as string[] | null

  // Resolve viewer relationship before loading any collection details that may be shared only with friends.
  const { data: { user } } = await supabase.auth.getUser()
  let friendshipStatus: "none" | "pending" | "accepted" | "incoming" = "none"
  let friendshipId: string | null = null
  if (user && user.id !== profile.id) {
    const { data: friendship } = await supabase
      .from("friendships")
      .select("id, status, requester_id")
      .or(`and(requester_id.eq.${user.id},addressee_id.eq.${profile.id}),and(requester_id.eq.${profile.id},addressee_id.eq.${user.id})`)
      .maybeSingle()
    if (friendship) {
      friendshipId = friendship.id
      if (friendship.status === "accepted") friendshipStatus = "accepted"
      else if (friendship.status === "pending") friendshipStatus = friendship.requester_id === user.id ? "pending" : "incoming"
    }
  }
  const canSeePersonalDetails = user?.id === profile.id || friendshipStatus === "accepted"

  type SharedCard = { id:string; name:string; system:string|null; setName:string|null; rarity:string|null; imageUrl:string|null; condition:string|null; foil:boolean|null }
  type SharedMiniature = { id:string; name:string; systemName:string|null; factionName:string|null; unitType:string|null; imageUrl:string|null; modelCount:number|null; paintStatus:string|null; notes:string|null }
  let sharedCards: SharedCard[] = []
  let sharedMiniatures: SharedMiniature[] = []

  // Get game count
  const { count: gameCount } = await supabase
    .from("user_games")
    .select("*", { count: "exact", head: true })
    .eq("user_id", profile.id)
    .eq("status", "owned")

  // Get user's games if show_collection is true
  let games: Array<{ 
    id: string
    name: string
    thumbnail_url: string | null
    category: string | null
    min_players: number | null
    max_players: number | null
    year: number | null
    condition: string | null
    personal_rating: number | null
    notes: string | null
    condition_public: boolean
    personal_rating_public: boolean
    notes_public: boolean
  }> = []
  if (profile.show_collection !== false) {
    const { data: userGames } = await supabase
      .from("user_games")
      .select("condition, personal_rating, notes, condition_public, personal_rating_public, notes_public, game:games(id, name, thumbnail_url, category, min_players, max_players, year)")
      .eq("user_id", profile.id)
      .eq("status", "owned")
    
    games = (userGames || [])
      .filter(ug => ug.game !== null)
      .map(ug => ({
        ...(ug.game as NonNullable<typeof ug.game>),
        condition: ug.condition,
        personal_rating: ug.personal_rating,
        notes: ug.notes,
        condition_public: ug.condition_public === true,
        personal_rating_public: ug.personal_rating_public === true,
        notes_public: ug.notes_public === true,
      }))
  }

  // Load TCG cards and miniatures only when the collection itself is visible.
  if (profile.show_collection !== false) {
    const [{ data: cardRows }, { data: miniRows }, { data: customMiniRows }] = await Promise.all([
      supabase.from("tcg_collection").select("id, condition, foil, condition_public, foil_public, card:tcg_cards(name, tcg_system, set_name, rarity, image_url)").eq("user_id", profile.id),
      supabase.from("mini_army_units").select("id, model_count, paint_status, notes, model_count_public, paint_status_public, notes_public, custom_name, custom_image_url, unit:mini_units(name, unit_type, image_url, faction:mini_factions(name, system:mini_systems(name)))").eq("user_id", profile.id).eq("owned", true),
      supabase.from("user_miniatures").select("id, name, system_name, faction_name, unit_type, model_count, paint_status, notes, image_url, model_count_public, paint_status_public, notes_public").eq("user_id", profile.id),
    ])

    sharedCards = (cardRows || []).flatMap(row => {
      const card = Array.isArray(row.card) ? row.card[0] : row.card
      if (!card) return []
      return [{
        id: row.id,
        name: card.name || "Unknown card",
        system: card.tcg_system,
        setName: card.set_name,
        rarity: card.rarity,
        imageUrl: card.image_url,
        condition: canSeePersonalDetails && row.condition_public === true ? row.condition : null,
        foil: canSeePersonalDetails && row.foil_public === true ? row.foil : null,
      }]
    })

    const catalogMiniatures = (miniRows || []).flatMap(row => {
      const unit = Array.isArray(row.unit) ? row.unit[0] : row.unit
      if (!unit) return []
      const faction = Array.isArray(unit.faction) ? unit.faction[0] : unit.faction
      const system = Array.isArray(faction?.system) ? faction.system[0] : faction?.system
      return [{
        id: row.id,
        name: row.custom_name || unit.name || "Unknown miniature",
        systemName: system?.name ?? null,
        factionName: faction?.name ?? null,
        unitType: unit.unit_type ?? null,
        imageUrl: row.custom_image_url || unit.image_url || null,
        modelCount: canSeePersonalDetails && row.model_count_public === true ? row.model_count : null,
        paintStatus: canSeePersonalDetails && row.paint_status_public === true ? row.paint_status : null,
        notes: canSeePersonalDetails && row.notes_public === true ? row.notes : null,
      }]
    })
    const customMiniatures = (customMiniRows || []).map(row => ({
      id: row.id,
      name: row.name,
      systemName: row.system_name,
      factionName: row.faction_name,
      unitType: row.unit_type,
      imageUrl: row.image_url,
      modelCount: canSeePersonalDetails && row.model_count_public === true ? row.model_count : null,
      paintStatus: canSeePersonalDetails && row.paint_status_public === true ? row.paint_status : null,
      notes: canSeePersonalDetails && row.notes_public === true ? row.notes : null,
    }))
    sharedMiniatures = [...catalogMiniatures, ...customMiniatures]
  }

  // Calculate category counts
  const categoryCounts = {
    boardGames: 0,
    rpg: 0,
    miniatures: 0,
    tradingCards: 0,
  }
  games.forEach(game => {
    const cat = game.category?.toLowerCase() || ""
    if (cat.includes("rpg") || cat.includes("role")) categoryCounts.rpg++
    else if (cat.includes("miniature") || cat.includes("wargame")) categoryCounts.miniatures++
    else if (cat.includes("trading") || cat.includes("tcg") || cat.includes("card game")) categoryCounts.tradingCards++
    else categoryCounts.boardGames++
  })

  // Public trophy sharing is opt-in. Never query or pass trophies when disabled.
  const privacy = (profile.preferences as {privacy?: {showTrophyCabinet?: boolean}} | null)?.privacy
  const showTrophyCabinet = privacy?.showTrophyCabinet === true
  type SharedBadge = { id: string; name: string; series: string; tier: string; image_url: string | null; earned_at: string }
  type SharedTrophy = { id: string; source_type: string; source_name: string | null; category: string; placement: number; award_variant: string | null; awarded_at: string }
  let sharedBadges: SharedBadge[] = []
  let sharedTrophies: SharedTrophy[] = []
  if (showTrophyCabinet) {
    const db = createServiceClient()
    const [{ data: earned }, { data: trophies }] = await Promise.all([
      db.from("user_badges").select("badge_id,earned_at").eq("user_id", profile.id),
      db.from("personal_trophies").select("id,source_type,source_name,category,placement,award_variant,awarded_at,event_id,season_id").eq("recipient_id", profile.id).order("awarded_at", {ascending:false}),
    ])
    const badgeIds = (earned || []).map(row => row.badge_id)
    if (badgeIds.length) {
      const { data: definitions } = await db.from("badge_definitions")
        .select("id,name,series,tier,image_url").in("id", badgeIds)
      sharedBadges = (earned || []).flatMap(row => {
        const def = (definitions || []).find(item => item.id === row.badge_id)
        return def ? [{...def, earned_at:row.earned_at}] : []
      }).sort((a,b) => b.earned_at.localeCompare(a.earned_at))
    }
    const eventIds = [...new Set((trophies || []).map(row => row.event_id).filter((id): id is string => !!id))]
    const seasonIds = [...new Set((trophies || []).map(row => row.season_id).filter((id): id is string => !!id))]
    const [{data: eventPrivacy}, {data: seasonPrivacy}] = await Promise.all([
      eventIds.length ? db.from("events").select("id,privacy").in("id",eventIds) : Promise.resolve({data:[]}),
      seasonIds.length ? db.from("league_seasons").select("id,leagues!inner(privacy)").in("id",seasonIds) : Promise.resolve({data:[]}),
    ])
    sharedTrophies = (trophies || []).map(row => {
      const event = (eventPrivacy || []).find(item => item.id === row.event_id)
      const season = (seasonPrivacy || []).find(item => item.id === row.season_id)
      const league = season?.leagues as {privacy?:string} | {privacy?:string}[] | undefined
      const leaguePrivacy = Array.isArray(league) ? league[0]?.privacy : league?.privacy
      const isPublic = row.source_type === "tournament"
        ? event?.privacy === "public"
        : leaguePrivacy === "public"
      return {id:row.id,source_type:row.source_type,source_name:isPublic ? row.source_name : null,
        category:row.category,placement:row.placement,award_variant:row.award_variant,awarded_at:row.awarded_at}
    })
  }

  return (
    <PublicProfileClient 
      profile={profile}
      sharedBadges={sharedBadges}
      sharedTrophies={sharedTrophies}
      showTrophyCabinet={showTrophyCabinet}
      gameInterests={gameInterests}
      gameCount={gameCount ?? 0}
      games={games}
      sharedCards={sharedCards}
      sharedMiniatures={sharedMiniatures}
      categoryCounts={categoryCounts}
      currentUserId={user?.id ?? null}
      initialFriendshipStatus={friendshipStatus}
      initialFriendshipId={friendshipId}
    />
  )
}
