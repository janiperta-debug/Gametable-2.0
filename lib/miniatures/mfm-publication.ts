import { buildMiniatureCostOption } from "./cost-import"
import type { MiniUnitCostOptionInput } from "./cost-types"
import type { Mfm11eSourceImportPreview } from "./mfm-source-import"

/**
 * Creates a deterministic, write-free publication payload from a fully
 * reconciled MFM preview and reviewed canonical unit IDs.
 *
 * The caller must pass the edition-specific 11e unit ID map produced by the
 * separately reviewed catalogue publication step. This function never creates
 * catalog rows, writes to Supabase, or publishes partial/ambiguous imports.
 */
export function buildMfm11eCostPublicationBatch(args: {
  preview: Mfm11eSourceImportPreview
  unitIdByIdentityKey: Record<string, string>
  sourceName: string
  sourceUrl: string
  sourceUpdatedAt: string
}): {
  edition: string
  sourceVersion: string
  sourceUpdatedAt: string
  costOptions: MiniUnitCostOptionInput[]
} {
  const { preview } = args
  if (!preview.costs.editionCompatible || preview.costs.publicationBlockedReason) {
    throw new Error("Cannot publish MFM costs when source and catalogue editions differ")
  }
  if (preview.costs.unmatchedCount > 0 || preview.costs.ambiguousCount > 0) {
    throw new Error(
      `Cannot publish incomplete MFM reconciliation: ${preview.costs.unmatchedCount} unmatched, ${preview.costs.ambiguousCount} ambiguous rows`,
    )
  }
  if (!preview.costs.sourceVersion) throw new Error("MFM source version is missing")
  if (!args.sourceName.trim() || !args.sourceUrl.trim() || !args.sourceUpdatedAt.trim()) {
    throw new Error("MFM publication source metadata is incomplete")
  }

  const costOptions = preview.costs.matches.map((match) => {
    if (match.status !== "matched") {
      throw new Error("MFM publication batch contains a non-matched source row")
    }
    const identityKey = match.unit.id
    const unitId = args.unitIdByIdentityKey[identityKey]
    if (!unitId?.trim()) {
      throw new Error(`Missing reviewed catalogue unit ID for MFM identity: ${identityKey}`)
    }
    return buildMiniatureCostOption(
      { ...match, unit: { ...match.unit, id: unitId } },
      {
        edition: preview.costs.sourceEdition,
        sourceName: args.sourceName,
        sourceUrl: args.sourceUrl,
        sourceVersion: preview.costs.sourceVersion,
        sourceUpdatedAt: args.sourceUpdatedAt,
      },
    )
  })

  const optionKeys = new Set<string>()
  for (const option of costOptions) {
    const identity = `${option.unitId}:${option.optionKey}`
    if (optionKeys.has(identity)) throw new Error(`Duplicate MFM cost option identity: ${identity}`)
    optionKeys.add(identity)
  }

  return {
    edition: preview.costs.sourceEdition,
    sourceVersion: preview.costs.sourceVersion,
    sourceUpdatedAt: args.sourceUpdatedAt,
    costOptions,
  }
}
