"use server"
import { createClient } from "@/lib/supabase/server"
import { createServiceClient } from "@/lib/supabase/service"
import { upsertTcgSourceCard } from "@/lib/tcg/upsert-source-card"
import { searchApitcgProducts, type ApitcgGame } from "@/lib/tcg/apitcg"
import { miniatureSearchTerms, scoreCatalogMatch, splitMiniatureListLine } from "@/lib/collection/import-matching"
import { XMLParser } from "fast-xml-parser"
import { searchBggGames } from "@/lib/bgg/search"
import type { BGGSearchResult } from "@/lib/types/database"

export type CollectionImportCategory = "tcg" | "miniatures" | "board_game" | "rpg"
export type CollectionImportInputType = "text" | "image" | "file" | "screenshot"
export type CollectionImportBatchStatus =
  | "uploaded" | "processing" | "review" | "committing"
  | "completed" | "partial" | "failed" | "cancelled"

const MAX_SOURCE_TEXT_LENGTH = 50_000

async function getAuthenticatedUser() {
  const supabase = await createClient()
  const { data: { user }, error } = await supabase.auth.getUser()
  if (error || !user) return null
  return user
}

export interface CreateTextImportBatchInput {
  category: CollectionImportCategory
  sourceText: string
  sourceMetadata?: Record<string, unknown>
}

/**
 * Creates a persistent text-import batch. Image/file uploads will use the
 * same batch model once their storage upload flow is connected.
 */
export async function createTextImportBatch(input: CreateTextImportBatchInput) {
  if (!input || !["tcg", "miniatures", "board_game", "rpg"].includes(input.category)) {
    return { success: false as const, error: "Invalid import category" }
  }

  const sourceText = typeof input.sourceText === "string" ? input.sourceText.trim() : ""
  if (!sourceText) return { success: false as const, error: "Import text is empty" }
  if (sourceText.length > MAX_SOURCE_TEXT_LENGTH) {
    return { success: false as const, error: "Import text is too long (maximum 50,000 characters)" }
  }

  const user = await getAuthenticatedUser()
  if (!user) return { success: false as const, error: "Not authenticated" }

  try {
    const db = createServiceClient()
    const { data, error } = await db
      .from("collection_import_batches")
      .insert({
        user_id: user.id,
        category: input.category,
        input_type: "text",
        status: "uploaded",
        source_text: sourceText,
        source_metadata: input.sourceMetadata ?? {},
      })
      .select("id, category, input_type, status, created_at")
      .single()

    if (error) return { success: false as const, error: error.message }
    return { success: true as const, batch: data }
  } catch (error) {
    console.error("Create collection import batch failed:", error)
    return {
      success: false as const,
      error: error instanceof Error ? error.message : "Could not create import batch",
    }
  }
}

export async function listCollectionImportBatches(limit = 20) {
  const user = await getAuthenticatedUser()
  if (!user) return { success: false as const, error: "Not authenticated", batches: [] }

  const safeLimit = Number.isInteger(limit) ? Math.min(Math.max(limit, 1), 50) : 20

  try {
    const db = createServiceClient()
    const { data, error } = await db
      .from("collection_import_batches")
      .select("id, category, input_type, status, error_message, created_at, updated_at, completed_at")
      .eq("user_id", user.id)
      .order("created_at", { ascending: false })
      .limit(safeLimit)

    if (error) return { success: false as const, error: error.message, batches: [] }
    return { success: true as const, batches: data ?? [] }
  } catch (error) {
    return {
      success: false as const,
      error: error instanceof Error ? error.message : "Could not load import batches",
      batches: [],
    }
  }
}

export async function getCollectionImportBatch(batchId: string) {
  if (typeof batchId !== "string" || !batchId.trim()) {
    return { success: false as const, error: "Invalid import batch" }
  }

  const user = await getAuthenticatedUser()
  if (!user) return { success: false as const, error: "Not authenticated" }

  try {
    const db = createServiceClient()
    const { data: batch, error: batchError } = await db
      .from("collection_import_batches")
      .select("*")
      .eq("id", batchId)
      .eq("user_id", user.id)
      .maybeSingle()

    if (batchError) return { success: false as const, error: batchError.message }
    if (!batch) return { success: false as const, error: "Import batch not found" }

    const { data: items, error: itemsError } = await db
      .from("collection_import_items")
      .select("*")
      .eq("batch_id", batchId)
      .order("row_index", { ascending: true })

    if (itemsError) return { success: false as const, error: itemsError.message }

    const itemIds = (items ?? []).map((item) => item.id)
    let candidates: Record<string, unknown>[] = []
    if (itemIds.length > 0) {
      const { data, error } = await db
        .from("collection_import_candidates")
        .select("*")
        .in("item_id", itemIds)
        .order("match_score", { ascending: false })
      if (error) return { success: false as const, error: error.message }
      candidates = data ?? []
    }

    return { success: true as const, batch, items: items ?? [], candidates }
  } catch (error) {
    return {
      success: false as const,
      error: error instanceof Error ? error.message : "Could not load import batch",
    }
  }
}

export async function acceptAllImportItems(input: { batchId: string; selections: Array<{ itemId: string; candidateId: string; versionId?: string | null; quantity?: number }> }) {
  if (!input?.batchId || !Array.isArray(input.selections) || input.selections.length < 1 || input.selections.length > 500) {
    return { success: false as const, error: "No reviewable suggestions were selected" }
  }

  const user = await getAuthenticatedUser()
  if (!user) return { success: false as const, error: "Not authenticated" }

  const db = createServiceClient()
  const { data: batch, error: batchError } = await db.from("collection_import_batches")
    .select("id, status, category").eq("id", input.batchId).eq("user_id", user.id).maybeSingle()
  if (batchError) return { success: false as const, error: batchError.message }
  if (!batch || batch.status !== "review") return { success: false as const, error: "Import batch is not awaiting review" }

  const itemIds = input.selections.map((selection) => selection.itemId)
  if (new Set(itemIds).size !== itemIds.length || input.selections.some((selection) => !selection.itemId || !selection.candidateId)) {
    return { success: false as const, error: "Invalid or duplicate review selections" }
  }

  const results = await Promise.all(input.selections.map(async (selection) => {
    const { data: candidate, error: candidateError } = await db.from("collection_import_candidates")
      .select("id, catalog_id, candidate_data").eq("id", selection.candidateId).eq("item_id", selection.itemId).maybeSingle()
    if (candidateError) throw new Error(candidateError.message)
    if (!candidate) throw new Error("A selected suggestion does not belong to its import row")
    const { data: item, error: itemError } = await db.from("collection_import_items")
      .select("id, status, parsed_data").eq("id", selection.itemId).eq("batch_id", input.batchId).maybeSingle()
    if (itemError) throw new Error(itemError.message)
    if (!item || ["imported", "failed", "rejected"].includes(item.status)) return false
    if (batch.category === "miniatures" && selection.quantity !== undefined &&
        (!Number.isInteger(selection.quantity) || selection.quantity < 1 || selection.quantity > 999)) {
      throw new Error("Miniature quantity must be a whole number between 1 and 999")
    }
    const parsedData = item.parsed_data && typeof item.parsed_data === "object" ? item.parsed_data : {}
    const { error: updateError } = await db.from("collection_import_items").update({
      status: "accepted",
      selected_candidate_id: candidate.id,
      selected_version_id: selection.versionId ?? null,
      resolved_catalog_id: candidate.catalog_id,
      ...(batch.category === "miniatures" && selection.quantity !== undefined
        ? { parsed_data: { ...parsedData, quantity: selection.quantity } }
        : {}),
      updated_at: new Date().toISOString(),
    }).eq("id", item.id)
    if (updateError) throw new Error(updateError.message)
    return true
  }))

  return { success: true as const, acceptedCount: results.filter(Boolean).length }
}

export async function reviewCollectionImportItem(input: {
  itemId: string
  decision: "accept" | "reject"
  candidateId?: string | null
  versionId?: string | null
  quantity?: number
}) {
  if (!input || typeof input.itemId !== "string" || !input.itemId.trim()) {
    return { success: false as const, error: "Invalid import item" }
  }
  if (input.decision === "accept" && !input.candidateId) {
    return { success: false as const, error: "Choose a catalog match before accepting this item" }
  }

  const user = await getAuthenticatedUser()
  if (!user) return { success: false as const, error: "Not authenticated" }

  try {
    const db = createServiceClient()
    const { data: item, error: itemError } = await db
      .from("collection_import_items")
      .select("id, batch_id, status, parsed_data, batch:collection_import_batches!inner(user_id, status, category)")
      .eq("id", input.itemId)
      .eq("batch.user_id", user.id)
      .maybeSingle()

    if (itemError) return { success: false as const, error: itemError.message }
    if (!item) return { success: false as const, error: "Import item not found" }

    const batch = Array.isArray(item.batch) ? item.batch[0] : item.batch
    if (batch?.status !== "review") {
      return { success: false as const, error: "This import batch is not currently awaiting review" }
    }
    if (["imported", "failed"].includes(item.status)) {
      return { success: false as const, error: "This import item can no longer be reviewed" }
    }

    const batchCategory = Array.isArray(item.batch) ? item.batch[0]?.category : (item.batch as any)?.category
    if (input.decision === "accept" && batchCategory === "miniatures" && input.quantity !== undefined &&
        (!Number.isInteger(input.quantity) || input.quantity < 1 || input.quantity > 999)) {
      return { success: false as const, error: "Miniature quantity must be a whole number between 1 and 999" }
    }

    let resolvedCatalogId: string | null = null
    if (input.decision === "accept") {
      const { data: candidate, error: candidateError } = await db
        .from("collection_import_candidates")
        .select("id, catalog_id, candidate_data")
        .eq("id", input.candidateId!)
        .eq("item_id", item.id)
        .maybeSingle()

      if (candidateError) return { success: false as const, error: candidateError.message }
      if (!candidate) return { success: false as const, error: "Selected catalog match does not belong to this item" }
      resolvedCatalogId = candidate.catalog_id
      if (input.versionId) {
        const versions = Array.isArray(candidate.candidate_data?.versions) ? candidate.candidate_data.versions : []
        if (!versions.some((version: any) => String(version.id) === input.versionId)) return { success: false as const, error: "Selected BGG edition does not belong to this game" }
      }
    }

    const parsedData = item.parsed_data && typeof item.parsed_data === "object" ? item.parsed_data : {}
    const { error: updateError } = await db
      .from("collection_import_items")
      .update({
        status: input.decision === "accept" ? "accepted" : "rejected",
        selected_candidate_id: input.decision === "accept" ? input.candidateId : null,
        selected_version_id: input.decision === "accept" ? input.versionId ?? null : null,
        resolved_catalog_id: resolvedCatalogId,
        ...(input.decision === "accept" && batchCategory === "miniatures" && input.quantity !== undefined
          ? { parsed_data: { ...parsedData, quantity: input.quantity } }
          : {}),
        updated_at: new Date().toISOString(),
      })
      .eq("id", item.id)

    if (updateError) return { success: false as const, error: updateError.message }
    return { success: true as const }
  } catch (error) {
    return {
      success: false as const,
      error: error instanceof Error ? error.message : "Could not save import review",
    }
  }
}


/**
 * Runs a second, user-directed search for an unmatched row. The supplied
 * search text is never committed to the collection; candidates remain review-only.
 */
async function fetchExternalXml(url: string, headers: Record<string, string>): Promise<Response> {
  let response: Response | null = null
  for (let attempt = 0; attempt < 4; attempt++) {
    response = await fetch(url, { headers, cache: "no-store", signal: AbortSignal.timeout(15000) })
    if (response.status !== 202) return response
    if (attempt < 3) {
      const retryAfter = Number(response.headers.get("Retry-After"))
      await new Promise(resolve => setTimeout(resolve, Number.isFinite(retryAfter) && retryAfter > 0 ? Math.min(retryAfter * 1000, 4000) : 1200 * (attempt + 1)))
    }
  }
  return response!
}

type ExternalGameVersion = { id: string; name: string; year: number | null; publisher: string | null; language: string | null; thumbnail: string | null; image: string | null }
type ExternalGameResult = { id: number; name: string; year: number | null; thumbnail: string | null; source: "bgg" | "rpggeek"; searchRank?: number; versions?: ExternalGameVersion[] }
type SharedBggSearchResult = Pick<BGGSearchResult, "id" | "name" | "yearPublished" | "thumbnail">

async function searchExternalGameCatalog(category: "board_game" | "rpg", query: string, suppliedBggResults?: SharedBggSearchResult[]): Promise<ExternalGameResult[]> {
  const hosts = category === "board_game"
    ? [{ host: "https://boardgamegeek.com", source: "bgg" as const }]
    : [{ host: "https://rpggeek.com", source: "rpggeek" as const }, { host: "https://boardgamegeek.com", source: "rpggeek" as const }]
  const headers: Record<string, string> = { Accept: "application/xml, text/xml, */*" }
  if (process.env.BGG_API_TOKEN) headers.Authorization = `Bearer ${process.env.BGG_API_TOKEN}`
  const parser = new XMLParser({ ignoreAttributes: false, attributeNamePrefix: "@_" })
  const results = new Map<string, ExternalGameResult>()

  if (category === "board_game") {
    // Use the exact same BGG search pipeline as the standalone "Add game"
    // experience: exact + broad search, local catalog merge, Thing metadata,
    // alternate names and relevance ordering. Only the import-specific edition
    // enrichment below remains separate.
    const sharedResults = suppliedBggResults ?? await searchBggGames(query)
    for (const [searchRank, result] of sharedResults.entries()) {
      results.set(`bgg:${result.id}`, {
        id: result.id,
        name: result.name,
        year: result.yearPublished,
        thumbnail: result.thumbnail ?? null,
        source: "bgg",
        searchRank,
      })
    }
  } else {
    // RPG imports keep their existing RPGGeek/BoardGameGeek search path.
    for (const { host, source } of hosts) {
      try {
        const baseUrl = `${host}/xmlapi2/search?query=${encodeURIComponent(query)}&type=rpgitem`
        const response = await fetchExternalXml(baseUrl, headers)
        if (response.ok) {
          const parsed = parser.parse(await response.text())
          const raw = parsed?.items?.item
          const items = Array.isArray(raw) ? raw : raw ? [raw] : []
          for (const item of items.slice(0, 20)) {
            const id = Number(item["@_id"])
            const names = Array.isArray(item.name) ? item.name : item.name ? [item.name] : []
            const primary = names.find((entry: Record<string, unknown>) => entry["@_type"] === "primary") ?? names[0]
            const name = String(primary?.["@_value"] ?? "").trim()
            const year = Number(item.yearpublished?.["@_value"])
            if (!Number.isSafeInteger(id) || id <= 0 || !name) continue
            const key = `${source}:${id}`
            results.set(key, { id, name, year: Number.isFinite(year) ? year : null, thumbnail: null, source })
          }
        }
      } catch (error) {
        console.warn(`External ${source} import search failed`, error)
      }
    }
  }
  // Keep the full BGG result set until edition-aware relevance ranking is complete.
  const found = Array.from(results.values())
  // RPG imports still need their own thumbnail lookup.
  if (category !== "board_game") {
    for (let offset = 0; offset < found.length; offset += 20) {
      const group = found.slice(offset, offset + 20)
      const source = group[0]?.source
      const host = source === "bgg" ? "https://boardgamegeek.com" : "https://rpggeek.com"
      try {
        const response = await fetch(`${host}/xmlapi2/thing?id=${group.map((entry) => entry.id).join(",")}`, { headers, cache: "no-store", signal: AbortSignal.timeout(12000) })
        if (!response.ok) continue
        const parsed = parser.parse(await response.text())
        const raw = parsed?.items?.item
        const items = Array.isArray(raw) ? raw : raw ? [raw] : []
        const byId = new Map<number, string>()
        for (const item of items) {
          const id = Number(item["@_id"])
          const image = typeof item.thumbnail === "string" ? item.thumbnail : typeof item.image === "string" ? item.image : null
          if (image) byId.set(id, image)
        }
        for (const entry of group) entry.thumbnail = byId.get(entry.id) ?? null
      } catch (error) {
        console.warn(`External ${source} thumbnail lookup failed`, error)
      }
    }
  }
  // BGG exposes edition records, publishers, languages and cover art in one
  // versions=1 request. Fetch versions for all returned base games in batches.
  if (category === "board_game" && found.length) {
    for (let offset = 0; offset < found.length; offset += 20) {
      const group = found.slice(offset, offset + 20).filter((entry) => entry.source === "bgg")
      if (!group.length) continue
      try {
        const response = await fetchExternalXml(
          `https://boardgamegeek.com/xmlapi2/thing?id=${group.map((entry) => entry.id).join(",")}&versions=1`,
          headers,
        )
        if (!response.ok) continue
        const parsed = parser.parse(await response.text())
        const rawItems = parsed?.items?.item
        const items = Array.isArray(rawItems) ? rawItems : rawItems ? [rawItems] : []
        const versionsByGame = new Map<number, ExternalGameVersion[]>()
        for (const gameItem of items) {
          const gameId = Number(gameItem["@_id"])
          const rawVersions = gameItem?.versions?.item
          const versions = rawVersions ? (Array.isArray(rawVersions) ? rawVersions : [rawVersions]) : []
          const normalized = versions.flatMap((version: Record<string, any>) => {
            const id = String(version["@_id"] ?? "")
            if (!/^\d+$/.test(id)) return []
            const names = Array.isArray(version.name) ? version.name : version.name ? [version.name] : []
            const name = names.map((entry: Record<string, unknown>) => String(entry["@_value"] ?? "")).filter(Boolean).join(" / ")
            const links = Array.isArray(version.link) ? version.link : version.link ? [version.link] : []
            const publishers = links.filter((link: Record<string, unknown>) => link["@_type"] === "boardgamepublisher").map((link: Record<string, unknown>) => String(link["@_value"] ?? "")).filter(Boolean)
            const languages = links.filter((link: Record<string, unknown>) => link["@_type"] === "language").map((link: Record<string, unknown>) => String(link["@_value"] ?? "")).filter(Boolean)
            const year = Number(version.yearpublished?.["@_value"])
            return [{
              id, name: name || "Tuntematon painos",
              year: Number.isFinite(year) && year > 0 ? year : null,
              publisher: publishers.join(", ") || null,
              language: languages.join(", ") || null,
              thumbnail: typeof version.thumbnail === "string" ? version.thumbnail : null,
              image: typeof version.image === "string" ? version.image : null,
            }]
          })
          if (Number.isSafeInteger(gameId)) versionsByGame.set(gameId, normalized)
        }
        for (const entry of group) entry.versions = versionsByGame.get(entry.id) ?? []
      } catch (error) {
        console.warn("BGG version lookup failed", error)
      }
    }
  }
  return found
}

async function ensureExternalGameInCatalog(
  db: ReturnType<typeof createServiceClient>,
  category: "board_game" | "rpg",
  result: ExternalGameResult,
): Promise<string | null> {
  if (category === "board_game") {
    const { data: existing } = await db.from("games").select("id").eq("bgg_id", result.id).maybeSingle()
    if (existing?.id) return existing.id
    const { data, error } = await db.from("games").insert({
      bgg_id: result.id, name: result.name, category, year: result.year,
      image_url: result.thumbnail, thumbnail_url: result.thumbnail,
    }).select("id").single()
    if (error) {
      const { data: retry } = await db.from("games").select("id").eq("bgg_id", result.id).maybeSingle()
      if (retry?.id) return retry.id
      console.warn("Could not cache external BGG result", error.message)
      return null
    }
    return data.id
  }

  const { data: existingExternal } = await db.from("game_external_ids")
    .select("game_id").eq("source", result.source).eq("external_id", String(result.id)).maybeSingle()
  if (existingExternal?.game_id) return existingExternal.game_id
  const { data: game, error: gameError } = await db.from("games").insert({
    name: result.name, category, year: result.year,
    image_url: result.thumbnail, thumbnail_url: result.thumbnail,
  }).select("id").single()
  if (gameError || !game) {
    console.warn("Could not cache external RPG result", gameError?.message)
    return null
  }
  const { error: externalError } = await db.from("game_external_ids").insert({
    game_id: game.id, source: result.source, external_id: String(result.id),
    source_url: `https://${result.source}.com/boardgame/${result.id}`,
  })
  if (externalError) {
    await db.from("games").delete().eq("id", game.id)
    console.warn("Could not save external RPG identifier", externalError.message)
    return null
  }
  return game.id
}

export async function searchCollectionImportItem(input: { itemId: string; searchName: string; bggResults?: SharedBggSearchResult[] }) {
  const searchName = typeof input?.searchName === "string" ? input.searchName.trim().slice(0, 120) : ""
  if (!input?.itemId || !searchName) return { success: false as const, error: "Anna haettava nimi" as const }

  const user = await getAuthenticatedUser()
  if (!user) return { success: false as const, error: "Not authenticated" as const }

  const db = createServiceClient()
  const { data: item, error: itemError } = await db
    .from("collection_import_items")
    .select("id, batch_id, status, parsed_data, batch:collection_import_batches!inner(user_id, category, status, source_metadata)")
    .eq("id", input.itemId)
    .eq("batch.user_id", user.id)
    .maybeSingle()
  if (itemError) return { success: false as const, error: itemError.message }
  if (!item) return { success: false as const, error: "Import item not found" as const }

  const batch = Array.isArray(item.batch) ? item.batch[0] : item.batch
  if (batch?.status !== "review" || !["unmatched", "needs_review", "matched"].includes(item.status)) {
    return { success: false as const, error: "This row cannot be searched in its current state" as const }
  }

  const parsedData = item.parsed_data as { name?: string; setCode?: string | null; collectorNumber?: string | null; searchTerms?: string[]; alternateNames?: string[] }
  const originalSetCode = parsedData.setCode?.trim().toLowerCase()
  const originalCollectorNumber = parsedData.collectorNumber?.trim()
  const matches: Array<{ id: string; name: string; extra: Record<string, unknown> }> = []
  if (batch.category === "tcg") {
    const requestedGame = String((batch.source_metadata as Record<string, unknown> | null)?.game ?? "magic").toLowerCase()
    const dbGame = requestedGame === "magic" || requestedGame === "mtg" ? "mtg"
      : requestedGame === "fab" || requestedGame === "flesh-and-blood" ? "fab"
      : requestedGame === "onepiece" || requestedGame === "one-piece" ? "onepiece" : requestedGame
    const { data, error } = await db.from("tcg_cards")
      .select("id, name, tcg_system, external_id, set_name, set_code, rarity, image_url")
      .eq("tcg_system", dbGame).ilike("name", `%${searchName}%`)
      .limit(30)
    if (error) return { success: false as const, error: error.message }
    const localCards = originalSetCode
      ? (data ?? []).filter((card) => String(card.set_code ?? "").toLowerCase() === originalSetCode)
      : (data ?? [])
    for (const card of localCards) matches.push({ id: card.id, name: card.name, extra: {
      game: card.tcg_system, externalId: card.external_id, set: card.set_name,
      setCode: card.set_code, rarity: card.rarity, imageUrl: card.image_url,
    } })

    if (dbGame === "yugioh") {
      const externalCards = await searchExternalYuGiOhCard(searchName)
      for (const card of externalCards) {
        const catalogId = await ensureYuGiOhCardInCatalog(db, card)
        if (!matches.some((match) => match.id === catalogId)) matches.push({ id: catalogId, name: card.name, extra: {
          game: "yugioh", externalId: String(card.id),
          set: card.card_sets?.[0]?.set_name ?? null, setCode: card.card_sets?.[0]?.set_code ?? null,
          rarity: card.card_sets?.[0]?.set_rarity ?? null,
          imageUrl: card.card_images?.[0]?.image_url_small ?? card.card_images?.[0]?.image_url ?? null,
          cardType: card.type ?? null, race: card.race ?? null, attribute: card.attribute ?? null,
        } })
      }
    }

    if (dbGame === "pokemon") {
      const externalCards = await searchExternalPokemonCard(searchName)
      for (const card of externalCards) {
        const catalogId = await ensurePokemonCardInCatalog(db, card)
        if (!matches.some((match) => match.id === catalogId)) matches.push({ id: catalogId, name: card.name, extra: {
          game: "pokemon", externalId: card.id, set: card.set?.name ?? null,
          setCode: card.set?.id ?? String(card.id).split("-")[0] ?? null, collectorNumber: card.localId ?? null,
          rarity: card.rarity ?? null,
          imageUrl: card.image ? `${card.image}/low.png` : null,
        } })
      }
    }

    if (dbGame === "mtg") {
      const tokens = searchName.split(/\\s+/).filter(Boolean).slice(0, 5)
      const nameQuery = tokens.map((token) => `name:${token.replace(/[^a-zA-Z0-9'-]/g, "")}`).filter(Boolean).join(" ")
      const setQuery = originalSetCode ? ` set:${originalSetCode}` : ""
      const collectorQuery = originalCollectorNumber ? ` cn:${originalCollectorNumber}` : ""
      // First try the recognized print details. Image OCR can misread tiny set
      // codes or collector numbers, so always fall back to a name-only lookup.
      const meaningfulTokens = tokens
        .map((token) => token.replace(/[^a-zA-Z0-9'-]/g, ""))
        .filter((token) => token.length >= 3 && !["the", "and", "of"].includes(token.toLowerCase()))
      const tokenFallbacks = meaningfulTokens.length > 1
        ? meaningfulTokens.slice(1).map((_, index) =>
            meaningfulTokens.filter((token, tokenIndex) => tokenIndex !== index)
              .map((token) => `name:${token}`).join(" ")
          )
        : []
      const queries = [
        `${nameQuery}${setQuery}${collectorQuery}`.trim(),
        `!${JSON.stringify(searchName)}`,
        nameQuery,
        ...tokenFallbacks,
        ...meaningfulTokens.map((token) => `name:${token}`),
      ].filter((query, index, all) => query && all.indexOf(query) === index)
      const found = new Map<string, ScryfallImportCard>()
      for (const query of queries) {
        const response = await fetch(`https://api.scryfall.com/cards/search?q=${encodeURIComponent(query)}&order=edhrec&dir=desc&unique=prints`, {
          headers: { Accept: "application/json", "User-Agent": "GameTable/1.0 (collection import)" }, cache: "no-store",
        })
        if (response.status === 404) continue
        if (!response.ok) return { success: false as const, error: `Scryfall search failed (${response.status})` }
        const payload = await response.json()
        for (const card of (Array.isArray(payload.data) ? payload.data.slice(0, 30) : []) as ScryfallImportCard[]) {
          found.set(card.id, card)
        }
        // The first query that returns candidates is enough to avoid flooding
        // review with unrelated printings from progressively broader queries.
        if (found.size) break
      }
      for (const card of found.values()) {
        const catalogId = await ensureMagicCardInCatalog(db, card)
        if (!matches.some((match) => match.id === catalogId)) matches.push({ id: catalogId, name: card.name, extra: {
          game: "mtg", externalId: card.id, set: card.set_name, setCode: card.set,
          rarity: card.rarity ?? null, imageUrl: card.image_uris?.small || card.card_faces?.[0]?.image_uris?.small || null,
        } })
      }
    }

    if (dbGame === "lorcana") {
      // Do not let OCR mistakes in set codes or collector numbers hide a valid
      // card. Search by the recognized name first, then broaden to individual
      // meaningful name tokens only when the full-name query returns nothing.
      const nameTokens = searchName
        .split(/\\s+/)
        .map((token) => token.replace(/[^\\p{L}\\p{N}'-]/gu, "").trim())
        .filter((token) => token.length >= 3 && !["the", "and", "of"].includes(token.toLowerCase()))
      const queries = [searchName, ...nameTokens]
        .filter((query, index, all) => query && all.indexOf(query) === index)
      const found = new Map<string, LorcastImportCard>()

      for (const query of queries) {
        const response = await fetch(`https://api.lorcast.com/v0/cards/search?q=${encodeURIComponent(query)}&unique=prints`, {
          headers: { Accept: "application/json" }, cache: "no-store",
        })
        if (!response.ok && response.status !== 404) {
          return { success: false as const, error: `Lorcana catalog search failed (${response.status})` }
        }
        const payload = response.ok ? await response.json() : null
        const cards = (Array.isArray(payload?.results) ? payload.results : []) as LorcastImportCard[]
        for (const card of cards) {
          if (card.id && card.name) found.set(card.id, card)
        }
        // A successful full-name search is more precise. Broaden only when
        // it yields no cards, avoiding a flood of unrelated token matches.
        if (found.size) break
      }

      for (const card of Array.from(found.values()).slice(0, 40)) {
        const displayName = card.version ? `${card.name} - ${card.version}` : card.name
        const catalogId = await ensureExternalTcgCard(db, "lorcana", {
          externalId: card.id, name: displayName, setCode: card.set?.code,
          setName: card.set?.name, rarity: card.rarity,
          imageUrl: card.image_uris?.digital?.small || card.image_uris?.digital?.normal,
        })
        if (!matches.some((match) => match.id === catalogId)) matches.push({ id: catalogId, name: displayName, extra: {
          game: "lorcana", externalId: card.id, set: card.set?.name ?? null,
          setCode: card.set?.code ?? null, collectorNumber: card.collector_number ?? null,
          rarity: card.rarity ?? null, imageUrl: card.image_uris?.digital?.small || card.image_uris?.digital?.normal || null,
          recognizedSetCode: originalSetCode ?? null,
          recognizedCollectorNumber: originalCollectorNumber ?? null,
        } })
      }
    }

    if (dbGame === "fab") {
      // Search by name first. OCR may read a full printing code such as
      // MPW145 as a set code, while the API's set filter expects only MPW.
      // Never let uncertain set/collector data exclude a valid card.
      const nameTokens = searchName
        .split(/\\s+/)
        .map((token) => token.replace(/[^\\p{L}\\p{N}'-]/gu, "").trim())
        .filter((token) => token.length >= 3 && !["the", "and", "of"].includes(token.toLowerCase()))
      const queries = [searchName, ...nameTokens]
        .filter((query, index, all) => query && all.indexOf(query) === index)
      const found = new Map<string, GoAgainCard>()

      for (const query of queries) {
        const params = new URLSearchParams({ name: query, limit: "100" })
        const response = await fetch(`https://api.goagain.dev/v1/cards?${params.toString()}`, {
          headers: { Accept: "application/json" }, cache: "no-store",
        })
        if (!response.ok) return { success: false as const, error: `Flesh and Blood catalog search failed (${response.status})` }
        const payload = await response.json()
        const cards = (Array.isArray(payload?.data) ? payload.data : []) as GoAgainCard[]
        for (const card of cards) {
          if (card.unique_id && card.name) found.set(card.unique_id, card)
        }
        if (found.size) break
      }

      for (const card of found.values()) {
        const printings = Array.isArray(card.printings) ? card.printings : []
        for (const printing of printings) {
          const externalId = String(printing.unique_id || printing.id || "").trim()
          if (!externalId) continue
          const catalogId = await ensureExternalTcgCard(db, "fab", {
            externalId, name: card.name, setCode: printing.set_id,
            setName: printing.edition, rarity: printing.rarity,
            imageUrl: printing.image_url || null,
          })
          if (!matches.some((match) => match.id === catalogId)) matches.push({ id: catalogId, name: card.name, extra: {
            game: "fab", externalId, set: printing.edition ?? null, setCode: printing.set_id ?? null,
            collectorNumber: printing.id ?? null, rarity: printing.rarity ?? null,
            foiling: printing.foiling ?? null, imageUrl: printing.image_url ?? null,
            recognizedSetCode: originalSetCode ?? null,
            recognizedCollectorNumber: originalCollectorNumber ?? null,
          } })
        }
      }
    }
        // APITCG supplements the game's native provider. Persist each provider
        // printing through the shared source-aware catalog before ranking.
        const apitcgGame = (dbGame === "mtg" ? "magic"
          : dbGame === "fab" ? "flesh-and-blood"
          : dbGame === "onepiece" ? "one-piece"
          : dbGame) as ApitcgGame
        const apitcg = await searchApitcgProducts(searchName, apitcgGame)
        for (const card of apitcg.results) {
          const catalogId = await upsertTcgSourceCard({
            system: dbGame as Parameters<typeof upsertTcgSourceCard>[0]["system"],
            sourceKey: "apitcg", externalId: card.externalId, name: card.name,
            setCode: card.setCode, setName: card.set, rarity: card.rarity,
            imageUrl: card.imageUrl, typeLine: card.type, priceUsd: card.price,
          })
          if (!matches.some((match) => match.id === catalogId)) matches.push({
            id: catalogId, name: card.name, extra: {
              game: dbGame, externalId: card.externalId, set: card.set,
              setCode: card.setCode ?? null, rarity: card.rarity ?? null,
              imageUrl: card.imageUrl ?? null, sourceKey: "apitcg",
            },
          })
        }

  } else if (batch.category === "board_game" || batch.category === "rpg") {
    const category = batch.category
    const aiTerms = Array.isArray(parsedData.searchTerms) ? parsedData.searchTerms : []
    const alternateNames = Array.isArray(parsedData.alternateNames) ? parsedData.alternateNames : []
    // For board-game rows searched through the same endpoint as Discover,
    // use exactly that returned result set. Do not add a second local search
    // or re-run alternate OCR terms that can change the visible candidate list.
    const useSuppliedBggResults = category === "board_game" && Array.isArray(input.bggResults)
    const searchQueries = useSuppliedBggResults
      ? [searchName]
      : Array.from(new Set([searchName, ...aiTerms, ...alternateNames]
          .filter((term): term is string => typeof term === "string" && term.trim().length > 1)
          .map((term) => term.trim().slice(0, 120)))).slice(0, 5)
    const localResults = useSuppliedBggResults ? [] : await Promise.all(searchQueries.map((term) => db.from("games")
      .select("id, bgg_id, name, year, image_url, thumbnail_url")
      .eq("category", category).ilike("name", `%${term}%`).limit(30)))
    const localError = localResults.find((result) => result.error)
    if (localError?.error) return { success: false as const, error: localError.error.message }
    const localGames = Array.from(new Map(localResults.flatMap((result) => result.data ?? []).map((game) => [game.id, game])).values())

    const externalMap = new Map<string, ExternalGameResult>()
    for (const term of searchQueries) {
      const results = await searchExternalGameCatalog(category, term, useSuppliedBggResults ? input.bggResults : undefined)
      for (const result of results) externalMap.set(`${result.source}:${result.id}`, result)
    }
    const externalResults = Array.from(externalMap.values())
    for (const result of externalResults) {
      const catalogId = await ensureExternalGameInCatalog(db, category, result)
      if (!catalogId || matches.some((match) => match.id === catalogId)) continue
      matches.push({ id: catalogId, name: result.name, extra: {
        year: result.year, imageUrl: result.thumbnail, thumbnailUrl: result.thumbnail,
        bggId: category === "board_game" ? result.id : null,
        versions: category === "board_game" ? (result.versions ?? []) : [],
        // Preserve the shared BGG/Discover ordering. Do not re-score its
        // alternate-name matches against the primary title alone below.
        bggSearchRank: category === "board_game" ? (result.searchRank ?? null) : null,
        externalSource: category === "rpg" ? result.source : null,
        externalId: category === "rpg" ? String(result.id) : null,
        sourceUrl: `https://${result.source}.com/boardgame/${result.id}`,
      } })
    }

    const gameIds = (localGames ?? []).map((game) => game.id)
    const [externalResult, detailsResult] = category === "rpg" && gameIds.length
      ? await Promise.all([
          db.from("game_external_ids").select("game_id, source, external_id, source_url").in("game_id", gameIds),
          db.from("rpg_product_details").select("*").in("game_id", gameIds),
        ])
      : [{ data: [], error: null }, { data: [], error: null }]
    if (externalResult.error) return { success: false as const, error: externalResult.error.message }
    if (detailsResult.error) return { success: false as const, error: detailsResult.error.message }

    for (const game of localGames ?? []) {
      const externalIds = (externalResult.data ?? []).filter((row: any) => row.game_id === game.id)
      const details = (detailsResult.data ?? []).find((row: any) => row.game_id === game.id) ?? null
      if (!matches.some((match) => match.id === game.id)) matches.push({ id: game.id, name: game.name, extra: {
        year: game.year, imageUrl: game.image_url, thumbnailUrl: game.thumbnail_url,
        bggId: game.bgg_id,
        externalSource: externalIds[0]?.source ?? null,
        externalId: externalIds[0]?.external_id ?? (category === "rpg" && game.bgg_id ? String(game.bgg_id) : null),
        sourceUrl: externalIds[0]?.source_url ?? null, productDetails: details,
      } })
    }

    if (category === "rpg") {
      const compact = searchName.replace(/[\\s-]/g, "")
      const isIsbn = /^(?:\\d{9}[\\dXx]|\\d{13})$/.test(compact)
      const metadataQuery = db.from("rpg_product_details")
        .select("game:games!inner(id, name, year, image_url, thumbnail_url, bgg_id)")
        .eq("game.category", "rpg").limit(20)
      const metadataResult = isIsbn
        ? await metadataQuery.or(`isbn_10.eq.${compact},isbn_13.eq.${compact}`)
        : await metadataQuery.ilike("subtitle", `%${searchName}%`)
      if (metadataResult.error) return { success: false as const, error: metadataResult.error.message }
      for (const row of metadataResult.data ?? []) {
        const game = Array.isArray((row as any).game) ? (row as any).game[0] : (row as any).game
        if (game && !matches.some((match) => match.id === game.id)) matches.push({ id: game.id, name: game.name, extra: {
          year: game.year, imageUrl: game.image_url, thumbnailUrl: game.thumbnail_url,
          bggId: game.bgg_id, externalSource: null, externalId: null, sourceUrl: null,
        } })
      }
    }
  } else {
    const unitSelect = "id, name, unit_type, base_points, model_count_min, model_count_max, image_url, image_source_url, faction:mini_factions!inner(id, name, system:mini_systems!inner(id, name, code, edition))"
    const systemCode = String((batch.source_metadata as Record<string, unknown> | null)?.systemCode ?? "wh40k")
    const searchNames = miniatureSearchTerms(searchName)
    const results = await Promise.all(searchNames.map((term) =>
      db.from("mini_units").select(unitSelect).ilike("name", `%${term}%`)
        .eq("faction.system.code", systemCode).limit(60)
    ))
    const failed = results.find((result) => result.error)
    if (failed?.error) return { success: false as const, error: failed.error.message }
    const data = Array.from(new Map(results.flatMap((result) => result.data ?? []).map((unit: any) => [unit.id, unit])).values())
    for (const unit of data) {
      const faction = Array.isArray((unit as any).faction) ? (unit as any).faction[0] : (unit as any).faction
      const system = Array.isArray(faction?.system) ? faction.system[0] : faction?.system
      matches.push({ id: (unit as any).id, name: (unit as any).name, extra: {
        unitType: (unit as any).unit_type, basePoints: (unit as any).base_points,
        modelCountMin: (unit as any).model_count_min, modelCountMax: (unit as any).model_count_max,
        imageUrl: (unit as any).image_url, imageSourceUrl: (unit as any).image_source_url,
        factionId: faction?.id, factionName: faction?.name, systemId: system?.id,
        systemName: system?.name, systemCode: system?.code, edition: system?.edition,
      } })
    }
  }

  const rankingTerms = batch.category === "board_game" || batch.category === "rpg"
    ? Array.from(new Set([searchName, ...((parsedData.searchTerms ?? []) as string[]), ...((parsedData.alternateNames ?? []) as string[])]))
    : [searchName]
  const ranked = matches.map((match) => {
    const baseScore = rankingTerms.map((term) => scoreCatalogMatch(term, match.name))
      .sort((a, b) => b.score - a.score)[0] ?? scoreCatalogMatch(searchName, match.name)
    if (batch.category !== "board_game") return { ...match, ...baseScore }

    // Results returned by the shared BGG search have already been ranked
    // using BGG primary, alternate and version names. Preserve that ranking
    // instead of discarding alias-only hits (e.g. Kimble -> Trouble).
    const bggSearchRank = match.extra.bggSearchRank
    if (typeof bggSearchRank === "number" && Number.isFinite(bggSearchRank)) {
      return {
        ...match,
        score: Math.max(0.5, 1 - bggSearchRank * 0.001),
        reasons: ["Shared BGG search relevance"],
      }
    }

    const versions = Array.isArray(match.extra.versions) ? match.extra.versions as ExternalGameVersion[] : []
    const versionMatches = versions
      .flatMap((version) => rankingTerms.map((term) => ({ version, ...scoreCatalogMatch(term, version.name) })))
      .filter((entry) => entry.score > 0)
      .sort((a, b) => b.score - a.score)
    const bestVersion = versionMatches[0]

    // A precise BGG edition-name match outranks a weak/non-match against
    // the international base-game title (e.g. Finnish Kimble under Trouble).
    if (bestVersion && bestVersion.score >= Math.max(0.72, baseScore.score)) {
      return {
        ...match,
        score: Math.min(1, bestVersion.score),
        reasons: ["BGG edition name match", ...bestVersion.reasons],
        extra: {
          ...match.extra,
          matchedVersionId: bestVersion.version.id,
          matchedVersionName: bestVersion.version.name,
        },
      }
    }
    return { ...match, ...baseScore }
  })
    .filter((match) => match.score >= 0.25)
    .sort((x, y) => y.score - x.score || x.name.localeCompare(y.name))
    .slice(0, batch.category === "board_game" && Array.isArray(input.bggResults) ? 20 : 8)

  const { error: deleteError } = await db.from("collection_import_candidates").delete().eq("item_id", item.id)
  if (deleteError) return { success: false as const, error: deleteError.message }

  if (ranked.length) {
    const { error } = await db.from("collection_import_candidates").insert(ranked.map((match) => ({
      item_id: item.id, catalog_id: match.id,
      catalog_source: batch.category === "tcg" ? "tcg_cards" : batch.category === "miniatures" ? "mini_units" : "games",
      match_score: match.score, match_reasons: match.reasons,
      candidate_data: { name: match.name, ...match.extra },
    })))
    if (error) return { success: false as const, error: error.message }
  }

  const { error: updateError } = await db.from("collection_import_items").update({
    status: ranked.length ? "needs_review" : "unmatched",
    selected_candidate_id: null, resolved_catalog_id: null,
    review_reason: ranked.length ? `Search suggestions for: ${searchName}` : `No suggestions for: ${searchName}`,
    error_message: null, updated_at: new Date().toISOString(),
  }).eq("id", item.id)
  if (updateError) return { success: false as const, error: updateError.message }
  return { success: true as const, candidateCount: ranked.length }
}


interface ParsedImportLine {
  name: string
  quantity: number
  setCode?: string
  collectorNumber?: string
  rawText: string
}

function parseImportLines(sourceText: string, category: CollectionImportCategory): ParsedImportLine[] {
  const lines = sourceText.split(/\r?\n/).map((line) => line.trim()).filter(Boolean)
  const parsed: ParsedImportLine[] = []

  for (const rawText of lines) {
    if (/^(#|\/\/|\[|sideboard:|commander:)/i.test(rawText) || rawText.endsWith(":")) continue

    if (category === "tcg") {
      const match = rawText.match(/^(\d+)x?\s+(.+?)(?:\s+\(([A-Z0-9_-]+)\))?(?:\s+\d+)?$/i)
      if (match) {
        parsed.push({
          quantity: Math.max(1, Number.parseInt(match[1], 10)),
          name: match[2].trim(),
          setCode: match[3]?.toUpperCase(),
          rawText,
        })
      } else {
        parsed.push({ quantity: 1, name: rawText, rawText })
      }
      continue
    }

    // Board-game and RPG titles are kept as one complete line. Commas and
    // semicolons may be part of a product title or subtitle.
    if (category === "board_game" || category === "rpg") {
      const leadingQuantity = rawText.match(/^(\\d+)x?\\s+(.+)$/i)
      parsed.push({
        quantity: leadingQuantity ? Math.max(1, Number.parseInt(leadingQuantity[1], 10)) : 1,
        name: leadingQuantity ? leadingQuantity[2].trim() : rawText,
        rawText,
      })
      continue
    }

    // Miniature rosters can contain one unit per line or comma/semicolon/"ja"-separated lists.
    const parts = splitMiniatureListLine(rawText)
    for (const part of parts.length ? parts : [rawText]) {
      const leadingQuantity = part.match(/^(\d+)x?\s+(.+?)(?:\s+\(\d+\s*(?:pts|points)?\))?$/i)
      const trailingQuantity = part.match(/^(.+?)\s+x(\d+)(?:\s+\(\d+\s*(?:pts|points)?\))?$/i)
      if (leadingQuantity) {
        parsed.push({ quantity: Math.max(1, Number.parseInt(leadingQuantity[1], 10)), name: leadingQuantity[2].trim(), rawText: part })
      } else if (trailingQuantity) {
        parsed.push({ quantity: Math.max(1, Number.parseInt(trailingQuantity[2], 10)), name: trailingQuantity[1].trim(), rawText: part })
      } else {
        parsed.push({ quantity: 1, name: part, rawText: part })
      }
    }
  }

  return parsed.filter((line) => line.name.length > 0).slice(0, 500)
}



async function enrichGameProductImportLines(
  lines: ParsedImportLine[],
  category: "board_game" | "rpg",
): Promise<Array<ParsedImportLine & {
  publisher?: string | null
  edition?: string | null
  year?: number | null
  language?: string | null
  alternateNames?: string[]
  searchTerms?: string[]
  recognitionConfidence?: number
}>> {
  const gatewayKey = process.env.AI_GATEWAY_API_KEY
  if (!gatewayKey) throw new Error("AI Gateway -yhteys puuttuu Vercelin ympäristömuuttujista")
  const response = await fetch("https://ai-gateway.vercel.sh/v1/chat/completions", {
    method: "POST",
    headers: { Authorization: `Bearer ${gatewayKey}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      model: "openai/gpt-4.1-mini",
      temperature: 0,
      response_format: { type: "json_object" },
      messages: [{
        role: "user",
        content: `Olet GameTablen ${category === "board_game" ? "lautapeli" : "roolipeli"}-asiantuntija. Jäsennä annettu käyttäjän tuoma tuotelista.
RPG-KIRJOJEN NIMIEN NORMALISOINTI:
- Erota kirjan varsinainen nimi yleisistä tuotetyyppiä kuvaavista lisäilmauksista. Käyttäjä voi tuoda listan millä tahansa kielellä tai sekoittaa kieliä.
- Tunnista esimerkiksi suomen ilmaukset: perussääntökirja, sääntökirja, peruskirja, lisäosa, lisäkirja, seikkailukirja, kampanjakirja, lähdekirja, opaskirja, käsikirja.
- Tunnista englannin ilmaukset: core rulebook, rulebook, core book, sourcebook, supplement, adventure, campaign book, guide, manual, player's guide.
- Tunnista myös ruotsin ja saksan vastaavia ilmauksia, kuten grundbok, regelbok, tillägg, äventyr, handbok, Grundregelwerk, Quellenbuch ja Abenteuerband.
- Jos ilmaus on vain yleinen kuvaus kirjatyypistä, älä sisällytä sitä name-kenttään tai hakutermeihin. Palauta varsinainen tunnistettava nimike ja lyhyet, hyödylliset hakumuodot ilman yleisiä tuotetyyppisanoja.
- Älä kuitenkaan poista viralliseen julkaistuun nimeen kuuluvaa ilmausta. Esimerkiksi Player's Handbook, Dungeon Master's Guide ja Core Rulebook voivat olla kirjan virallisen nimen osa. Säilytä ne, kun ne selvästi kuuluvat nimeen.
- Älä korvaa yksittäistä kirjaa pelkällä pelijärjestelmän nimellä, jos rivissä on tunnistettavissa tarkempi kirjan nimi. Älä keksi puuttuvaa nimeä tai painosta.
- Säilytä alkuperäinen rivi ja tunnistetut lisätiedot erillään; älä hävitä kirjatyyppiä tai käyttäjän alkuperäistä ilmausta.

Hakutermeihin laita ensisijaisesti normalisoitu kirjan nimi, varmat vaihtoehtoiset nimet ja hyödylliset kieli-/kirjoitusasumuodot. Älä lisää hakutermeihin pelkkiä käännöksiä yleisistä sanoista kuten sääntökirja tai lisäosa. Säilytä jokainen rivi omana tuotteena ja alkuperäinen järjestys. Älä yhdistä eri pelejä, lisäosia tai painoksia. Älä keksi puuttuvia tietoja. Tunnista nimen lisäksi paikalliset nimet, vaihtoehtoiset nimet, peruspeli/sarja, painos, julkaisija, vuosi, kieli ja tuotetunnus jos ne ovat pääteltävissä annetusta tekstistä. Hakutermeihin laita alkuperäinen nimi, varmat vaihtoehtoiset nimet ja hyödylliset erilliset nimimuodot. Jos nimeen liittyy epäselvä emopeli, älä korvaa alkuperäistä nimeä sillä. Palauta JSON {items:[{index:number,name:string,publisher:string|null,edition:string|null,year:number|null,language:string|null,alternateNames:string[],searchTerms:string[],confidence:number,extra:string|null}]}. index vastaa syötteen rivin indeksiä.

Rivit:
${JSON.stringify(lines.map((line, index) => ({ index, rawText: line.rawText, name: line.name, quantity: line.quantity })))}`,
      }],
    }),
    cache: "no-store",
    signal: AbortSignal.timeout(30000),
  })
  if (!response.ok) throw new Error(`AI-tuotelistan tunnistus epäonnistui (${response.status})`)
  const payload = await response.json()
  const raw = payload.choices?.[0]?.message?.content
  if (typeof raw !== "string") throw new Error("AI ei palauttanut jäsenneltyjä tuotetietoja")
  const parsed = JSON.parse(raw) as { items?: Array<Record<string, unknown>> }
  const byIndex = new Map<number, Record<string, unknown>>()
  for (const item of Array.isArray(parsed.items) ? parsed.items : []) {
    const index = Number(item.index)
    if (Number.isInteger(index) && index >= 0 && index < lines.length) byIndex.set(index, item)
  }
  const aiEnriched = lines.map((line, index) => {
    const item = byIndex.get(index)
    if (!item) return { ...line, searchTerms: [line.name], recognitionConfidence: 0 }
    const cleanList = (value: unknown) => Array.isArray(value)
      ? value.filter((entry): entry is string => typeof entry === "string" && entry.trim().length > 0).slice(0, 8).map(entry => entry.trim().slice(0, 120))
      : []
    const aiName = typeof item.name === "string" && item.name.trim() ? item.name.trim().slice(0, 180) : line.name
    return {
      ...line,
      name: aiName,
      publisher: typeof item.publisher === "string" ? item.publisher.slice(0, 160) : null,
      edition: typeof item.edition === "string" ? item.edition.slice(0, 160) : null,
      year: Number.isInteger(Number(item.year)) && Number(item.year) > 0 ? Number(item.year) : null,
      language: typeof item.language === "string" ? item.language.slice(0, 60) : null,
      alternateNames: cleanList(item.alternateNames),
      // Generic localized product-type descriptors stay in rawText, not catalog queries.
      searchTerms: Array.from(new Set([
        aiName,
        ...cleanList(item.alternateNames),
        ...cleanList(item.searchTerms),
        ...(category === "board_game" || aiName === line.name ? [line.name] : []),
      ])).slice(0, 10),
      recognitionConfidence: Math.max(0, Math.min(1, Number(item.confidence) || 0)),
      extra: typeof item.extra === "string" ? item.extra.slice(0, 300) : null,
    }
  })

  return aiEnriched
}

type ScryfallImportCard = {
  id: string
  name: string
  set: string
  set_name: string
  rarity?: string
  image_uris?: { small?: string }
  card_faces?: Array<{ image_uris?: { small?: string } }>
  mana_cost?: string
  type_line?: string
  cmc?: number
  prices?: { usd?: string | null }
}

async function searchExternalMagicCard(name: string, setCode?: string, collectorNumber?: string): Promise<ScryfallImportCard[]> {
  const quotedName = name.replace(/"/g, '\\"')
  const query = `!"${quotedName}"${setCode ? ` set:${setCode.toLowerCase()}` : ""}${collectorNumber ? ` cn:${collectorNumber}` : ""}`
  const response = await fetch(
    `https://api.scryfall.com/cards/search?q=${encodeURIComponent(query)}&order=released&dir=desc&unique=prints`,
    { headers: { Accept: "application/json", "User-Agent": "GameTable/1.0 (collection import)" }, cache: "no-store" },
  )
  if (response.status === 404) return []
  if (!response.ok) throw new Error(`Scryfall search failed (${response.status})`)
  const payload = await response.json()
  return Array.isArray(payload.data) ? payload.data.slice(0, 10) as ScryfallImportCard[] : []
}

type TcgdexPokemonCard = {
  id: string
  name: string
  localId?: string
  image?: string
  rarity?: string
  set?: { id?: string; name?: string }
}

async function searchExternalPokemonCard(name: string): Promise<TcgdexPokemonCard[]> {
  const url = `https://api.tcgdex.net/v2/en/cards?name=${encodeURIComponent(name)}&pagination:page=1&pagination:itemsPerPage=30`
  const response = await fetch(url, { headers: { Accept: "application/json" }, cache: "no-store" })
  if (!response.ok) {
    if (response.status === 404) return []
    throw new Error(`Pokémon catalog search failed (${response.status})`)
  }
  const payload = await response.json()
  return Array.isArray(payload) ? payload.slice(0, 30) as TcgdexPokemonCard[] : []
}

async function ensurePokemonCardInCatalog(_db: ReturnType<typeof createServiceClient>, card: TcgdexPokemonCard) {
  const detailResponse = await fetch(`https://api.tcgdex.net/v2/en/cards/${encodeURIComponent(card.id)}`, {
    headers: { Accept: "application/json" }, cache: "no-store",
  })
  const detail = detailResponse.ok ? await detailResponse.json() : card
  return upsertTcgSourceCard({
    system: "pokemon", sourceKey: "tcgdex", externalId: card.id, name: card.name,
    setCode: detail.set?.id ?? String(card.id).split("-")[0] ?? null,
    setName: detail.set?.name ?? null, rarity: detail.rarity ?? card.rarity ?? null,
    imageUrl: card.image ? `${card.image}/low.png` : null,
    sourceUrl: `https://api.tcgdex.net/v2/en/cards/${encodeURIComponent(card.id)}`,
  })
}

type YgoProDeckCard = {
  id: number
  name: string
  type?: string
  race?: string
  attribute?: string
  desc?: string
  card_images?: Array<{ id: number; image_url?: string; image_url_small?: string; image_url_cropped?: string }>
  card_sets?: Array<{ set_name?: string; set_code?: string; set_rarity?: string }>
}

async function searchExternalYuGiOhCard(name: string): Promise<YgoProDeckCard[]> {
  const base = "https://db.ygoprodeck.com/api/v7/cardinfo.php"
  const request = async (parameter: "name" | "fname") => {
    const response = await fetch(`${base}?${parameter}=${encodeURIComponent(name)}`, {
      headers: { Accept: "application/json" }, cache: "no-store",
    })
    if (response.status === 400 || response.status === 404) return []
    if (!response.ok) throw new Error(`Yu-Gi-Oh! catalog search failed (${response.status})`)
    const payload = await response.json()
    return Array.isArray(payload.data) ? payload.data as YgoProDeckCard[] : []
  }
  const exact = await request("name")
  if (exact.length) return exact.slice(0, 20)
  return (await request("fname")).slice(0, 20)
}

async function ensureYuGiOhCardInCatalog(_db: ReturnType<typeof createServiceClient>, card: YgoProDeckCard) {
  const print = card.card_sets?.[0]
  const imageUrl = card.card_images?.[0]?.image_url_small ?? card.card_images?.[0]?.image_url ?? null
  return upsertTcgSourceCard({
    system: "yugioh", sourceKey: "ygoprodeck", externalId: String(card.id), name: card.name,
    setCode: print?.set_code ?? null, setName: print?.set_name ?? null,
    rarity: print?.set_rarity ?? null, imageUrl,
    typeLine: card.type ?? null,
    sourceUrl: `https://db.ygoprodeck.com/api/v7/cardinfo.php?id=${card.id}`,
  })
}

type LorcastImportCard = {
  id: string; name: string; version?: string; collector_number?: string;
  set?: { code?: string; name?: string }; rarity?: string;
  image_uris?: { digital?: { small?: string; normal?: string } };
}
type GoAgainPrinting = {
  unique_id?: string; id?: string; set_id?: string; edition?: string;
  foiling?: string; rarity?: string; image_url?: string | null;
}
type GoAgainCard = { unique_id: string; name: string; printings?: GoAgainPrinting[] }

async function ensureExternalTcgCard(
  _db: ReturnType<typeof createServiceClient>,
  system: "lorcana" | "fab",
  card: { externalId: string; name: string; setCode?: string | null; setName?: string | null; rarity?: string | null; imageUrl?: string | null },
) {
  const sourceKey = system === "lorcana" ? "lorcast" : "goagain"
  return upsertTcgSourceCard({
    system, sourceKey, externalId: card.externalId, name: card.name,
    setCode: card.setCode, setName: card.setName, rarity: card.rarity,
    imageUrl: card.imageUrl,
  })
}

async function ensureMagicCardInCatalog(_db: ReturnType<typeof createServiceClient>, card: ScryfallImportCard) {
  const imageUrl = card.image_uris?.small || card.card_faces?.[0]?.image_uris?.small || null
  const parsedPrice = card.prices?.usd ? Number.parseFloat(card.prices.usd) : null
  return upsertTcgSourceCard({
    system: "mtg", sourceKey: "scryfall", externalId: card.id, name: card.name,
    setCode: card.set, setName: card.set_name, rarity: card.rarity ?? null,
    imageUrl, manaCost: card.mana_cost ?? null, typeLine: card.type_line ?? null,
    cmc: typeof card.cmc === "number" ? card.cmc : null,
    priceUsd: Number.isFinite(parsedPrice) ? parsedPrice : null,
    sourceUrl: `https://api.scryfall.com/cards/${card.id}`,
  })
}

/**
 * Parses a text batch and proposes matches from GameTable's canonical catalog.
 * Nothing is added to a user's collection here: all matches require review.
 */
export async function processCollectionImportBatch(batchId: string) {
  if (typeof batchId !== "string" || !batchId.trim()) {
    return { success: false as const, error: "Invalid import batch" }
  }

  const user = await getAuthenticatedUser()
  if (!user) return { success: false as const, error: "Not authenticated" }

  const db = createServiceClient()
  const { data: batch, error: batchError } = await db
    .from("collection_import_batches")
    .select("id, category, input_type, status, source_text, source_metadata")
    .eq("id", batchId)
    .eq("user_id", user.id)
    .maybeSingle()

  if (batchError) return { success: false as const, error: batchError.message }
  if (!batch) return { success: false as const, error: "Import batch not found" }
  if (batch.input_type !== "text" || !batch.source_text) {
    return { success: false as const, error: "This batch does not contain text input" }
  }
  if (!["tcg", "miniatures", "board_game", "rpg"].includes(batch.category)) {
    return { success: false as const, error: "Unsupported import category" }
  }
  if (batch.status !== "uploaded") {
    return { success: false as const, error: "This batch has already been processed or cannot be processed" }
  }

  const { data: claimed, error: claimError } = await db
    .from("collection_import_batches")
    .update({ status: "processing", error_message: null, updated_at: new Date().toISOString() })
    .eq("id", batchId)
    .eq("user_id", user.id)
    .eq("status", "uploaded")
    .select("id")
    .maybeSingle()

  if (claimError) return { success: false as const, error: claimError.message }
  if (!claimed) return { success: false as const, error: "This batch is already being processed" }

  try {
    const category = batch.category as CollectionImportCategory
    const parsedLines = parseImportLines(batch.source_text, category)
    if (parsedLines.length === 0) throw new Error("No importable rows were found in the text")
    // User-entered board-game names are already the search input. AI
    // enrichment is reserved for RPG product lists where it adds structure.
    const lines = category === "rpg"
      ? await enrichGameProductImportLines(parsedLines, category)
      : parsedLines

    const itemRows = lines.map((line, index) => ({
      batch_id: batchId,
      row_index: index,
      raw_text: line.rawText,
      parsed_data: { name: line.name, quantity: line.quantity, setCode: line.setCode ?? null, collectorNumber: line.collectorNumber ?? null, publisher: (line as any).publisher ?? null, edition: (line as any).edition ?? null, year: (line as any).year ?? null, language: (line as any).language ?? null, alternateNames: (line as any).alternateNames ?? [], searchTerms: (line as any).searchTerms ?? [line.name], recognitionConfidence: (line as any).recognitionConfidence ?? null, extra: (line as any).extra ?? null },
      status: "pending",
    }))

    const { data: items, error: itemInsertError } = await db
      .from("collection_import_items")
      .insert(itemRows)
      .select("id, row_index, parsed_data")

    if (itemInsertError) throw new Error(itemInsertError.message)

    const candidateRows: Array<Record<string, unknown>> = []
    const itemStatusUpdates: Array<{ id: string; status: string; review_reason: string | null }> = []
    // Resolve all board-game titles concurrently before candidate processing.
    // Each title uses one BGG search and one batched edition lookup.
    const boardGameResultsByItem = new Map<string, ExternalGameResult[]>()
    if (category === "board_game") {
      const searches = await Promise.all((items ?? []).map(async (item) => {
        const parsed = item.parsed_data as { name?: string }
        const name = (parsed.name ?? "").trim()
        return [item.id, name ? await searchExternalGameCatalog("board_game", name) : []] as const
      }))
      for (const [itemId, results] of searches) boardGameResultsByItem.set(itemId, results)
    }

    for (const item of items ?? []) {
      const parsed = item.parsed_data as { name?: string; quantity?: number; setCode?: string | null; collectorNumber?: string | null }
      const name = (parsed.name ?? "").trim()
      let matches: Array<{ id: string; name: string; extra: Record<string, unknown> }> = []

      if (category === "tcg") {
        const requestedGame = String((batch.source_metadata as Record<string, unknown> | null)?.game ?? "magic").toLowerCase()
        const dbGame = requestedGame === "magic" || requestedGame === "mtg" ? "mtg"
          : requestedGame === "fab" || requestedGame === "flesh-and-blood" ? "fab"
          : requestedGame === "onepiece" || requestedGame === "one-piece" ? "onepiece"
          : requestedGame
        let query = db.from("tcg_cards")
          .select("id, name, tcg_system, external_id, set_name, set_code, rarity, image_url")
          .eq("tcg_system", dbGame)
          .ilike("name", `%${name}%`)
          .limit(20)
        if (parsed.setCode) query = query.eq("set_code", parsed.setCode)
        const { data, error } = await query
        if (error) throw new Error(error.message)
        matches = (data ?? []).map((card) => ({
          id: card.id,
          name: card.name,
          extra: {
            game: card.tcg_system,
            externalId: card.external_id,
            set: card.set_name,
            setCode: card.set_code,
            rarity: card.rarity,
            imageUrl: card.image_url,
          },
        }))

        // The local catalog is the fast first pass. For Magic, Scryfall is the
        // authoritative fallback; newly discovered prints are persisted using
        // the service client before they become review candidates.
        if (matches.length === 0 && dbGame === "mtg") {
          const externalCards = await searchExternalMagicCard(name, parsed.setCode, parsed.collectorNumber ?? undefined)
          for (const card of externalCards) {
            const catalogId = await ensureMagicCardInCatalog(db, card)
            matches.push({
              id: catalogId,
              name: card.name,
              extra: {
                game: "mtg",
                externalId: card.id,
                set: card.set_name,
                setCode: card.set,
                rarity: card.rarity ?? null,
                imageUrl: card.image_uris?.small || card.card_faces?.[0]?.image_uris?.small || null,
              },
            })
          }
        }

        // Scrydex is the maintained Pokémon data source. Search it when the
        // local catalog has no match, then persist each print before review.
        if (matches.length === 0 && dbGame === "yugioh") {
          const externalCards = await searchExternalYuGiOhCard(name)
          for (const card of externalCards) {
            const catalogId = await ensureYuGiOhCardInCatalog(db, card)
            matches.push({
              id: catalogId,
              name: card.name,
              extra: {
                game: "yugioh", externalId: String(card.id),
                set: card.card_sets?.[0]?.set_name ?? null,
                setCode: card.card_sets?.[0]?.set_code ?? null,
                rarity: card.card_sets?.[0]?.set_rarity ?? null,
                imageUrl: card.card_images?.[0]?.image_url_small ?? card.card_images?.[0]?.image_url ?? null,
                cardType: card.type ?? null, race: card.race ?? null, attribute: card.attribute ?? null,
              },
            })
          }
        }

        if (matches.length === 0 && dbGame === "pokemon") {
          const externalCards = await searchExternalPokemonCard(name)
          for (const card of externalCards) {
            const catalogId = await ensurePokemonCardInCatalog(db, card)
            matches.push({
              id: catalogId,
              name: card.name,
              extra: {
                game: "pokemon",
                externalId: card.id,
                set: card.set?.name ?? null,
                setCode: card.set?.id ?? String(card.id).split("-")[0] ?? null,
                collectorNumber: card.localId ?? null,
                rarity: card.rarity ?? null,
                imageUrl: card.image ? `${card.image}/low.png` : null,
              },
            })
          }
        }
        // APITCG supplements the game's native provider. Persist each provider
        // printing through the shared source-aware catalog before ranking.
        const apitcgGame = (dbGame === "mtg" ? "magic"
          : dbGame === "fab" ? "flesh-and-blood"
          : dbGame === "onepiece" ? "one-piece"
          : dbGame) as ApitcgGame
        const apitcg = await searchApitcgProducts(name, apitcgGame)
        for (const card of apitcg.results) {
          const catalogId = await upsertTcgSourceCard({
            system: dbGame as Parameters<typeof upsertTcgSourceCard>[0]["system"],
            sourceKey: "apitcg", externalId: card.externalId, name: card.name,
            setCode: card.setCode, setName: card.set, rarity: card.rarity,
            imageUrl: card.imageUrl, typeLine: card.type, priceUsd: card.price,
          })
          if (!matches.some((match) => match.id === catalogId)) matches.push({
            id: catalogId, name: card.name, extra: {
              game: dbGame, externalId: card.externalId, set: card.set,
              setCode: card.setCode ?? null, rarity: card.rarity ?? null,
              imageUrl: card.imageUrl ?? null, sourceKey: "apitcg",
            },
          })
        }

      } else if (category === "board_game" || category === "rpg") {
        const productData = parsed as { searchTerms?: string[]; alternateNames?: string[]; publisher?: string | null; edition?: string | null; year?: number | null; language?: string | null }
        const productTerms = category === "board_game"
          ? [name]
          : Array.from(new Set([name, ...(productData.searchTerms ?? []), ...(productData.alternateNames ?? [])]
              .filter((term): term is string => typeof term === "string" && term.trim().length > 1)
              .map((term) => term.trim().slice(0, 120)))).slice(0, 5)
        const localResults = await Promise.all(productTerms.map((term) => db.from("games")
          .select("id, bgg_id, name, year, image_url, thumbnail_url")
          .eq("category", category).ilike("name", `%${term}%`).limit(30)))
        const failedLocal = localResults.find((result) => result.error)
        if (failedLocal?.error) throw new Error(failedLocal.error.message)
        const games = Array.from(new Map(localResults.flatMap((result) => result.data ?? []).map((game) => [game.id, game])).values())
        const externalMap = new Map<string, ExternalGameResult>()
        if (category === "board_game") {
          for (const game of boardGameResultsByItem.get(item.id) ?? []) externalMap.set(`${game.source}:${game.id}`, game)
        } else {
          for (const term of productTerms) {
            const externalGames = await searchExternalGameCatalog(category, term)
            for (const game of externalGames) externalMap.set(`${game.source}:${game.id}`, game)
          }
        }
        for (const externalGame of externalMap.values()) {
          const catalogId = await ensureExternalGameInCatalog(db, category, externalGame)
          if (catalogId && !games.some((game) => game.id === catalogId)) {
            games.push({ id: catalogId, bgg_id: category === "board_game" ? externalGame.id : null, name: externalGame.name, year: externalGame.year, image_url: externalGame.thumbnail, thumbnail_url: externalGame.thumbnail } as any)
          }
          if (catalogId) matches.push({ id: catalogId, name: externalGame.name, extra: {
            year: externalGame.year, imageUrl: externalGame.thumbnail, thumbnailUrl: externalGame.thumbnail,
            bggId: category === "board_game" ? externalGame.id : null,
            versions: category === "board_game" ? (externalGame.versions ?? []) : [],
            // Keep the exact ordering produced by the shared BGG search.
            // Alternate-name matches such as Trouble must not be discarded
            // by re-scoring only the localized OCR title ("Kimble").
            bggSearchRank: category === "board_game" ? (externalGame.searchRank ?? null) : null,
            externalSource: category === "rpg" ? externalGame.source : null,
            externalId: category === "rpg" ? String(externalGame.id) : null,
            sourceUrl: `https://${externalGame.source}.com/boardgame/${externalGame.id}`,
          } })
        }
        const gameIds = games.map((game) => game.id)
        const [externalResult, detailsResult] = category === "rpg" && gameIds.length
          ? await Promise.all([
              db.from("game_external_ids").select("game_id, source, external_id, source_url").in("game_id", gameIds),
              db.from("rpg_product_details").select("*").in("game_id", gameIds),
            ])
          : [{ data: [], error: null }, { data: [], error: null }]
        if (externalResult.error) throw new Error(externalResult.error.message)
        if (detailsResult.error) throw new Error(detailsResult.error.message)
        for (const game of games) {
          const external = (externalResult.data ?? []).find((row: any) => row.game_id === game.id)
          const details = (detailsResult.data ?? []).find((row: any) => row.game_id === game.id) ?? null
          if (!matches.some((match) => match.id === game.id)) matches.push({
            id: game.id, name: game.name,
            extra: {
              year: game.year, imageUrl: game.image_url, thumbnailUrl: game.thumbnail_url,
              bggId: game.bgg_id,
              externalSource: external?.source ?? null,
              externalId: external?.external_id ?? (category === "rpg" && game.bgg_id ? String(game.bgg_id) : null),
              sourceUrl: external?.source_url ?? null,
              productDetails: details,
            },
          })
        }
      } else {
        const unitSelect = "id, name, unit_type, base_points, model_count_min, model_count_max, image_url, image_source_url, faction:mini_factions!inner(id, name, system:mini_systems!inner(id, name, code, edition))"
        const systemCode = String((batch.source_metadata as Record<string, unknown> | null)?.systemCode ?? "wh40k")
        const searchNames = miniatureSearchTerms(name)
        const results = await Promise.all(searchNames.map((term) =>
          db.from("mini_units").select(unitSelect)
            .ilike("name", `%${term}%`)
            .eq("faction.system.code", systemCode)
            .limit(60)
        ))
        const failed = results.find((result) => result.error)
        if (failed?.error) throw new Error(failed.error.message)
        const data = Array.from(new Map(results.flatMap((result) => result.data ?? []).map((unit: any) => [unit.id, unit])).values());
        matches = (data ?? []).map((unit: any) => {
          const faction = Array.isArray(unit.faction) ? unit.faction[0] : unit.faction
          const system = Array.isArray(faction?.system) ? faction.system[0] : faction?.system
          return {
            id: unit.id,
            name: unit.name,
            extra: {
              unitType: unit.unit_type,
              basePoints: unit.base_points,
              modelCountMin: unit.model_count_min,
              modelCountMax: unit.model_count_max,
              imageUrl: unit.image_url,
              imageSourceUrl: unit.image_source_url,
              factionId: faction?.id,
              factionName: faction?.name,
              systemId: system?.id,
              systemName: system?.name,
              systemCode: system?.code,
              edition: system?.edition,
            },
          }
        })
      }

      const candidateSearchTerms = category === "board_game" || category === "rpg"
        ? Array.from(new Set([name, ...(((parsed as any).searchTerms ?? []) as string[]), ...(((parsed as any).alternateNames ?? []) as string[])]))
        : [name]
      const ranked = matches.map((match) => {
        const base = candidateSearchTerms.map((term) => scoreCatalogMatch(term, match.name))
          .sort((a, b) => b.score - a.score)[0] ?? scoreCatalogMatch(name, match.name)
        if (category !== "board_game") return { ...match, ...base }
        const bggSearchRank = match.extra.bggSearchRank
        if (typeof bggSearchRank === "number" && Number.isFinite(bggSearchRank)) {
          return {
            ...match,
            score: Math.max(0.5, 1 - bggSearchRank * 0.001),
            reasons: ["Shared BGG search relevance"],
          }
        }
        const versionMatches = (Array.isArray(match.extra.versions) ? match.extra.versions as ExternalGameVersion[] : [])
          .flatMap((version) => candidateSearchTerms.map((term) => ({ version, ...scoreCatalogMatch(term, version.name) })))
          .sort((a, b) => b.score - a.score)
        const bestVersion = versionMatches[0]
        if (bestVersion && bestVersion.score >= Math.max(0.72, base.score)) {
          return { ...match, score: bestVersion.score, reasons: ["BGG edition name match", ...bestVersion.reasons],
            extra: { ...match.extra, matchedVersionId: bestVersion.version.id, matchedVersionName: bestVersion.version.name } }
        }
        return { ...match, ...base }
      })
        .filter((match) => match.score >= 0.25)
        .sort((a, b) => b.score - a.score || a.name.localeCompare(b.name))
        .slice(0, 8)

      for (const match of ranked) {
        candidateRows.push({
          item_id: item.id,
          catalog_id: match.id,
          catalog_source: category === "tcg" ? "tcg_cards" : category === "miniatures" ? "mini_units" : "games",
          match_score: match.score,
          match_reasons: match.reasons,
          candidate_data: { name: match.name, ...match.extra },
        })
      }

      itemStatusUpdates.push({
        id: item.id,
        status: ranked.length === 0 ? "unmatched" : ranked[0].score >= 0.95 ? "matched" : "needs_review",
        review_reason: ranked.length === 0 ? "No catalog match found" : ranked.length > 1 ? "Multiple possible catalog matches" : ranked[0].reasons.join(", "),
      })
    }

    if (candidateRows.length > 0) {
      const { error } = await db.from("collection_import_candidates").insert(candidateRows)
      if (error) throw new Error(error.message)
    }

    for (const update of itemStatusUpdates) {
      const { error } = await db.from("collection_import_items")
        .update({ status: update.status, review_reason: update.review_reason, updated_at: new Date().toISOString() })
        .eq("id", update.id)
      if (error) throw new Error(error.message)
    }

    const { error: finishError } = await db.from("collection_import_batches")
      .update({ status: "review", updated_at: new Date().toISOString() })
      .eq("id", batchId)
      .eq("user_id", user.id)
      .eq("status", "processing")
    if (finishError) throw new Error(finishError.message)

    return {
      success: true as const,
      batchId,
      itemCount: itemRows.length,
      candidateCount: candidateRows.length,
      reviewCount: itemStatusUpdates.filter((item) => item.status !== "matched").length,
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not process import batch"
    // Roll back any partially-created review rows so the same batch can be retried cleanly.
    await db.from("collection_import_items").delete().eq("batch_id", batchId)
    await db.from("collection_import_batches")
      .update({ status: "uploaded", error_message: message, updated_at: new Date().toISOString() })
      .eq("id", batchId)
      .eq("user_id", user.id)
      .eq("status", "processing")
    return { success: false as const, error: message }
  }
}

export async function cancelCollectionImportBatch(batchId: string) {
  if (typeof batchId !== "string" || !batchId.trim()) {
    return { success: false as const, error: "Invalid import batch" }
  }

  const user = await getAuthenticatedUser()
  if (!user) return { success: false as const, error: "Not authenticated" }

  try {
    const db = createServiceClient()
    const { data, error } = await db
      .from("collection_import_batches")
      .update({ status: "cancelled", updated_at: new Date().toISOString() })
      .eq("id", batchId)
      .eq("user_id", user.id)
      .in("status", ["uploaded", "processing", "review", "failed"])
      .select("id")
      .maybeSingle()

    if (error) return { success: false as const, error: error.message }
    if (!data) return { success: false as const, error: "Batch not found or can no longer be cancelled" }
    return { success: true as const }
  } catch (error) {
    return {
      success: false as const,
      error: error instanceof Error ? error.message : "Could not cancel import batch",
    }
  }
}


/**
 * Commits every accepted row through one database transaction per item.
 * The database commit ledger makes retries safe: an already committed item
 * returns its original ownership record instead of applying quantity again.
 */
export async function commitCollectionImportBatch(batchId: string) {
  if (typeof batchId !== "string" || !batchId.trim()) {
    return { success: false as const, error: "Invalid import batch" }
  }

  const user = await getAuthenticatedUser()
  if (!user) return { success: false as const, error: "Not authenticated" }

  const db = createServiceClient()
  const { data: batch, error: batchError } = await db
    .from("collection_import_batches")
    .select("id, category, status")
    .eq("id", batchId)
    .eq("user_id", user.id)
    .maybeSingle()

  if (batchError) return { success: false as const, error: batchError.message }
  if (!batch) return { success: false as const, error: "Import batch not found" }
  if (!["tcg", "miniatures", "board_game", "rpg"].includes(batch.category)) {
    return { success: false as const, error: "Unsupported import category" }
  }
  if (!["review", "committing", "partial"].includes(batch.status)) {
    return { success: false as const, error: "This batch is not ready to commit" }
  }

  const { error: claimError } = await db
    .from("collection_import_batches")
    .update({ status: "committing", error_message: null, updated_at: new Date().toISOString() })
    .eq("id", batchId)
    .eq("user_id", user.id)
    .in("status", ["review", "committing", "partial"])

  if (claimError) return { success: false as const, error: claimError.message }

  const { data: items, error: itemsError } = await db
    .from("collection_import_items")
    .select("id, status")
    .eq("batch_id", batchId)
    .order("row_index", { ascending: true })

  if (itemsError) {
    await db.from("collection_import_batches")
      .update({ status: "partial", error_message: itemsError.message, updated_at: new Date().toISOString() })
      .eq("id", batchId)
      .eq("user_id", user.id)
    return { success: false as const, error: itemsError.message }
  }

  let committedCount = 0
  let failedCount = 0
  let alreadyCommittedCount = 0

  for (const item of items ?? []) {
    if (item.status === "imported") {
      alreadyCommittedCount++
      continue
    }
    if (item.status !== "accepted") continue

    const { data, error } = await db.rpc("commit_collection_import_item", {
      p_item_id: item.id,
      p_user_id: user.id,
    })

    if (error || !data?.success) {
      failedCount++
      const message = error?.message || "Could not commit import item"
      // Keep the row accepted so the user can retry after a transient failure.
      await db.from("collection_import_items")
        .update({ error_message: message, updated_at: new Date().toISOString() })
        .eq("id", item.id)
        .eq("batch_id", batchId)
      continue
    }

    if (data.alreadyCommitted) alreadyCommittedCount++
    else committedCount++
  }

  const finalStatus = failedCount > 0 ? "partial" : "completed"
  const { error: finishError } = await db
    .from("collection_import_batches")
    .update({
      status: finalStatus,
      error_message: failedCount > 0 ? `${failedCount} item(s) could not be committed` : null,
      updated_at: new Date().toISOString(),
      completed_at: finalStatus === "completed" ? new Date().toISOString() : null,
    })
    .eq("id", batchId)
    .eq("user_id", user.id)

  if (finishError) return { success: false as const, error: finishError.message }

  if (committedCount > 0 || alreadyCommittedCount > 0) {
    const { awardCategoryImportXP } = await import("@/lib/xp-engine")
    const xpResult = await awardCategoryImportXP(user.id, batch.category as "board_game" | "rpg" | "tcg" | "miniatures")
    if (!xpResult.applied) {
      console.info("Collection import category XP was not applied", {
        userId: user.id,
        category: batch.category,
      })
    }
  }

  return {
    success: failedCount === 0,
    batchId,
    status: finalStatus,
    committedCount,
    alreadyCommittedCount,
    failedCount,
  } as const
}
