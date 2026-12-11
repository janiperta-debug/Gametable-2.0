import { normalizeMiniatureSourceName } from "./cost-import"

export interface MfmCatalogUnitCandidate {
  factionSlug: string
  factionName: string
  name: string
  identityKey: string
  edition: string
  unitType: null
  datasheet: null
  keywords: null
  legends: boolean
  leaderTo: string[]
  supportTo: string[]
}

export interface MfmCatalogEnhancementCandidate {
  factionSlug: string
  detachmentName: string
  name: string
  points: number
  supportTo: string[]
  isUpgrade: boolean
}

export interface MfmCatalogDetachmentCandidate {
  factionSlug: string
  factionName: string
  name: string
  detachmentPoints: number
  objectives: string[]
  uniqueTag: string | null
}

export interface MfmCatalogFactionCandidate {
  slug: string
  name: string
  parentFactionName: string | null
  edition: string
  sourceVersion: string
  sourceUpdatedAt: string
  units: MfmCatalogUnitCandidate[]
  detachments: MfmCatalogDetachmentCandidate[]
  enhancements: MfmCatalogEnhancementCandidate[]
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

function requiredString(record: Record<string, unknown>, key: string): string {
  const value = record[key]
  if (typeof value !== "string" || value.trim() === "") {
    throw new Error(`Invalid MFM catalog snapshot: ${key} must be a non-empty string`)
  }
  return value.trim()
}

function stringArray(value: unknown, field: string): string[] {
  if (value === undefined) return []
  if (!Array.isArray(value) || value.some((entry) => typeof entry !== "string" || !entry.trim())) {
    throw new Error(`Invalid MFM catalog snapshot: ${field} must be an array of non-empty strings`)
  }
  return value.map((entry) => (entry as string).trim())
}

function nonNegativeInteger(value: unknown, field: string): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0) {
    throw new Error(`Invalid MFM catalog snapshot: ${field} must be a non-negative integer`)
  }
  return value
}

/**
 * Produces a read-only, edition-scoped unit/faction catalogue candidate from
 * decoded MFM faction YAML. MFM supplies identity and army-building metadata,
 * not full datasheets: unit type, keywords and datasheet content intentionally
 * remain null rather than being inferred.
 */
export function buildMfmCatalogCandidate(
  snapshot: unknown,
  edition: string,
): MfmCatalogFactionCandidate {
  if (!isRecord(snapshot)) throw new Error("Invalid MFM catalog snapshot: expected an object")
  if (!edition.trim()) throw new Error("MFM catalog edition is required")

  const factionName = requiredString(snapshot, "name")
  const factionSlug = requiredString(snapshot, "slug")
  const sourceVersion = requiredString(snapshot, "version")
  const sourceUpdatedAt = requiredString(snapshot, "firstSeen")
  if (!Array.isArray(snapshot.units)) {
    throw new Error("Invalid MFM catalog snapshot: units must be an array")
  }

  const seenUnits = new Set<string>()
  const units: MfmCatalogUnitCandidate[] = snapshot.units.map((rawUnit, index) => {
    if (!isRecord(rawUnit)) throw new Error(`Invalid MFM unit at index ${index}`)
    const name = requiredString(rawUnit, "name")
    const identityKey = `${normalizeMiniatureSourceName(factionSlug)}:${normalizeMiniatureSourceName(name)}`
    if (seenUnits.has(identityKey)) {
      throw new Error(`Duplicate MFM unit identity in ${factionSlug}: ${name}`)
    }
    seenUnits.add(identityKey)

    return {
      factionSlug,
      factionName,
      name,
      identityKey,
      edition,
      unitType: null,
      datasheet: null,
      keywords: null,
      legends: rawUnit.legends === true,
      leaderTo: stringArray(rawUnit.leaderTo, `${name}.leaderTo`),
      supportTo: stringArray(rawUnit.supportTo, `${name}.supportTo`),
    }
  })

  const detachments: MfmCatalogDetachmentCandidate[] = []
  const enhancements: MfmCatalogEnhancementCandidate[] = []
  if (snapshot.detachments !== undefined && !Array.isArray(snapshot.detachments)) {
    throw new Error("Invalid MFM catalog snapshot: detachments must be an array")
  }

  for (const [index, rawDetachment] of (snapshot.detachments ?? []).entries()) {
    if (!isRecord(rawDetachment)) throw new Error(`Invalid MFM detachment at index ${index}`)
    const detachmentName = requiredString(rawDetachment, "name")
    detachments.push({
      factionSlug,
      factionName,
      name: detachmentName,
      detachmentPoints: nonNegativeInteger(rawDetachment.dp, `${detachmentName}.dp`),
      objectives: stringArray(rawDetachment.objectives, `${detachmentName}.objectives`),
      uniqueTag: typeof rawDetachment.unique === "string" ? rawDetachment.unique : null,
    })

    if (rawDetachment.enhancements !== undefined && !Array.isArray(rawDetachment.enhancements)) {
      throw new Error(`Invalid MFM enhancements for detachment: ${detachmentName}`)
    }
    for (const [enhancementIndex, rawEnhancement] of (rawDetachment.enhancements ?? []).entries()) {
      if (!isRecord(rawEnhancement)) {
        throw new Error(`Invalid enhancement ${enhancementIndex} in ${detachmentName}`)
      }
      const name = requiredString(rawEnhancement, "name")
      enhancements.push({
        factionSlug,
        detachmentName,
        name,
        points: nonNegativeInteger(rawEnhancement.points, `${detachmentName}.${name}.points`),
        supportTo: stringArray(rawEnhancement.supportTo, `${name}.supportTo`),
        isUpgrade: name.includes("(Upgrade)"),
      })
    }
  }

  return {
    slug: factionSlug,
    name: factionName,
    parentFactionName: typeof snapshot.parent === "string" && snapshot.parent.trim() ? snapshot.parent.trim() : null,
    edition,
    sourceVersion,
    sourceUpdatedAt,
    units,
    detachments,
    enhancements,
  }
}

/** Combines faction snapshots while rejecting mixed source versions/dates and duplicate faction slugs. */
export function buildMfmCatalogImportCandidate(
  snapshots: unknown[],
  edition: string,
): MfmCatalogFactionCandidate[] {
  if (snapshots.length === 0) throw new Error("At least one MFM faction snapshot is required")
  const candidates = snapshots.map((snapshot) => buildMfmCatalogCandidate(snapshot, edition))
  const versions = new Set(candidates.map((candidate) => candidate.sourceVersion))
  const dates = new Set(candidates.map((candidate) => candidate.sourceUpdatedAt))
  if (versions.size !== 1) throw new Error("MFM catalog import cannot mix source versions")
  if (dates.size !== 1) throw new Error("MFM catalog import cannot mix snapshot dates")

  const slugs = new Set<string>()
  for (const candidate of candidates) {
    if (slugs.has(candidate.slug)) throw new Error(`Duplicate MFM faction slug: ${candidate.slug}`)
    slugs.add(candidate.slug)
  }
  return candidates
}
