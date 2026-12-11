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
    basePoints: unit.base_points,
    modelCountMin: unit.model_count_min,
    modelCountMax: unit.model_count_max,
    imageUrl: typeof unit.image_url === "string" ? unit.image_url : undefined,
    imageSourceUrl: typeof unit.image_source_url === "string" ? unit.image_source_url : undefined,
  }
}
