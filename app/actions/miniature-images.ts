"use server"

import { createServiceClient } from "@/lib/supabase/service"
import { checkIsAdmin } from "@/app/actions/admin"

export type MiniatureImageStats = {
  systemCode: string
  systemName: string
  total: number
  withImage: number
}

export type MiniatureImageRecord = {
  catalogId: string
  systemCode: string
  imageUrl: string
  sourceUrl: string
}

const IMAGE_HOSTS = new Set([
  "assets.warhammer-community.com",
  "cdn.svc.asmodee.net",
  "hobbygames.ru",
  "gamezone.no",
  "hoodedgoblin.com",
  "wog.ch",
  "cdn11.bigcommerce.com",
  "img.imago.cz",
  "www.jadlamracingmodels.com",
  "www.radartoys.com",
  "toysnowman.com",
  "curiousminds.co.uk",
  "totalcards.net",
  "www.moxboardinghouse.com",
  "www.partisangames.co.uk",
  "partisangames.co.uk",
  "elementgames.co.uk",
  "www.darkhammer.uk",
  "hammerhouse.com.sg",
  "agtom.eu",
  "ifelix.co.uk",
])
const SOURCE_HOSTS = new Set([
  "www.warhammer-community.com",
  "warhammer-community.com",
  "www.atomicmassgames.com",
  "atomicmassgames.com",
  "hobbygames.ru",
  "gamezone.no",
  "hoodedgoblin.com",
  "wog.ch",
  "wonderlandmodels.com",
  "imago.cz",
  "jadlamracingmodels.com",
  "radartoys.com",
  "toysnowman.com",
  "curiousminds.co.uk",
  "totalcards.net",
  "moxboardinghouse.com",
  "www.partisangames.co.uk",
  "partisangames.co.uk",
  "elementgames.co.uk",
  "www.darkhammer.uk",
  "hammerhouse.com.sg",
  "agtom.eu",
  "ifelix.co.uk",
])

function safeUrl(value: string, hosts: Set<string>) {
  try {
    const url = new URL(value)
    return url.protocol === "https:" && hosts.has(url.hostname) ? url : null
  } catch {
    return null
  }
}

export async function getMiniatureImageStats(): Promise<{ stats: MiniatureImageStats[]; error?: string }> {
  const { isAdmin } = await checkIsAdmin()
  if (!isAdmin) return { stats: [], error: "Vain ylläpitäjille." }

  const service = createServiceClient()
  const { data, error } = await service
    .from("mini_units")
    .select("id, image_url, faction:mini_factions!inner(system:mini_systems!inner(code,name))")

  if (error) return { stats: [], error: error.message }

  const systems = new Map<string, MiniatureImageStats>()
  for (const row of data ?? []) {
    const faction = Array.isArray(row.faction) ? row.faction[0] : row.faction
    const system = Array.isArray(faction?.system) ? faction.system[0] : faction?.system
    if (!system?.code) continue
    const current = systems.get(system.code) ?? {
      systemCode: system.code,
      systemName: system.name ?? system.code,
      total: 0,
      withImage: 0,
    }
    current.total += 1
    if (typeof row.image_url === "string" && row.image_url.trim()) current.withImage += 1
    systems.set(system.code, current)
  }

  return { stats: [...systems.values()].sort((a, b) => b.total - a.total) }
}

export async function applyMiniatureImageEnrichment(
  records: MiniatureImageRecord[],
): Promise<{ success: boolean; updated: number; skipped: number; errors: string[] }> {
  const { isAdmin } = await checkIsAdmin()
  if (!isAdmin) return { success: false, updated: 0, skipped: 0, errors: ["Vain ylläpitäjille."] }
  if (!Array.isArray(records) || records.length < 1 || records.length > 100) {
    return { success: false, updated: 0, skipped: 0, errors: ["Erässä pitää olla 1–100 kuvatietuetta."] }
  }

  const service = createServiceClient()
  let updated = 0
  let skipped = 0
  const errors: string[] = []
  const seen = new Set<string>()

  for (const [index, record] of records.entries()) {
    const label = `Rivi ${index + 1}`
    if (!record || typeof record.catalogId !== "string" ||
        !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(record.catalogId) ||
        typeof record.systemCode !== "string" || !record.systemCode.trim() ||
        typeof record.imageUrl !== "string" || typeof record.sourceUrl !== "string") {
      errors.push(`${label}: virheelliset kentät.`)
      continue
    }
    if (seen.has(record.catalogId)) {
      errors.push(`${label}: sama katalogitietue esiintyy erässä kahdesti.`)
      continue
    }
    seen.add(record.catalogId)

    const imageUrl = safeUrl(record.imageUrl, IMAGE_HOSTS)
    const sourceUrl = safeUrl(record.sourceUrl, SOURCE_HOSTS)
    if (!imageUrl || !sourceUrl) {
      errors.push(`${label}: kuvan tai lähdesivun verkkotunnus ei ole hyväksytty virallinen lähde.`)
      continue
    }

    const { data: row, error: lookupError } = await service
      .from("mini_units")
      .select("id, image_url, faction:mini_factions!inner(system:mini_systems!inner(code))")
      .eq("id", record.catalogId)
      .maybeSingle()
    if (lookupError || !row) {
      errors.push(`${label}: katalogitietuetta ei löytynyt.`)
      continue
    }
    const faction = Array.isArray(row.faction) ? row.faction[0] : row.faction
    const system = Array.isArray(faction?.system) ? faction.system[0] : faction?.system
    if (system?.code !== record.systemCode) {
      errors.push(`${label}: pelijärjestelmä ei täsmää katalogitietueeseen.`)
      continue
    }
    if (row.image_url) {
      skipped += 1
      continue
    }

    const response = await fetch(imageUrl.toString(), {
      method: "HEAD",
      redirect: "manual",
      signal: AbortSignal.timeout(10000),
      headers: { "User-Agent": "GameTable Miniature Image Enrichment/1.0" },
    }).catch(() => null)
    const contentType = response?.headers.get("content-type") ?? ""
    if (!response?.ok || !contentType.toLowerCase().startsWith("image/")) {
      errors.push(`${label}: kuvan osoite ei vastannut toimivalla image/*-sisällöllä.`)
      continue
    }

    const { data: changed, error: updateError } = await service
      .from("mini_units")
      .update({ image_url: imageUrl.toString(), image_source_url: sourceUrl.toString() })
      .eq("id", record.catalogId)
      .is("image_url", null)
      .select("id")
      .maybeSingle()

    if (updateError) errors.push(`${label}: tallennus epäonnistui: ${updateError.message}`)
    else if (changed) updated += 1
    else skipped += 1
  }

  return { success: errors.length === 0, updated, skipped, errors }
}
