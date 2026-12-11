import { NextResponse } from "next/server"
import { createClient } from "@/lib/supabase/server"
import type { MiniatureSearchResult } from "../search/route"

export interface MiniatureDetails extends MiniatureSearchResult {
  description?: string
  keywords?: string[]
  abilities?: string[]
  wargear?: string[]
  stats?: {
    movement?: string
    toughness?: number
    save?: string
    wounds?: number
    leadership?: number
    objectiveControl?: number
  }
}

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url)
  const catalogId = searchParams.get("catalogId") || searchParams.get("id")

  if (!catalogId) {
    return NextResponse.json({ error: "Missing catalogId parameter" }, { status: 400 })
  }

  const supabase = await createClient()
  const { data: unit, error } = await supabase
    .from("mini_units")
    .select(`
      id,
      name,
      unit_type,
      base_points,
      model_count_min,
      model_count_max,
      datasheet,
      faction:mini_factions!inner (
        id,
        name,
        system:mini_systems!inner (
          id,
          name,
          code,
          edition
        )
      )
    `)
    .eq("id", catalogId)
    .maybeSingle()

  if (error || !unit) {
    return NextResponse.json({ error: "Miniature catalog detail not found" }, { status: 404 })
  }

  const { data: costOptions, error: costOptionsError } = await supabase
    .from("mini_unit_cost_options")
    .select("edition, cost_type, cost_value, option_key, model_count_min, model_count_max, source_version, is_current")
    .eq("unit_id", unit.id)
    .eq("cost_type", "points")
    .eq("is_current", true)
    .contains("selection_rules", { costCategory: "unit" })

  if (costOptionsError) {
    console.error("Miniature detail cost options lookup unavailable:", costOptionsError.message)
  }

  const currentPointOptions = (costOptions ?? []).filter((option) =>
    option.cost_type === "points" && option.is_current === true
  ).map((option) => ({
    edition: option.edition,
    costValue: option.cost_value,
    modelCountMin: option.model_count_min,
    modelCountMax: option.model_count_max,
    optionKey: option.option_key,
    sourceVersion: option.source_version,
  }))
  const distinctPointValues = [...new Set(currentPointOptions.map((option) => option.costValue))].sort((a, b) => a - b)
  const pointsLabel = distinctPointValues.length === 1
    ? `${distinctPointValues[0]} pts`
    : distinctPointValues.length > 1
      ? `${distinctPointValues[0]}–${distinctPointValues[distinctPointValues.length - 1]} pts`
      : undefined

  const faction = Array.isArray(unit.faction) ? unit.faction[0] : unit.faction
  const system = Array.isArray(faction?.system) ? faction.system[0] : faction?.system
  if (!faction || !system?.id) {
    return NextResponse.json({ error: "Miniature catalog detail not found" }, { status: 404 })
  }
  const datasheet = unit.datasheet && typeof unit.datasheet === "object" && !Array.isArray(unit.datasheet)
    ? unit.datasheet as Record<string, unknown>
    : {}
  const sourceId = typeof datasheet.wahapedia_id === "string" ? datasheet.wahapedia_id : undefined

  const details: MiniatureDetails = {
    catalogId: unit.id,
    name: unit.name,
    source: sourceId ? "wahapedia" : undefined,
    sourceId,
    systemId: system.id,
    systemCode: system.code || "unknown",
    systemName: system.name,
    edition: system.edition || undefined,
    factionId: faction?.id,
    factionName: faction?.name,
    unitType: unit.unit_type || undefined,
    basePoints: typeof unit.base_points === "number" && unit.base_points > 0 ? unit.base_points : undefined,
    costOptions: currentPointOptions,
    pointsLabel,
    modelCountMin: unit.model_count_min,
    modelCountMax: unit.model_count_max,
  }

  return NextResponse.json(details)
}
