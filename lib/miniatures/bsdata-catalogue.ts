export interface BsdataUnitProfile {
  name: string
  typeName: string
  characteristics: Record<string, string>
}

export interface BsdataUnitCandidate {
  sourceCatalogueId: string | null
  sourceEntryId: string
  factionName: string
  entryName: string
  profileNames: string[]
  profiles: BsdataUnitProfile[]
  hidden: boolean
  sourcePath: string
}

type JsonRecord = Record<string, unknown>

function isRecord(value: unknown): value is JsonRecord {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

function readString(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value.trim() : null
}

function readArray(value: unknown): unknown[] {
  return Array.isArray(value) ? value : []
}

function readCharacteristics(value: unknown): Record<string, string> {
  const result: Record<string, string> = {}
  for (const raw of readArray(value)) {
    if (!isRecord(raw)) continue
    const name = readString(raw.name)
    const text = readString(raw.$text) ?? readString(raw.text)
    if (name && text !== null) result[name] = text
  }
  return result
}

function unitProfiles(value: unknown): BsdataUnitProfile[] {
  return readArray(value).flatMap((raw) => {
    if (!isRecord(raw) || readString(raw.typeName) !== "Unit") return []
    const name = readString(raw.name)
    if (!name) return []
    return [{
      name,
      typeName: "Unit",
      characteristics: readCharacteristics(raw.characteristics),
    }]
  })
}

/**
 * Parses a BSData BattleScribe JSON catalogue into conservative unit candidates.
 *
 * Only selection entries carrying an explicit profile with typeName "Unit"
 * are included. Nested option entries, weapon profiles, abilities and upgrades
 * are not promoted to units. This is a source candidate parser, not a publisher.
 */
export function parseBsdataCatalogueJson(input: string): BsdataUnitCandidate[] {
  let parsed: unknown
  try {
    parsed = JSON.parse(input)
  } catch {
    throw new Error("Invalid BSData catalogue JSON")
  }

  if (!isRecord(parsed) || !isRecord(parsed.catalogue)) {
    throw new Error("BSData JSON must contain a catalogue object")
  }

  const catalogue = parsed.catalogue
  const factionName = readString(catalogue.name)
  if (!factionName) throw new Error("BSData catalogue is missing its name")

  const catalogueId = readString(catalogue.id)
  const candidates: BsdataUnitCandidate[] = []
  const seenEntryIds = new Set<string>()

  const visit = (node: unknown, path: string): void => {
    if (!isRecord(node)) return

    const entryId = readString(node.id)
    const entryName = readString(node.name)
    const profiles = unitProfiles(node.profiles)

    if (entryId && entryName && profiles.length > 0 && !seenEntryIds.has(entryId)) {
      seenEntryIds.add(entryId)
      candidates.push({
        sourceCatalogueId: catalogueId,
        sourceEntryId: entryId,
        factionName,
        entryName,
        profileNames: [...new Set(profiles.map((profile) => profile.name))],
        profiles,
        hidden: node.hidden === true,
        sourcePath: path,
      })
    }

    for (const key of ["selectionEntries", "sharedSelectionEntries"]) {
      for (const [index, child] of readArray(node[key]).entries()) {
        visit(child, `${path}.${key}[${index}]`)
      }
    }
    for (const key of ["selectionEntryGroups", "sharedSelectionEntryGroups"]) {
      for (const [index, child] of readArray(node[key]).entries()) {
        visit(child, `${path}.${key}[${index}]`)
      }
    }
  }

  for (const key of ["selectionEntries", "sharedSelectionEntries"]) {
    for (const [index, entry] of readArray(catalogue[key]).entries()) {
      visit(entry, `catalogue.${key}[${index}]`)
    }
  }
  for (const key of ["selectionEntryGroups", "sharedSelectionEntryGroups"]) {
    for (const [index, group] of readArray(catalogue[key]).entries()) {
      visit(group, `catalogue.${key}[${index}]`)
    }
  }

  if (candidates.length === 0) {
    throw new Error(`No explicit Unit profiles found in BSData catalogue: ${factionName}`)
  }
  return candidates
}
