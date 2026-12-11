import { NextRequest, NextResponse } from "next/server"
import { createClient } from "@/lib/supabase/server"
import { createServiceClient } from "@/lib/supabase/service"
import { decodeMfmYamlSnapshot } from "@/lib/miniatures/mfm-yaml-decode"
import { buildMfm11eSourceImportPreview } from "@/lib/miniatures/mfm-source-import"
import { buildMfm11eCostPublicationBatch } from "@/lib/miniatures/mfm-publication"
import { MFM_INTERIM_SOURCE } from "@/lib/miniatures/mfm-source"

export const runtime = "nodejs"
export const maxDuration = 60

const EXPECTED_PROJECT_REF = "vbjyuilimxmnwcswlxvu"
const MAX_FILES = 31
const MAX_TOTAL_BYTES = 4 * 1024 * 1024

type UploadSnapshot = {
  files: { fileName: string; content: string }[]
  sourceCommit: string
  sourceVersion: string
  sourceUpdatedAt: string
}

async function authorizeAdmin() {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return { ok: false as const, status: 401, error: "Kirjaudu sisään." }
  const { data: profile, error } = await supabase
    .from("profiles")
    .select("role")
    .eq("id", user.id)
    .single()
  if (error || profile?.role !== "admin") {
    return { ok: false as const, status: 403, error: "Vain ylläpitäjä voi tuoda pisteaineistoja." }
  }
  return { ok: true as const, userId: user.id }
}

async function readUpload(request: NextRequest): Promise<UploadSnapshot> {
  const length = Number(request.headers.get("content-length") || 0)
  if (length > MAX_TOTAL_BYTES + 128 * 1024) throw new Error("Aineisto on liian suuri. Enimmäiskoko on 4 Mt.")
  const form = await request.formData()
  const sourceCommit = String(form.get("sourceCommit") || "").trim()
  if (!/^[a-f0-9]{40}$/i.test(sourceCommit)) {
    throw new Error("Anna lähdeaineiston 40-merkkinen Git commit -tunniste.")
  }
  const uploaded = form.getAll("snapshot").filter((entry): entry is File => entry instanceof File)
  if (uploaded.length !== MAX_FILES) {
    throw new Error(`Valitse kaikki 31 YAML-tiedostoa (30 faction-tiedostoa ja meta.yaml). Nyt valittuna: ${uploaded.length}.`)
  }
  let totalBytes = 0
  const files: { fileName: string; content: string }[] = []
  let meta: Record<string, unknown> | null = null
  const names = new Set<string>()
  for (const file of uploaded) {
    if (!/^[a-z0-9-]+\.ya?ml$/i.test(file.name)) throw new Error(`Virheellinen tiedostonimi: ${file.name}`)
    if (names.has(file.name.toLowerCase())) throw new Error(`Tiedosto on valittu kahdesti: ${file.name}`)
    names.add(file.name.toLowerCase())
    totalBytes += file.size
    if (totalBytes > MAX_TOTAL_BYTES) throw new Error("Aineiston kokonaiskoko ylittää 4 Mt.")
    const content = await file.text()
    if (file.name.toLowerCase() === "meta.yaml" || file.name.toLowerCase() === "meta.yml") {
      const decoded = decodeMfmYamlSnapshot(content)
      if (!decoded || typeof decoded !== "object" || Array.isArray(decoded)) throw new Error("meta.yaml ei sisällä kelvollisia metatietoja.")
      meta = decoded as Record<string, unknown>
    } else {
      files.push({ fileName: file.name, content })
    }
  }
  if (!meta) throw new Error("Aineistosta puuttuu meta.yaml.")
  const sourceVersion = String(meta.version || "").trim()
  const sourceUpdatedAt = String(meta.lastUpdated || "").slice(0, 10)
  if (!/^\d+\.\d+$/.test(sourceVersion) || !/^\d{4}-\d{2}-\d{2}$/.test(sourceUpdatedAt)) {
    throw new Error("meta.yaml-version tai lastUpdated-päivämäärä ei ole tuetussa muodossa.")
  }
  return { files, sourceCommit, sourceVersion, sourceUpdatedAt }
}

async function buildPreview(upload: UploadSnapshot) {
  const preview = buildMfm11eSourceImportPreview(
    upload.files,
    "11th Edition",
    upload.sourceCommit,
    upload.sourceVersion,
    upload.sourceUpdatedAt,
  )
  if (!preview.catalog.editionCompatible || !preview.costs.editionCompatible) {
    throw new Error("Aineiston edition ei vastaa Warhammer 40,000 11th Edition -katalogia.")
  }
  if (preview.costs.unmatchedCount || preview.costs.ambiguousCount) {
    throw new Error(`Tuonti estetty: ${preview.costs.unmatchedCount} yksikköä ei täsmää ja ${preview.costs.ambiguousCount} on epäselviä.`)
  }
  return preview
}

async function resolveFactions(service: ReturnType<typeof createServiceClient>, preview: Awaited<ReturnType<typeof buildPreview>>) {
  const { data: factions, error } = await service
    .from("mini_factions")
    .select("id,name,system_id")
    .eq("system_id", "wh40k-11e")
  if (error) throw error
  const factionByName = new Map((factions ?? []).map((faction) => [faction.name, faction]))
  const missing = preview.catalog.factions.filter((faction) => !factionByName.has(faction.name))
  if (missing.length) throw new Error(`Tietokannasta puuttuvat ryhmittymät: ${missing.map((item) => item.name).join(", ")}`)
  return factionByName
}

async function inspectExistingUnits(service: ReturnType<typeof createServiceClient>, preview: Awaited<ReturnType<typeof buildPreview>>) {
  const factionByName = await resolveFactions(service, preview)
  const unitIdByIdentityKey: Record<string, string> = {}
  let existingUnits = 0
  let newUnits = 0
  for (const factionCandidate of preview.catalog.factions) {
    const faction = factionByName.get(factionCandidate.name)!
    const { data, error } = await service.from("mini_units").select("id,name").eq("faction_id", faction.id)
    if (error) throw error
    const byName = new Map((data ?? []).map((unit) => [unit.name, unit.id]))
    const duplicateNames = factionCandidate.units.filter((unit, index, all) =>
      all.findIndex((other) => other.name === unit.name) !== index)
    if (duplicateNames.length) throw new Error(`Aineistossa on saman ryhmittymän sisällä päällekkäisiä yksikkönimiä: ${faction.name}`)
    for (const unit of factionCandidate.units) {
      const id = byName.get(unit.name)
      if (id) {
        unitIdByIdentityKey[unit.identityKey] = id
        existingUnits++
      } else {
        newUnits++
      }
    }
  }
  return { factionByName, unitIdByIdentityKey, existingUnits, newUnits }
}

async function publish(upload: UploadSnapshot, preview: Awaited<ReturnType<typeof buildPreview>>) {
  const service = createServiceClient()
  const inspected = await inspectExistingUnits(service, preview)
  let insertedUnits = 0
  for (const factionCandidate of preview.catalog.factions) {
    const faction = inspected.factionByName.get(factionCandidate.name)!
    const existing = new Set(
      Object.entries(inspected.unitIdByIdentityKey)
        .filter(([key]) => key.startsWith(`${factionCandidate.slug}:`))
        .map(([key]) => key.slice(factionCandidate.slug.length + 1)),
    )
    const missing = factionCandidate.units.filter((unit) => !existing.has(unit.name))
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
      const { data, error } = await service.from("mini_units").insert(batch).select("id,name")
      if (error) throw error
      for (const unit of data ?? []) {
        const candidate = factionCandidate.units.find((item) => item.name === unit.name)
        if (!candidate) throw new Error(`Tuotu yksikkö ei vastaa aineistoa: ${unit.name}`)
        inspected.unitIdByIdentityKey[candidate.identityKey] = unit.id
        insertedUnits++
      }
    }
  }

  const sourceUrl = `${MFM_INTERIM_SOURCE.repository}/tree/${upload.sourceCommit}`
  const publication = buildMfm11eCostPublicationBatch({
    preview,
    unitIdByIdentityKey: inspected.unitIdByIdentityKey,
    sourceName: MFM_INTERIM_SOURCE.sourceName,
    sourceUrl,
    sourceUpdatedAt: upload.sourceUpdatedAt,
  })

  let insertedCosts = 0
  let existingCosts = 0
  for (let offset = 0; offset < publication.costOptions.length; offset += 75) {
    const batch = publication.costOptions.slice(offset, offset + 75)
    const unitIds = [...new Set(batch.map((row) => row.unitId))]
    const { data: existing, error } = await service
      .from("mini_unit_cost_options")
      .select("unit_id,option_key")
      .in("unit_id", unitIds)
      .eq("edition", publication.edition)
      .eq("source_name", MFM_INTERIM_SOURCE.sourceName)
      .eq("source_version", publication.sourceVersion)
    if (error) throw error
    const existingKeys = new Set((existing ?? []).map((row) => `${row.unit_id}:${row.option_key}`))
    const missing = batch.filter((row) => !existingKeys.has(`${row.unitId}:${row.optionKey}`))
    for (let costOffset = 0; costOffset < missing.length; costOffset += 75) {
      const rows = missing.slice(costOffset, costOffset + 75).map((row) => ({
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
        is_current: false,
      }))
      const { error: insertError } = await service.from("mini_unit_cost_options").insert(rows)
      if (insertError) throw insertError
      insertedCosts += rows.length
    }
    existingCosts += batch.length - missing.length
  }

  // Activate the complete new snapshot only after every row has been inserted.
  // Keep the previous version active until this point so failed imports do not blank the catalogue.
  const { error: activateError } = await service
    .from("mini_unit_cost_options")
    .update({ is_current: true })
    .eq("edition", publication.edition)
    .eq("source_name", MFM_INTERIM_SOURCE.sourceName)
    .eq("source_version", publication.sourceVersion)
  if (activateError) throw activateError

  const { error: retireError } = await service
    .from("mini_unit_cost_options")
    .update({ is_current: false })
    .eq("edition", publication.edition)
    .eq("source_name", MFM_INTERIM_SOURCE.sourceName)
    .neq("source_version", publication.sourceVersion)
    .eq("is_current", true)
  if (retireError) throw retireError

  return {
    sourceVersion: publication.sourceVersion,
    sourceUpdatedAt: publication.sourceUpdatedAt,
    factions: preview.catalog.factionCount,
    factionScopedUnitEntries: preview.catalog.unitCount,
    insertedUnits,
    existingUnits: inspected.existingUnits,
    costOptions: publication.costOptions.length,
    insertedCosts,
    existingCosts,
    unitPointRows: publication.costOptions.filter((row) => row.selectionRules.costCategory === "unit").length,
    wargearAddonRows: publication.costOptions.filter((row) => row.selectionRules.costCategory === "wargear_addon").length,
    wargearRows: publication.costOptions.filter((row) => row.selectionRules.costCategory === "wargear").length,
  }
}

export async function POST(request: NextRequest) {
  const auth = await authorizeAdmin()
  if (!auth.ok) return NextResponse.json({ error: auth.error }, { status: auth.status })

  try {
    const mode = request.nextUrl.searchParams.get("mode")
    if (mode !== "preview" && mode !== "publish") {
      return NextResponse.json({ error: "Tuntematon tuontitila." }, { status: 400 })
    }
    const upload = await readUpload(request)
    const preview = await buildPreview(upload)
    const service = createServiceClient()
    const inspected = await inspectExistingUnits(service, preview)

    if (mode === "preview") {
      return NextResponse.json({
        preview: {
          sourceVersion: upload.sourceVersion,
          sourceUpdatedAt: upload.sourceUpdatedAt,
          sourceCommit: upload.sourceCommit,
          factions: preview.catalog.factionCount,
          factionScopedUnitEntries: preview.catalog.unitCount,
          existingUnits: inspected.existingUnits,
          newUnits: inspected.newUnits,
          costOptions: preview.costs.rows.length,
          unitPointRows: preview.costs.rows.filter((row) => row.selectionRules.costCategory === "unit").length,
          wargearAddonRows: preview.costs.rows.filter((row) => row.selectionRules.costCategory === "wargear_addon").length,
          wargearRows: preview.costs.rows.filter((row) => row.selectionRules.costCategory === "wargear").length,
          unmatched: preview.costs.unmatchedCount,
          ambiguous: preview.costs.ambiguousCount,
        },
      })
    }

    const result = await publish(upload, preview)
    return NextResponse.json({ result })
  } catch (error) {
    console.error("[MFM points import]", error)
    return NextResponse.json({
      error: error instanceof Error ? error.message : "Pisteaineiston käsittely epäonnistui.",
    }, { status: 400 })
  }
}
