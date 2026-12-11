import { readFile, readdir } from "node:fs/promises"
import { resolve } from "node:path"
import { createClient } from "@supabase/supabase-js"
import { decodeMfmYamlSnapshot } from "../../lib/miniatures/mfm-yaml-decode"
import { buildMfm11eSourceImportPreview } from "../../lib/miniatures/mfm-source-import"
import { buildMfm11eCostPublicationBatch } from "../../lib/miniatures/mfm-publication"
import { MFM_INTERIM_SOURCE } from "../../lib/miniatures/mfm-source"

async function main() {
  
  const supabaseUrl = process.env.SUPABASE_URL
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY
  if (!supabaseUrl || !serviceRoleKey) {
    throw new Error("Missing SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY GitHub Actions secrets")
  }
  const expectedProjectRef = "vbjyuilimxmnwcswlxvu"
  if (!supabaseUrl.includes(`${expectedProjectRef}.supabase.co`)) {
    throw new Error(`Refusing import: SUPABASE_URL is not the expected GameTable project (${expectedProjectRef})`)
  }
  const supabase = createClient(supabaseUrl, serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  })
  
  const root = resolve(process.cwd(), "data/miniatures/wh40k/mfm/v1.6")
  const entries = await readdir(root, { withFileTypes: true })
  const files = await Promise.all(entries
    .filter((entry) => entry.isFile()
      && (entry.name.toLowerCase().endsWith(".yaml") || entry.name.toLowerCase().endsWith(".yml"))
      && entry.name !== "meta.yaml")
    .sort((a, b) => a.name.localeCompare(b.name))
    .map(async (entry) => ({
      fileName: entry.name,
      content: await readFile(resolve(root, entry.name), "utf8"),
    })))
  
  const meta = decodeMfmYamlSnapshot(await readFile(resolve(root, "meta.yaml"), "utf8"))
  if (!meta || typeof meta !== "object" || Array.isArray(meta)) throw new Error("Invalid MFM meta.yaml")
  const metadata = meta as Record<string, unknown>
  if (metadata.version !== MFM_INTERIM_SOURCE.sourceVersion
    || String(metadata.lastUpdated) !== MFM_INTERIM_SOURCE.sourceUpdatedAt) {
    throw new Error("Vendored MFM metadata does not match the pinned source version/date")
  }
  
  const preview = buildMfm11eSourceImportPreview(
    files,
    "11th Edition",
    MFM_INTERIM_SOURCE.sourceCommit,
    MFM_INTERIM_SOURCE.sourceVersion,
    MFM_INTERIM_SOURCE.sourceUpdatedAt,
  )
  if (!preview.catalog.editionCompatible || !preview.costs.editionCompatible) {
    throw new Error("MFM source edition does not match the wh40k-11e catalogue")
  }
  if (preview.costs.unmatchedCount || preview.costs.ambiguousCount) {
    throw new Error(`Refusing incomplete MFM cost preview: ${preview.costs.unmatchedCount} unmatched, ${preview.costs.ambiguousCount} ambiguous`)
  }
  
  const { data: factions, error: factionError } = await supabase
    .from("mini_factions")
    .select("id,name,system_id")
    .eq("system_id", "wh40k-11e")
  if (factionError) throw factionError
  const factionByName = new Map((factions ?? []).map((f) => [f.name, f]))
  const missingFactions = preview.catalog.factions.filter((f) => !factionByName.has(f.name))
  if (missingFactions.length) {
    throw new Error(`Missing seeded 11e factions: ${missingFactions.map((f) => f.name).join(", ")}`)
  }
  
  const unitIdByIdentityKey: Record<string, string> = {}
  let insertedUnits = 0
  let existingUnits = 0
  for (const factionCandidate of preview.catalog.factions) {
    const faction = factionByName.get(factionCandidate.name)!
    const { data: existing, error } = await supabase
      .from("mini_units")
      .select("id,name")
      .eq("faction_id", faction.id)
    if (error) throw error
    const byName = new Map((existing ?? []).map((u) => [u.name, u.id]))
    const missing = factionCandidate.units.filter((u) => !byName.has(u.name))
    const duplicateNames = factionCandidate.units.filter((u, i, all) =>
      all.findIndex((other) => other.name === u.name) !== i)
    if (duplicateNames.length) {
      throw new Error(`Duplicate MFM unit names in ${faction.name}: ${[...new Set(duplicateNames.map((u) => u.name))].join(", ")}`)
    }
    for (let offset = 0; offset < missing.length; offset += 100) {
      const batch = missing.slice(offset, offset + 100).map((unit) => ({
        faction_id: faction.id,
        name: unit.name,
        unit_type: null,
        base_points: null,
        model_count_min: null,
        model_count_max: null,
        datasheet: null,
        keywords: null,
        is_battleline: null,
        image_url: null,
        image_source_url: null,
      }))
      const { data: inserted, error: insertError } = await supabase
        .from("mini_units")
        .insert(batch)
        .select("id,name")
      if (insertError) throw insertError
      for (const unit of inserted ?? []) byName.set(unit.name, unit.id)
      insertedUnits += inserted?.length ?? 0
    }
    existingUnits += factionCandidate.units.length - missing.length
    for (const unit of factionCandidate.units) {
      const id = byName.get(unit.name)
      if (!id) throw new Error(`Could not resolve inserted unit ID: ${faction.name} / ${unit.name}`)
      unitIdByIdentityKey[unit.identityKey] = id
    }
  }
  
  const publication = buildMfm11eCostPublicationBatch({
    preview,
    unitIdByIdentityKey,
    sourceName: MFM_INTERIM_SOURCE.sourceName,
    sourceUrl: MFM_INTERIM_SOURCE.repository,
    sourceUpdatedAt: MFM_INTERIM_SOURCE.sourceUpdatedAt,
  })
  let insertedCosts = 0
  let existingCosts = 0
  for (let offset = 0; offset < publication.costOptions.length; offset += 75) {
    const batch = publication.costOptions.slice(offset, offset + 75)
    const unitIds = [...new Set(batch.map((row) => row.unitId))]
    const { data: existing, error } = await supabase
      .from("mini_unit_cost_options")
      .select("unit_id,option_key")
      .in("unit_id", unitIds)
      .eq("edition", publication.edition)
      .eq("source_name", MFM_INTERIM_SOURCE.sourceName)
      .eq("source_version", publication.sourceVersion)
    if (error) throw error
    const existingKeys = new Set((existing ?? []).map((row) => `${row.unit_id}:${row.option_key}`))
    const missing = batch.filter((row) => !existingKeys.has(`${row.unitId}:${row.optionKey}`))
    if (missing.length) {
      const rows = missing.map((row) => ({
        unit_id: row.unitId,
        edition: row.edition,
        cost_type: row.costType,
        cost_value: row.costValue,
        cost_unit: row.costUnit,
        option_key: row.optionKey,
        model_count_min: row.modelCountMin,
        model_count_max: row.modelCountMax,
        selection_rules: row.selectionRules,
        source_name: row.sourceName,
        source_url: row.sourceUrl,
        source_version: row.sourceVersion,
        source_updated_at: row.sourceUpdatedAt,
        is_current: true,
      }))
      const { error: insertError } = await supabase.from("mini_unit_cost_options").insert(rows)
      if (insertError) throw insertError
      insertedCosts += rows.length
    }
    existingCosts += batch.length - missing.length
  }
  
  const report = {
    source: MFM_INTERIM_SOURCE,
    factions: preview.catalog.factionCount,
    factionScopedUnitEntries: preview.catalog.unitCount,
    insertedUnits,
    alreadyExistingUnits: existingUnits,
    costOptionCandidates: publication.costOptions.length,
    insertedCostOptions: insertedCosts,
    alreadyExistingCostOptions: existingCosts,
    unitPointRows: publication.costOptions.filter((row) => row.selectionRules.costCategory === "unit").length,
    wargearAddonRows: publication.costOptions.filter((row) => row.selectionRules.costCategory === "wargear_addon").length,
    wargearRows: publication.costOptions.filter((row) => row.selectionRules.costCategory === "wargear").length,
    note: "This is the pinned MFM v1.6 snapshot, not the 2026-12-09 official update. Units are faction-scoped MFM identities; no unsupported BSData datasheet fields are inferred.",
  }
  process.stdout.write(`${JSON.stringify(report, null, 2)}\n`)
}

main().catch((error) => {
  console.error(error)
  process.exitCode = 1
})
