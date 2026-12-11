import { readFile, readdir } from "node:fs/promises"
import { resolve } from "node:path"
import { decodeMfmYamlSnapshot } from "../../lib/miniatures/mfm-yaml-decode"
import {
  buildMfm11eSourceImportPreview,
  MFM_11E_EXPECTED_FACTION_SLUGS,
} from "../../lib/miniatures/mfm-source-import"

const root = resolve(process.cwd(), "data/miniatures/wh40k/mfm/v1.6")
const entries = await readdir(root, { withFileTypes: true })
const files = await Promise.all(
  entries
    .filter((entry) => entry.isFile() && (entry.name.toLowerCase().endsWith(".yaml") || entry.name.toLowerCase().endsWith(".yml")) && entry.name !== "meta.yaml")
    .sort((a, b) => a.name.localeCompare(b.name))
    .map(async (entry) => ({
      fileName: entry.name,
      content: await readFile(resolve(root, entry.name), "utf8"),
    })),
)

const meta = decodeMfmYamlSnapshot(await readFile(resolve(root, "meta.yaml"), "utf8"))
if (typeof meta !== "object" || meta === null || Array.isArray(meta)) {
  throw new Error("MFM meta.yaml must contain a mapping")
}
const metadata = meta as Record<string, unknown>
if (typeof metadata.version !== "string" || typeof metadata.lastUpdated !== "string") {
  throw new Error("MFM meta.yaml must declare version and lastUpdated")
}
const expected = new Set<string>(MFM_11E_EXPECTED_FACTION_SLUGS)
const actual = new Set(files.map((file) => file.fileName.slice(0, file.fileName.lastIndexOf("."))))
const missing = [...expected].filter((slug) => !actual.has(slug))
const unexpected = [...actual].filter((slug) => !expected.has(slug))
if (missing.length || unexpected || actual.size !== files.length) {
  throw new Error(JSON.stringify({ missing, unexpected, duplicateFileNames: actual.size !== files.length }))
}

const preview = buildMfm11eSourceImportPreview(
  files,
  "11th Edition",
  "6eed7b100ae508c1faa76a42bf7b55ecabb59107",
  metadata.version,
  String(metadata.lastUpdated),
)

const report = {
  source: {
    version: metadata.version,
    updatedAt: String(metadata.lastUpdated),
    commit: "6eed7b100ae508c1faa76a42bf7b55ecabb59107",
  },
  factionFiles: files.length,
  catalog: {
    factionCount: preview.catalog.factionCount,
    unitEntryCount: preview.catalog.unitCount,
    detachmentCount: preview.catalog.detachmentCount,
    enhancementCount: preview.catalog.enhancementCount,
    editionCompatible: preview.catalog.editionCompatible,
  },
  costPreview: {
    sourceCostRowCount: preview.costs.sourceCostRowCount,
    matchedCount: preview.costs.matchedCount,
    unmatchedCount: preview.costs.unmatchedCount,
    ambiguousCount: preview.costs.ambiguousCount,
    unitCostCount: preview.costs.unitCostCount,
    wargearCostCount: preview.costs.wargearCostCount,
    editionCompatible: preview.costs.editionCompatible,
  },
  importantLimit: "Cost matches here are only against MFM-derived candidate identities. They do not prove reconciliation to BSData or the live GameTable catalogue.",
}

process.stdout.write(`${JSON.stringify(report, null, 2)}\\n`)
