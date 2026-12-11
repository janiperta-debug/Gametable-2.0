export interface Bsdata11eUnitCandidate {
  sourceCatalogueId: string | null
  sourceEntryId: string
  sourceCatalogueName: string
  factionName: string
  sourceFileName: string
  entryName: string
  entryType: string
  profileNames: string[]
  unitProfileNames: string[]
  categoryNames: string[]
  hidden: boolean
  sourcePath: string
}

type JsonRecord = Record<string, unknown>

function isRecord(value: unknown): value is JsonRecord {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

function asArray(value: unknown): unknown[] {
  return Array.isArray(value) ? value : []
}

function nonEmptyString(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value.trim() : null
}

function collectRecordsWithTypeName(value: unknown): JsonRecord[] {
  if (Array.isArray(value)) return value.flatMap(collectRecordsWithTypeName)
  if (!isRecord(value)) return []
  const own = typeof value.typeName === "string" ? [value] : []
  return own.concat(...Object.values(value).map(collectRecordsWithTypeName))
}

/**
 * Conservative reader for BSData's 11th Edition JSON catalogue format.
 * This is intentionally separate from the XML BattleScribe .cat reader used
 * by older editions. It extracts candidates only; it does not publish data.
 */
export function parseBsdata11eCatalogueJson(
  input: string,
  sourceFileName: string,
): Bsdata11eUnitCandidate[] {
  let document: unknown
  try {
    document = JSON.parse(input)
  } catch {
    throw new Error("Invalid BSData 11e catalogue JSON")
  }
  if (!isRecord(document) || !isRecord(document.catalogue)) {
    throw new Error("BSData 11e document must contain a catalogue object")
  }

  const catalogue = document.catalogue
  const catalogueId = nonEmptyString(catalogue.id)
  const catalogueName = nonEmptyString(catalogue.name)
  if (!catalogueName) throw new Error("BSData 11e catalogue is missing its name")

  const candidates: Bsdata11eUnitCandidate[] = []
  const seenObjects = new Set<JsonRecord>()
  const seenIds = new Set<string>()

  const visit = (value: unknown, path: string, parentIsCandidate: boolean): void => {
    if (Array.isArray(value)) {
      value.forEach((item, index) => visit(item, `${path}[${index}]`, parentIsCandidate))
      return
    }
    if (!isRecord(value) || seenObjects.has(value)) return
    seenObjects.add(value)

    const entryType = nonEmptyString(value.type)
    const entryName = nonEmptyString(value.name)
    const entryId = nonEmptyString(value.id)
    const localProfiles = collectRecordsWithTypeName(value.profiles)
    const profileNames = localProfiles
      .map((profile) => nonEmptyString(profile.name))
      .filter((name): name is string => name !== null)
    const unitProfileNames = localProfiles
      .filter((profile) => nonEmptyString(profile.typeName)?.toLowerCase() === "unit")
      .map((profile) => nonEmptyString(profile.name))
      .filter((name): name is string => name !== null)

    const isUnitEntry = (entryType === "unit" || entryType === "model")
      && Boolean(entryName)
      && unitProfileNames.length > 0
      && !parentIsCandidate

    if (isUnitEntry && entryId && !seenIds.has(entryId)) {
      seenIds.add(entryId)
      const categoryNames = asArray(value.categoryLinks)
        .filter(isRecord)
        .map((category) => nonEmptyString(category.name))
        .filter((name): name is string => name !== null)

      candidates.push({
        sourceCatalogueId: catalogueId,
        sourceEntryId: entryId,
        sourceCatalogueName: catalogueName,
        factionName: catalogueName,
        sourceFileName,
        entryName,
        entryType: entryType!,
        profileNames: [...new Set(profileNames)],
        unitProfileNames: [...new Set(unitProfileNames)],
        categoryNames: [...new Set(categoryNames)],
        hidden: value.hidden === true,
        sourcePath: path,
      })
    }

    const nextParentIsCandidate = parentIsCandidate || isUnitEntry
    for (const [key, child] of Object.entries(value)) {
      if (key === "profiles" || key === "costs" || key === "constraints"
        || key === "categoryLinks" || key === "infoLinks" || key === "entryLinks") continue
      visit(child, `${path}.${key}`, nextParentIsCandidate)
    }
  }

  // BSData's JSON tree can place entries in multiple containers. Traverse the
  // catalogue root once, but never promote a nested sub-model as a top-level unit.
  visit(catalogue, "catalogue", false)

  if (candidates.length === 0) {
    throw new Error(`No explicit Unit-profile selection entries found in ${sourceFileName}`)
  }
  return candidates
}
