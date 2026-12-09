"use server"

import { createClient } from "@/lib/supabase/server"
import { awardXP } from "./xp"
import { awardCategoryImportXP } from "@/lib/xp-engine"
import type { MiniatureSearchResult, MiniatureSystem } from "@/app/api/miniatures/search/route"
import type { MiniatureDetails } from "@/app/api/miniatures/details/route"
import type { MiniatureArmyContext } from "@/lib/miniatures/army-resolver"
import { buildMiniatureArmyUnitPayload, mapMiniaturePaintStatus } from "@/lib/miniatures/ownership"

export type PaintStatus = "unpainted" | "primed" | "in_progress" | "painted" | "based"
export type { MiniatureArmyContext } from "@/lib/miniatures/army-resolver"

export interface MiniatureCollectionEntry {
  id: string
  unitId: string
  name: string
  system: MiniatureSystem
  faction?: string
  quantity: number
  modelCount: number
  pointsValue?: number
  paintStatus: PaintStatus
  notes?: string
  addedAt: string
}

function mapArmyContext(row: any): MiniatureArmyContext {
  const faction = Array.isArray(row.faction) ? row.faction[0] : row.faction
  const system = Array.isArray(faction?.system) ? faction.system[0] : faction?.system
  return {
    id: row.id,
    name: row.name,
    factionId: row.faction_id,
    factionName: faction?.name ?? "",
    systemId: system?.id ?? "",
    systemName: system?.name ?? "",
    edition: system?.edition ?? undefined,
    pointLimit: row.point_limit ?? 2000,
    isCrusade: row.is_crusade ?? false,
  }
}

const armySelect = `
  id,
  name,
  faction_id,
  point_limit,
  is_crusade,
  faction:mini_factions (
    id,
    name,
    system:mini_systems (
      id,
      name,
      edition
    )
  )
`

export async function getUserMiniatureArmies() {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return { success: false, error: "Not authenticated", data: [] as MiniatureArmyContext[] }

  const { data, error } = await supabase
    .from("mini_armies")
    .select(armySelect)
    .eq("user_id", user.id)
    .order("created_at", { ascending: true })

  if (error) {
    console.error("Error fetching miniature armies:", error)
    return { success: false, error: error.message, data: [] as MiniatureArmyContext[] }
  }

  return { success: true, data: (data ?? []).map(mapArmyContext) }
}

export async function createMiniatureArmy(name: string, factionId: string) {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return { success: false, error: "Not authenticated" }

  const trimmedName = name.trim()
  if (!trimmedName) return { success: false, error: "Army name is required" }
  if (!factionId) return { success: false, error: "Faction is required" }

  const { data: faction, error: factionError } = await supabase
    .from("mini_factions")
    .select("id")
    .eq("id", factionId)
    .maybeSingle()
  if (factionError) return { success: false, error: factionError.message }
  if (!faction) return { success: false, error: "Faction not found" }

  const { data, error } = await supabase
    .from("mini_armies")
    .insert({ user_id: user.id, name: trimmedName, faction_id: factionId })
    .select(armySelect)
    .single()

  if (error) {
    console.error("Error creating miniature army:", error)
    return { success: false, error: error.message }
  }

  return { success: true, data: mapArmyContext(data) }
}

export async function addMiniatureToCollection(
  unit: MiniatureSearchResult | MiniatureDetails,
  quantity: number = 1,
  paintStatus: PaintStatus = "unpainted",
  status: "owned" | "wishlist" = "owned",
  isImport: boolean = false,
  army?: MiniatureArmyContext,
) {
  if (!unit.catalogId) return { success: false, error: "Miniature is not a canonical catalog result" }
  if (status === "wishlist") return { success: false, error: "Miniature Wishlist is not supported" }
  if (isImport) return { success: false, error: "Miniature import ownership is not supported" }
  if (!Number.isInteger(quantity) || quantity < 1) {
    return { success: false, error: "Miniature quantity must be a positive integer" }
  }

  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return { success: false, error: "Not authenticated" }

  const { data: canonicalUnit, error: canonicalUnitError } = await supabase
    .from("mini_units")
    .select("id, faction_id, base_points")
    .eq("id", unit.catalogId)
    .maybeSingle()
  if (canonicalUnitError) return { success: false, error: canonicalUnitError.message }
  if (!canonicalUnit) return { success: false, error: "Miniature catalog unit not found" }

  const armyContext = army?.id ? army : undefined
  if (armyContext) {
    const { data: validatedArmy, error: armyError } = await supabase
      .from("mini_armies")
      .select("id, faction_id")
      .eq("id", armyContext.id)
      .eq("user_id", user.id)
      .maybeSingle()
    if (armyError) return { success: false, error: armyError.message }
    if (!validatedArmy) return { success: false, error: "Army not found" }

    const payload = buildMiniatureArmyUnitPayload({
      catalogId: unit.catalogId,
      army: { id: validatedArmy.id, factionId: validatedArmy.faction_id },
      canonicalUnit,
      userId: user.id,
      modelCount: quantity,
      paintStatus,
    })
    if (!payload.success) return payload

    const { data: insertedUnit, error } = await supabase
      .from("mini_army_units")
      .insert(payload.data)
      .select("id")
      .single()
    if (error || !insertedUnit) {
      console.error("Error adding miniature to collection:", error)
      return { success: false, error: error?.message || "Failed to add miniature to collection" }
    }

    const xpResult = await awardXP(user.id, "miniature_added", 5, insertedUnit.id)
    if (!xpResult.success) console.error("Miniature ownership was created but XP award failed:", xpResult.error)
    return { success: true }
  }

  const payload = buildMiniatureArmyUnitPayload({
    catalogId: unit.catalogId,
    canonicalUnit,
    userId: user.id,
    modelCount: quantity,
    paintStatus,
  })
  if (!payload.success) return payload

  const { data: insertedUnit, error } = await supabase
    .from("mini_army_units")
    .insert(payload.data)
    .select("id")
    .single()
  if (error || !insertedUnit) {
    console.error("Error adding miniature to collection:", error)
    return { success: false, error: error?.message || "Failed to add miniature to collection" }
  }

  const xpResult = await awardXP(user.id, "miniature_added", 5, insertedUnit.id)
  if (!xpResult.success) console.error("Miniature ownership was created but XP award failed:", xpResult.error)
  return { success: true }
}

export interface AddUserMiniatureInput {
  name: string
  systemName?: string
  factionName?: string
  unitType?: string
  modelCount: number
  pointsTotal?: number | null
  paintStatus: PaintStatus
  imageUrl?: string
  notes?: string
}

export async function addUserMiniatureToCollection(input: AddUserMiniatureInput) {
  const name = input.name.trim()
  if (!name) return { success: false, error: "Miniature name is required" }
  if (!Number.isInteger(input.modelCount) || input.modelCount < 1) {
    return { success: false, error: "Model count must be a positive integer" }
  }
  if (input.pointsTotal != null && (!Number.isInteger(input.pointsTotal) || input.pointsTotal < 0)) {
    return { success: false, error: "Points must be a non-negative integer" }
  }
  const paintStatus = mapMiniaturePaintStatus(input.paintStatus)
  if (!paintStatus) return { success: false, error: "Invalid miniature paint status" }

  const imageUrl = input.imageUrl?.trim() || null
  if (imageUrl) {
    try {
      const parsed = new URL(imageUrl)
      if (parsed.protocol !== "http:" && parsed.protocol !== "https:") throw new Error("Invalid protocol")
    } catch {
      return { success: false, error: "Image URL must be a valid HTTP or HTTPS URL" }
    }
  }

  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return { success: false, error: "Not authenticated" }

  const { data, error } = await supabase.from("user_miniatures").insert({
    user_id: user.id,
    name,
    system_name: input.systemName?.trim() || null,
    faction_name: input.factionName?.trim() || null,
    unit_type: input.unitType?.trim() || null,
    model_count: input.modelCount,
    points_total: input.pointsTotal ?? null,
    paint_status: paintStatus,
    image_url: imageUrl,
    notes: input.notes?.trim() || null,
  }).select("id").single()

  if (error || !data) {
    console.error("Error adding custom miniature:", error)
    return { success: false, error: error?.message || "Failed to add miniature" }
  }

  const xpResult = await awardXP(user.id, "miniature_added", 5, data.id)
  if (!xpResult.success) console.error("Custom miniature was created but XP award failed:", xpResult.error)
  return { success: true, id: data.id }
}

export async function updateUserMiniatureModelCount(
  collectionEntryId: string,
  delta: number,
): Promise<{ success: boolean; error?: string }> {
  if (!Number.isInteger(delta) || delta === 0) return { success: false, error: "Invalid model count change" }

  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return { success: false, error: "Not authenticated" }

  const { data: row, error: fetchError } = await supabase
    .from("user_miniatures")
    .select("id, model_count")
    .eq("id", collectionEntryId)
    .eq("user_id", user.id)
    .maybeSingle()

  if (fetchError) return { success: false, error: fetchError.message }
  if (!row) return { success: false, error: "Custom miniature collection entry not found" }

  const nextCount = row.model_count + delta
  if (nextCount <= 0) {
    const { error } = await supabase.from("user_miniatures").delete().eq("id", row.id).eq("user_id", user.id)
    if (error) return { success: false, error: error.message }
    return { success: true }
  }

  const { error } = await supabase.from("user_miniatures").update({ model_count: nextCount }).eq("id", row.id).eq("user_id", user.id)
  if (error) return { success: false, error: error.message }
  return { success: true }
}

export interface MiniatureBulkImportLine { catalogId: string; modelCount: number }
export interface MiniatureBulkImportResult { success: boolean; error?: string; insertedCount?: number }

export async function importMiniaturesToCollection(
  lines: MiniatureBulkImportLine[],
  army?: Pick<MiniatureArmyContext, "id" | "factionId">,
): Promise<MiniatureBulkImportResult> {
  if (!Array.isArray(lines) || lines.length === 0) return { success: false, error: "No Miniatures to import" }
  for (const line of lines) {
    if (!line.catalogId) return { success: false, error: "Every imported Miniature requires a canonical catalog match" }
    if (!Number.isInteger(line.modelCount) || line.modelCount < 1) return { success: false, error: "Miniature quantity must be a positive integer" }
  }

  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return { success: false, error: "Not authenticated" }

  let validatedArmy: { id: string; faction_id: string } | undefined
  if (army?.id) {
    const { data, error } = await supabase
      .from("mini_armies")
      .select("id, faction_id")
      .eq("id", army.id)
      .eq("user_id", user.id)
      .maybeSingle()
    if (error) return { success: false, error: error.message }
    if (!data) return { success: false, error: "Army not found" }
    validatedArmy = data
  }

  const catalogIds = Array.from(new Set(lines.map((line) => line.catalogId)))
  const { data: canonicalUnits, error: canonicalUnitError } = await supabase
    .from("mini_units")
    .select("id, faction_id, base_points")
    .in("id", catalogIds)
  if (canonicalUnitError) return { success: false, error: canonicalUnitError.message }
  const canonicalById = new Map((canonicalUnits ?? []).map((unit) => [unit.id, unit]))
  if (canonicalById.size !== catalogIds.length) return { success: false, error: "One or more imported Miniatures could not be resolved to a canonical catalog unit" }

  const payloads: Record<string, string | number | boolean | null>[] = []
  for (const line of lines) {
    const payload = buildMiniatureArmyUnitPayload({
      catalogId: line.catalogId,
      army: validatedArmy ? { id: validatedArmy.id, factionId: validatedArmy.faction_id } : undefined,
      canonicalUnit: canonicalById.get(line.catalogId),
      userId: user.id,
      modelCount: line.modelCount,
      paintStatus: "unpainted",
    })
    if (!payload.success) return { success: false, error: payload.error }
    payloads.push(payload.data)
  }

  const { data: insertedUnits, error } = await supabase.from("mini_army_units").insert(payloads).select("id")
  if (error) return { success: false, error: error.message }
  if (!insertedUnits?.length) return { success: false, error: "No Miniatures were imported" }

  const xpResult = await awardCategoryImportXP(user.id, "miniatures")
  if (!xpResult.applied) console.info("Miniatures category import XP was not applied", { userId: user.id, insertedCount: insertedUnits.length })
  return { success: true, insertedCount: insertedUnits.length }
}

export async function parseRosterFile(xmlContent: string): Promise<Array<{ name: string; quantity: number; faction?: string; points?: number }>> {
  const parsed: Array<{ name: string; quantity: number; faction?: string; points?: number }> = []
  try {
    const selectionRegex = /<selection[^>]*\sname="([^"]+)"[^>]*\snumber="(\d+)"[^>]*(?:\scosts="([^"]*)")?[^>]*>/gi
    let match
    while ((match = selectionRegex.exec(xmlContent)) !== null) {
      const name = match[1]
      const quantity = parseInt(match[2], 10) || 1
      let points: number | undefined
      if (match[3]) {
        const ptsMatch = match[3].match(/(\d+)\s*pts/i)
        if (ptsMatch) points = parseInt(ptsMatch[1], 10)
      }
      if (!name.includes("Upgrade") && !name.includes("Wargear")) parsed.push({ name, quantity, points })
    }
    const forceMatch = xmlContent.match(/<force[^>]*\scatalogueName="([^"]+)"[^>]*>/i)
    if (forceMatch) parsed.forEach((item) => { item.faction = forceMatch[1] })
  } catch (error) { console.error("Error parsing roster file:", error) }
  return parsed
}

export async function parseArmyList(text: string): Promise<Array<{ name: string; quantity: number; points?: number }>> {
  const parsed: Array<{ name: string; quantity: number; points?: number }> = []
  for (const line of text.split("\n").filter((line) => line.trim())) {
    if (line.startsWith("//") || line.startsWith("#") || line.startsWith("++") || line.endsWith(":")) continue
    const match = line.match(/^(\d+)x?\s+(.+?)(?:\s*[\(\[]?\s*(\d+)\s*(?:pts|points)?[\)\]]?)?$/i)
    const reverseMatch = line.match(/^(.+?)\s*x(\d+)(?:\s*[\(\[]?\s*(\d+)\s*(?:pts|points)?[\)\]]?)?$/i)
    if (match) parsed.push({ quantity: parseInt(match[1], 10), name: match[2].trim(), points: match[3] ? parseInt(match[3], 10) : undefined })
    else if (reverseMatch) parsed.push({ name: reverseMatch[1].trim(), quantity: parseInt(reverseMatch[2], 10), points: reverseMatch[3] ? parseInt(reverseMatch[3], 10) : undefined })
  }
  return parsed
}

export async function updateMiniatureModelCount(
  collectionEntryId: string,
  delta: number,
): Promise<{ success: boolean; error?: string }> {
  if (!Number.isInteger(delta) || delta === 0) {
    return { success: false, error: "Invalid model count change" }
  }

  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return { success: false, error: "Not authenticated" }

  const { data: row, error: fetchError } = await supabase
    .from("mini_army_units")
    .select("id, model_count")
    .eq("id", collectionEntryId)
    .eq("user_id", user.id)
    .eq("owned", true)
    .maybeSingle()

  if (fetchError) return { success: false, error: fetchError.message }
  if (!row) return { success: false, error: "Miniature collection entry not found" }

  const nextCount = (row.model_count ?? 1) + delta
  if (nextCount <= 0) {
    const { error } = await supabase
      .from("mini_army_units")
      .delete()
      .eq("id", row.id)
      .eq("user_id", user.id)
    if (error) return { success: false, error: error.message }
    return { success: true }
  }

  const { error } = await supabase
    .from("mini_army_units")
    .update({ model_count: nextCount })
    .eq("id", row.id)
    .eq("user_id", user.id)

  if (error) return { success: false, error: error.message }
  return { success: true }
}

export async function getUserMiniatureCollection(system?: MiniatureSystem) {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return { success: false, error: "Not authenticated", data: [] }
  try {
    const { data, error } = await supabase.from("mini_army_units").select(`
      id, model_count, points_total, paint_status, custom_name, upgrades, is_warlord, owned,
      unit:mini_units ( id, name, unit_type, base_points, model_count_min, model_count_max,
        faction:mini_factions ( id, name, system:mini_systems ( id, code, name ) ) )
    `).eq("user_id", user.id).eq("owned", true)
    if (error) return { success: false, error: error.message, data: [] }
    let filtered = data || []
    if (system) filtered = filtered.filter((entry: any) => entry.unit?.faction?.system?.code === system)
    return { success: true, data: filtered }
  } catch (error) {
    console.error("Get miniature collection error:", error)
    return { success: false, error: "Failed to fetch collection", data: [] }
  }
}


function fromStoredMiniaturePaintStatus(value: string | null | undefined): PaintStatus {
  if (value === "wip") return "in_progress"
  if (value === "battle_ready") return "painted"
  if (value === "parade_ready") return "based"
  if (value === "primed") return "primed"
  return "unpainted"
}

export interface MiniatureDetailData {
  id: string
  kind: "catalog" | "custom"
  name: string
  systemName: string | null
  systemCode: string | null
  factionName: string | null
  unitType: string | null
  modelCount: number
  pointsTotal: number | null
  basePoints: number | null
  paintStatus: PaintStatus
  imageUrl: string | null
  notes: string | null
  isWarlord: boolean
  paintStatusPublic: boolean
  notesPublic: boolean
  modelCountPublic: boolean
}

export async function getUserMiniatureDetails(id: string): Promise<{ success: boolean; error?: string; data?: MiniatureDetailData }> {
  if (!id) return { success: false, error: "Miniature ID is required" }
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return { success: false, error: "Not authenticated" }

  const { data: catalogRow, error: catalogError } = await supabase
    .from("mini_army_units")
    .select(`
      id, model_count, points_total, paint_status, custom_name, is_warlord, custom_image_url, notes, paint_status_public, notes_public, model_count_public,
      unit:mini_units (
        id, name, unit_type, base_points, image_url, image_source_url,
        faction:mini_factions ( name, system:mini_systems ( code, name ) )
      )
    `)
    .eq("id", id)
    .eq("user_id", user.id)
    .eq("owned", true)
    .maybeSingle()

  if (catalogError) return { success: false, error: catalogError.message }
  if (catalogRow) {
    const unit = Array.isArray(catalogRow.unit) ? catalogRow.unit[0] : catalogRow.unit
    const faction = Array.isArray(unit?.faction) ? unit.faction[0] : unit?.faction
    const system = Array.isArray(faction?.system) ? faction.system[0] : faction?.system
    return {
      success: true,
      data: {
        id: catalogRow.id,
        kind: "catalog",
        name: catalogRow.custom_name || unit?.name || "Unknown miniature",
        systemName: system?.name ?? null,
        systemCode: system?.code ?? null,
        factionName: faction?.name ?? null,
        unitType: unit?.unit_type ?? null,
        modelCount: catalogRow.model_count ?? 1,
        pointsTotal: catalogRow.points_total ?? null,
        basePoints: unit?.base_points ?? null,
        paintStatus: fromStoredMiniaturePaintStatus(catalogRow.paint_status),
        imageUrl: catalogRow.custom_image_url ?? unit?.image_url ?? unit?.image_source_url ?? null,
        notes: catalogRow.notes ?? null,
        isWarlord: catalogRow.is_warlord === true,
        paintStatusPublic: catalogRow.paint_status_public === true,
        notesPublic: catalogRow.notes_public === true,
        modelCountPublic: catalogRow.model_count_public === true,
      },
    }
  }

  const { data: customRow, error: customError } = await supabase
    .from("user_miniatures")
    .select("id, name, system_name, faction_name, unit_type, model_count, points_total, paint_status, image_url, notes, paint_status_public, notes_public, model_count_public")
    .eq("id", id)
    .eq("user_id", user.id)
    .maybeSingle()

  if (customError) return { success: false, error: customError.message }
  if (!customRow) return { success: false, error: "Miniature not found or access denied" }

  return {
    success: true,
    data: {
      id: customRow.id,
      kind: "custom",
      name: customRow.name,
      systemName: customRow.system_name,
      systemCode: null,
      factionName: customRow.faction_name,
      unitType: customRow.unit_type,
      modelCount: customRow.model_count ?? 1,
      pointsTotal: customRow.points_total,
      basePoints: null,
      paintStatus: fromStoredMiniaturePaintStatus(customRow.paint_status),
      imageUrl: customRow.image_url,
      notes: customRow.notes,
      isWarlord: false,
      paintStatusPublic: customRow.paint_status_public === true,
      notesPublic: customRow.notes_public === true,
      modelCountPublic: customRow.model_count_public === true,
    },
  }
}

export interface UpdateMiniatureDetailsInput {
  name: string
  systemName?: string
  factionName?: string
  unitType?: string
  modelCount: number
  pointsTotal?: number | null
  paintStatus: PaintStatus
  imageUrl?: string
  notes?: string
  isWarlord?: boolean
  paintStatusPublic?: boolean
  notesPublic?: boolean
  modelCountPublic?: boolean
}

export async function updateUserMiniatureDetails(
  id: string,
  kind: "catalog" | "custom",
  input: UpdateMiniatureDetailsInput,
): Promise<{ success: boolean; error?: string }> {
  const name = input.name.trim()
  if (!id || !name) return { success: false, error: "Miniature name is required" }
  if (!Number.isInteger(input.modelCount) || input.modelCount < 1) return { success: false, error: "Model count must be a positive integer" }
  if (input.pointsTotal != null && (!Number.isInteger(input.pointsTotal) || input.pointsTotal < 0)) return { success: false, error: "Points must be a non-negative integer" }
  const paintStatus = mapMiniaturePaintStatus(input.paintStatus)
  if (!paintStatus) return { success: false, error: "Invalid miniature paint status" }

  const imageUrl = input.imageUrl?.trim() || null
  if (imageUrl) {
    try {
      const parsed = new URL(imageUrl)
      if (parsed.protocol !== "http:" && parsed.protocol !== "https:") throw new Error("Invalid protocol")
    } catch {
      return { success: false, error: "Image URL must be a valid HTTP or HTTPS URL" }
    }
  }

  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return { success: false, error: "Not authenticated" }

  if (kind === "custom") {
    const { error } = await supabase.from("user_miniatures").update({
      name,
      system_name: input.systemName?.trim() || null,
      faction_name: input.factionName?.trim() || null,
      unit_type: input.unitType?.trim() || null,
      model_count: input.modelCount,
      points_total: input.pointsTotal ?? null,
      paint_status: paintStatus,
      image_url: imageUrl,
      notes: input.notes?.trim() || null,
      paint_status_public: input.paintStatusPublic === true,
      notes_public: input.notesPublic === true,
      model_count_public: input.modelCountPublic === true,
    }).eq("id", id).eq("user_id", user.id)
    if (error) return { success: false, error: error.message }
    return { success: true }
  }

  const { error } = await supabase.from("mini_army_units").update({
    model_count: input.modelCount,
    points_total: input.pointsTotal ?? null,
    paint_status: paintStatus,
    custom_name: name,
    is_warlord: input.isWarlord === true,
    custom_image_url: imageUrl,
    notes: input.notes?.trim() || null,
    paint_status_public: input.paintStatusPublic === true,
    notes_public: input.notesPublic === true,
    model_count_public: input.modelCountPublic === true,
  }).eq("id", id).eq("user_id", user.id).eq("owned", true)
  if (error) return { success: false, error: error.message }
  return { success: true }
}


export async function removeUserMiniatureFromCollection(id: string, kind: "catalog" | "custom"): Promise<{ success: boolean; error?: string }> {
  if (!id) return { success: false, error: "Miniature ID is required" }
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return { success: false, error: "Not authenticated" }

  const table = kind === "catalog" ? "mini_army_units" : "user_miniatures"
  let query = supabase.from(table).delete().eq("id", id).eq("user_id", user.id)
  if (kind === "catalog") query = query.eq("owned", true)
  const { error } = await query
  if (error) return { success: false, error: error.message }
  return { success: true }
}
