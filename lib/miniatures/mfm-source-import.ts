import { buildMfmImportPreview, type MfmImportPreview } from "./mfm-import-preview"
import {
  buildMfmCatalogImportPreview,
  type MfmCatalogImportPreview,
} from "./mfm-catalog-preview"
import { decodeMfmYamlSnapshot } from "./mfm-yaml-decode"

export const MFM_11E_EXPECTED_FACTION_SLUGS = [
  "adepta-sororitas",
  "adeptus-custodes",
  "adeptus-mechanicus",
  "aeldari",
  "astra-militarum",
  "black-templars",
  "blood-angels",
  "chaos-daemons",
  "chaos-knights",
  "chaos-space-marines",
  "chaos-titan-legions",
  "dark-angels",
  "death-guard",
  "deathwatch",
  "drukhari",
  "emperors-children",
  "genestealer-cults",
  "grey-knights",
  "imperial-agents",
  "imperial-knights",
  "leagues-of-votann",
  "necrons",
  "orks",
  "space-marines",
  "space-wolves",
  "tau-empire",
  "thousand-sons",
  "titan-legions",
  "tyranids",
  "world-eaters",
] as const

export interface MfmFactionYamlFile {
  fileName: string
  content: string
}

export interface Mfm11eSourceImportPreview {
  sourceCommit: string
  sourceVersion: string
  sourceUpdatedAt: string
  factionSlugs: string[]
  catalog: MfmCatalogImportPreview
  costs: MfmImportPreview
}

/**
 * End-to-end, read-only import preview for a complete pinned MFM faction set.
 * The caller supplies downloaded YAML text; this function decodes, validates,
 * builds the 11e catalog candidate and matches costs only against that candidate.
 */
export function buildMfm11eSourceImportPreview(
  files: MfmFactionYamlFile[],
  catalogEdition: string,
  sourceCommit: string,
  sourceVersion: string,
  sourceUpdatedAt: string,
): Mfm11eSourceImportPreview {
  if (!sourceCommit.trim()) throw new Error("Pinned MFM source commit is required")
  if (!sourceVersion.trim() || !sourceUpdatedAt.trim()) {
    throw new Error("Pinned MFM release version and date are required")
  }

  const fileSlugs = files.map((file) => file.fileName.replace(/\\.ya?ml$/i, ""))
  const expected = new Set<string>(MFM_11E_EXPECTED_FACTION_SLUGS)
  const supplied = new Set(fileSlugs)
  const missing = [...expected].filter((slug) => !supplied.has(slug))
  const unexpected = [...supplied].filter((slug) => !expected.has(slug))
  if (missing.length || unexpected.length || supplied.size !== files.length) {
    throw new Error([
      ...(missing.length ? [`Missing MFM faction files: ${missing.join(", ")}`] : []),
      ...(unexpected.length ? [`Unexpected MFM faction files: ${unexpected.join(", ")}`] : []),
      ...(supplied.size !== files.length ? ["Duplicate MFM faction file names"] : []),
    ].join("; "))
  }

  const snapshots = files.map((file, index) => {
    const snapshot = decodeMfmYamlSnapshot(file.content)
    if (typeof snapshot !== "object" || snapshot === null || Array.isArray(snapshot)) {
      throw new Error(`Invalid faction snapshot for ${fileSlugs[index]}`)
    }
    const slug = (snapshot as Record<string, unknown>).slug
    if (slug !== fileSlugs[index]) {
      throw new Error(`MFM faction filename/slug mismatch: ${fileSlugs[index]} / ${String(slug)}`)
    }
    return snapshot
  })
  const catalog = buildMfmCatalogImportPreview({
    sourceEdition: "11th Edition",
    targetEdition: catalogEdition,
    sourceName: "Community MFM scraper",
    sourceUrl: "https://github.com/richardsolomou/wh40k-11e-mfm",
    factionSnapshots: snapshots,
  })

  const candidateUnits = catalog.factions.flatMap((faction) =>
    faction.units.map((unit) => ({
      id: unit.identityKey,
      name: unit.name,
      factionName: unit.factionName,
    })),
  )
  const costs = buildMfmImportPreview({
    sourceEdition: "11th Edition",
    catalogEdition,
    sourceName: "Community MFM scraper",
    sourceUrl: "https://github.com/richardsolomou/wh40k-11e-mfm",
    sourceVersion,
    sourceUpdatedAt,
    factionSnapshots: snapshots,
    catalogUnits: candidateUnits,
  })

  return {
    sourceCommit,
    sourceVersion,
    sourceUpdatedAt,
    factionSlugs: catalog.factions.map((faction) => faction.slug),
    catalog,
    costs,
  }
}
