export interface MiniatureCostOptionSummary {
  edition: string
  costValue: number
  modelCountMin: number | null
  modelCountMax: number | null
  optionKey: string
  sourceVersion: string
}

export interface MiniatureSearchResult {
  catalogId: string
  name: string
  source?: "wahapedia" | string
  sourceId?: string
  systemId: string
  systemCode: string
  systemName: string
  edition?: string
  factionId?: string
  factionName?: string
  unitType?: string
  basePoints?: number
  costOptions?: MiniatureCostOptionSummary[]
  pointsLabel?: string
  modelCountMin?: number
  modelCountMax?: number
  imageUrl?: string
  imageSourceUrl?: string
}

function asObject(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {}
}

export function mapMiniatureCatalogUnit(unit: Record<string, any>): MiniatureSearchResult | null {
  const faction = Array.isArray(unit.faction) ? unit.faction[0] : unit.faction
  const system = Array.isArray(faction?.system) ? faction.system[0] : faction?.system
  if (!unit.id || !unit.name || !system?.id) return null

  const datasheet = asObject(unit.datasheet)
  const rawCostOptions = Array.isArray(unit.cost_options) ? unit.cost_options : []
  const costOptions = rawCostOptions.flatMap((option: Record<string, unknown>) => {
    if (option.cost_type !== "points" || option.is_current !== true
      || typeof option.edition !== "string"
      || typeof option.cost_value !== "number"
      || typeof option.option_key !== "string"
      || typeof option.source_version !== "string") return []
    return [{
      edition: option.edition,
      costValue: option.cost_value,
      modelCountMin: typeof option.model_count_min === "number" ? option.model_count_min : null,
      modelCountMax: typeof option.model_count_max === "number" ? option.model_count_max : null,
      optionKey: option.option_key,
      sourceVersion: option.source_version,
    }]
  })
  const distinctPointValues = [...new Set(costOptions.map((option) => option.costValue))].sort((a, b) => a - b)
  const pointsLabel = distinctPointValues.length === 1
    ? `${distinctPointValues[0]} pts`
    : distinctPointValues.length > 1
      ? `${distinctPointValues[0]}–${distinctPointValues[distinctPointValues.length - 1]} pts`
      : undefined
  const sourceId = typeof datasheet.wahapedia_id === "string" ? datasheet.wahapedia_id : undefined

  return {
    catalogId: unit.id,
    name: unit.name,
    source: sourceId ? "wahapedia" : undefined,
    sourceId,
    systemId: system.id,
    systemCode: system.code || "unknown",
    systemName: system.name || "Unknown System",
    edition: system.edition || undefined,
    factionId: faction?.id,
    factionName: faction?.name,
    unitType: unit.unit_type || undefined,
    basePoints: typeof unit.base_points === "number" && unit.base_points > 0 ? unit.base_points : undefined,
    ...(costOptions.length ? { costOptions, pointsLabel } : {}),
    modelCountMin: unit.model_count_min,
    modelCountMax: unit.model_count_max,
    imageUrl: typeof unit.image_url === "string" ? unit.image_url : undefined,
    imageSourceUrl: typeof unit.image_source_url === "string" ? unit.image_source_url : undefined,
  }
}
