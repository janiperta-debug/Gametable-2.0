import {
  matchMiniatureCostRows,
  type MiniatureCatalogMatchTarget,
  type MiniatureCostMatch,
} from "./cost-import"
import { parseMfmYamlFaction, type MfmYamlCostRow } from "./mfm-yaml"

export interface MfmImportPreviewInput {
  sourceEdition: string
  catalogEdition: string
  sourceName: string
  sourceUrl: string
  sourceVersion: string
  sourceUpdatedAt: string
  factionSnapshots: unknown[]
  catalogUnits: MiniatureCatalogMatchTarget[]
}

export interface MfmImportPreview {
  sourceEdition: string
  catalogEdition: string
  editionCompatible: boolean
  publicationBlockedReason: "edition_mismatch" | null
  sourceVersion: string | null
  sourceUpdatedAt: string | null
  factionCount: number
  sourceCostRowCount: number
  matchedCount: number
  unmatchedCount: number
  ambiguousCount: number
  unitCostCount: number
  wargearCostCount: number
  matches: MiniatureCostMatch[]
  unmatchedRows: MfmYamlCostRow[]
  ambiguousRows: Array<{ source: MfmYamlCostRow; candidates: MiniatureCatalogMatchTarget[] }>
}

/**
 * Builds a read-only candidate report. An edition mismatch blocks publication
 * even if names happen to match; 11th Edition points must never be attached to
 * the existing 10th Edition catalogue.
 */
export function buildMfmImportPreview(input: MfmImportPreviewInput): MfmImportPreview {
  const parsed = input.factionSnapshots.map(parseMfmYamlFaction)
  if (!input.sourceVersion.trim() || !input.sourceUpdatedAt.trim()) {
    throw new Error("Pinned MFM release version and date are required")
  }

  const rows = parsed.flatMap((faction) => faction.rows)
  const matches = matchMiniatureCostRows(rows, input.catalogUnits)
  const unmatchedRows = matches
    .filter((match): match is Extract<MiniatureCostMatch, { status: "unmatched" }> => match.status === "unmatched")
    .map((match) => match.source as MfmYamlCostRow)
  const ambiguousRows = matches
    .filter((match): match is Extract<MiniatureCostMatch, { status: "ambiguous" }> => match.status === "ambiguous")
    .map((match) => ({ source: match.source as MfmYamlCostRow, candidates: match.candidates }))

  const editionCompatible = input.sourceEdition.trim() === input.catalogEdition.trim()
  return {
    sourceEdition: input.sourceEdition,
    catalogEdition: input.catalogEdition,
    editionCompatible,
    publicationBlockedReason: editionCompatible ? null : "edition_mismatch",
    sourceVersion: input.sourceVersion,
    sourceUpdatedAt: input.sourceUpdatedAt,
    factionCount: parsed.length,
    sourceCostRowCount: rows.length,
    matchedCount: matches.filter((match) => match.status === "matched").length,
    unmatchedCount: unmatchedRows.length,
    ambiguousCount: ambiguousRows.length,
    unitCostCount: rows.filter((row) => row.selectionRules?.costCategory === "unit").length,
    wargearCostCount: rows.filter((row) => row.selectionRules?.costCategory === "wargear").length,
    matches,
    unmatchedRows,
    ambiguousRows,
  }
}
