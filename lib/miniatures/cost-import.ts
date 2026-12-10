import type { MiniUnitCostOptionInput, MiniUnitCostType } from "./cost-types"

export interface MiniatureCostSourceRow {
  factionName: string
  unitName: string
  optionKey: string
  costType: MiniUnitCostType
  costValue: number
  costUnit: string
  modelCountMin?: number | null
  modelCountMax?: number | null
  selectionRules?: Record<string, unknown>
}

export interface MiniatureCatalogMatchTarget {
  id: string
  name: string
  factionName: string
}

export type MiniatureCostMatch =
  | { status: "matched"; source: MiniatureCostSourceRow; unit: MiniatureCatalogMatchTarget }
  | { status: "unmatched"; source: MiniatureCostSourceRow }
  | { status: "ambiguous"; source: MiniatureCostSourceRow; candidates: MiniatureCatalogMatchTarget[] }

export interface MiniatureCostImportMetadata {
  edition: string
  sourceName: string
  sourceUrl: string
  sourceVersion: string
  sourceUpdatedAt?: string | null
}

export function normalizeMiniatureSourceName(value: string): string {
  return value
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLocaleLowerCase("en")
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .replace(/\s+/g, " ")
}

/**
 * Matches source names only by normalized exact faction + unit identity.
 * No fuzzy matching is performed: unmatched and ambiguous rows are returned for review.
 */
export function matchMiniatureCostRows(
  rows: MiniatureCostSourceRow[],
  catalog: MiniatureCatalogMatchTarget[],
): MiniatureCostMatch[] {
  return rows.map((source): MiniatureCostMatch => {
    const factionKey = normalizeMiniatureSourceName(source.factionName)
    const unitKey = normalizeMiniatureSourceName(source.unitName)
    const candidates = catalog.filter((unit) =>
      normalizeMiniatureSourceName(unit.factionName) === factionKey &&
      normalizeMiniatureSourceName(unit.name) === unitKey,
    )

    if (candidates.length === 1) return { status: "matched", source, unit: candidates[0] }
    if (candidates.length === 0) return { status: "unmatched", source }
    return { status: "ambiguous", source, candidates }
  })
}

export function buildMiniatureCostOption(
  match: Extract<MiniatureCostMatch, { status: "matched" }>,
  metadata: MiniatureCostImportMetadata,
): MiniUnitCostOptionInput {
  const { source, unit } = match
  if (!Number.isInteger(source.costValue) || source.costValue < 0) {
    throw new Error(`Invalid cost value for ${source.factionName} / ${source.unitName}`)
  }
  if (!source.optionKey.trim()) {
    throw new Error(`Missing option key for ${source.factionName} / ${source.unitName}`)
  }

  return {
    unitId: unit.id,
    edition: metadata.edition,
    costType: source.costType,
    costValue: source.costValue,
    costUnit: source.costUnit,
    optionKey: source.optionKey,
    modelCountMin: source.modelCountMin ?? null,
    modelCountMax: source.modelCountMax ?? null,
    selectionRules: source.selectionRules ?? {},
    sourceName: metadata.sourceName,
    sourceUrl: metadata.sourceUrl,
    sourceVersion: metadata.sourceVersion,
    sourceUpdatedAt: metadata.sourceUpdatedAt ?? null,
  }
}
