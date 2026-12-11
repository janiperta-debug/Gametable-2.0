import {
  buildMfmCatalogImportCandidate,
  type MfmCatalogFactionCandidate,
} from "./mfm-catalog"

export interface MfmCatalogImportPreviewInput {
  sourceEdition: string
  targetEdition: string
  sourceName: string
  sourceUrl: string
  factionSnapshots: unknown[]
}

export interface MfmCatalogImportPreview {
  sourceEdition: string
  targetEdition: string
  editionCompatible: boolean
  publicationBlockedReason: "edition_mismatch" | null
  sourceName: string
  sourceUrl: string
  sourceVersion: string
  sourceUpdatedAt: string
  factionCount: number
  unitCount: number
  detachmentCount: number
  enhancementCount: number
  factions: MfmCatalogFactionCandidate[]
}

/** Builds an edition-gated, read-only candidate for an initial catalogue import. */
export function buildMfmCatalogImportPreview(
  input: MfmCatalogImportPreviewInput,
): MfmCatalogImportPreview {
  if (!input.sourceName.trim() || !input.sourceUrl.trim()) {
    throw new Error("MFM catalog source name and URL are required")
  }
  const factions = buildMfmCatalogImportCandidate(input.factionSnapshots, input.sourceEdition)
  const first = factions[0]
  const editionCompatible = input.sourceEdition.trim() === input.targetEdition.trim()

  return {
    sourceEdition: input.sourceEdition,
    targetEdition: input.targetEdition,
    editionCompatible,
    publicationBlockedReason: editionCompatible ? null : "edition_mismatch",
    sourceName: input.sourceName,
    sourceUrl: input.sourceUrl,
    sourceVersion: first.sourceVersion,
    sourceUpdatedAt: first.sourceUpdatedAt,
    factionCount: factions.length,
    unitCount: factions.reduce((total, faction) => total + faction.units.length, 0),
    detachmentCount: factions.reduce((total, faction) => total + faction.detachments.length, 0),
    enhancementCount: factions.reduce((total, faction) => total + faction.enhancements.length, 0),
    factions,
  }
}
