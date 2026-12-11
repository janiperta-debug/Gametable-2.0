import { normalizeMiniatureSourceName } from "./cost-import"

export interface BsdataUnitCandidate {\n  sourceCatalogueId: string | null\n  sourceEntryId: string\n  factionName: string\n  entryName: string\n}\n\nexport interface MfmUnitIdentity {
  factionSlug: string
  factionName: string
  name: string
  identityKey: string
}

export type BsdataMfmMatchStatus = "matched" | "unmatched" | "ambiguous" | "unmapped-faction"

export interface BsdataMfmMatchRow {
  sourceCatalogueId: string | null
  sourceEntryId: string
  sourceFactionName: string
  sourceUnitName: string
  normalizedUnitName: string
  targetFactionSlug: string | null
  status: BsdataMfmMatchStatus
  matchedMfmIdentityKey: string | null
  candidateMfmIdentityKeys: string[]
}

export interface BsdataMfmCrosswalkReport {
  rows: BsdataMfmMatchRow[]
  counts: Record<BsdataMfmMatchStatus, number>
  unmappedCatalogueFactions: string[]
}

/**
 * Exact-name crosswalk only. Catalogue faction names must be explicitly mapped
 * to MFM faction slugs by a reviewed alias table supplied by the caller.
 */
export function buildBsdataMfmCrosswalkReport(args: {
  bsdataUnits: BsdataUnitCandidate[]
  mfmUnits: MfmUnitIdentity[]
  catalogueFactionToMfmSlug: Record<string, string>
}): BsdataMfmCrosswalkReport {
  const mfmByIdentity = new Map<string, MfmUnitIdentity[]>()
  for (const unit of args.mfmUnits) {
    const key = `${unit.factionSlug}:${normalizeMiniatureSourceName(unit.name)}`
    const bucket = mfmByIdentity.get(key) ?? []
    bucket.push(unit)
    mfmByIdentity.set(key, bucket)
  }

  const rows = args.bsdataUnits.map((unit): BsdataMfmMatchRow => {
    const targetFactionSlug = args.catalogueFactionToMfmSlug[unit.factionName] ?? null
    const normalizedUnitName = normalizeMiniatureSourceName(unit.entryName)
    if (!targetFactionSlug) {
      return {
        sourceCatalogueId: unit.sourceCatalogueId,
        sourceEntryId: unit.sourceEntryId,
        sourceFactionName: unit.factionName,
        sourceUnitName: unit.entryName,
        normalizedUnitName,
        targetFactionSlug: null,
        status: "unmapped-faction",
        matchedMfmIdentityKey: null,
        candidateMfmIdentityKeys: [],
      }
    }

    const matches = mfmByIdentity.get(`${targetFactionSlug}:${normalizedUnitName}`) ?? []
    const status: BsdataMfmMatchStatus =
      matches.length === 1 ? "matched" : matches.length === 0 ? "unmatched" : "ambiguous"
    return {
      sourceCatalogueId: unit.sourceCatalogueId,
      sourceEntryId: unit.sourceEntryId,
      sourceFactionName: unit.factionName,
      sourceUnitName: unit.entryName,
      normalizedUnitName,
      targetFactionSlug,
      status,
      matchedMfmIdentityKey: status === "matched" ? matches[0].identityKey : null,
      candidateMfmIdentityKeys: matches.map((match) => match.identityKey),
    }
  })

  const counts: BsdataMfmCrosswalkReport["counts"] = {
    matched: 0,
    unmatched: 0,
    ambiguous: 0,
    "unmapped-faction": 0,
  }
  for (const row of rows) counts[row.status] += 1

  return {
    rows,
    counts,
    unmappedCatalogueFactions: [...new Set(
      rows.filter((row) => row.status === "unmapped-faction").map((row) => row.sourceFactionName),
    )].sort(),
  }
}
