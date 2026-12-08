"use server"

import { createClient } from "@/lib/supabase/server"
import { createServiceClient } from "@/lib/supabase/service"
import { searchCollectionImportItem } from "@/app/actions/collection-import-batches"

type RecognizedMiniature = {
  name: string
  quantity: number
  confidence: number
  faction: string | null
  productName: string | null
  extra: string | null
  sourceImageIndex: number
  position: string | null
}

const SYSTEM_NAMES: Record<string, string> = {
  wh40k: "Warhammer 40,000",
  aos_3e: "Warhammer Age of Sigmar",
  kill_team: "Kill Team",
  the_horus_heresy: "The Horus Heresy",
  the_old_world: "Warhammer: The Old World",
  warcry: "Warcry",
  blood_bowl: "Blood Bowl",
  sw_legion: "Star Wars: Legion",
  star_wars_shatterpoint: "Star Wars: Shatterpoint",
  marvel_crisis_protocol: "Marvel: Crisis Protocol",
  infinity: "Infinity",
  malifaux: "Malifaux",
  necromunda: "Necromunda",
  middle_earth_sbg: "Middle-earth Strategy Battle Game",
  adeptus_titanicus: "Adeptus Titanicus",
  legions_imperialis: "Legions Imperialis",
  warhammer_underworlds: "Warhammer Underworlds",
}

export async function processMiniatureImageImport(input: { systemCode: string; storagePaths: string[] }) {
  const { systemCode, storagePaths } = input ?? {}
  if (typeof systemCode !== "string" || !SYSTEM_NAMES[systemCode] ||
      !Array.isArray(storagePaths) || storagePaths.length < 1 || storagePaths.length > 10 ||
      storagePaths.some((path) => typeof path !== "string" || !path.trim() || path.length > 500)) {
    return { success: false as const, error: "Valitse pelijärjestelmä ja 1–10 kelvollista kuvaa." }
  }

  const supabase = await createClient()
  const { data: { user }, error: authError } = await supabase.auth.getUser()
  if (authError || !user) return { success: false as const, error: "Kirjautuminen vaaditaan." }
  if (storagePaths.some((path) => !path.startsWith(user.id + "/") || path.includes(".."))) {
    return { success: false as const, error: "Kuvatiedoston käyttö estetty." }
  }

  const db = createServiceClient()
  let batchId: string | null = null
  try {
    const gatewayKey = process.env.AI_GATEWAY_API_KEY
    if (!gatewayKey) throw new Error("AI Gateway -yhteys puuttuu Vercelin ympäristömuuttujista")

    const systemName = SYSTEM_NAMES[systemCode]
    const recognitions: RecognizedMiniature[] = []

    for (let imageIndex = 0; imageIndex < storagePaths.length; imageIndex++) {
      const { data: file, error } = await db.storage.from("collection-import-images").download(storagePaths[imageIndex])
      if (error || !file) throw new Error(error?.message ?? ("Kuvan " + (imageIndex + 1) + " lataus epäonnistui"))
      if (!["image/jpeg", "image/png", "image/webp"].includes(file.type)) throw new Error("Käytä JPEG-, PNG- tai WebP-kuvia.")
      if (file.size > 10 * 1024 * 1024) throw new Error("Kuvan " + (imageIndex + 1) + " enimmäiskoko on 10 Mt.")

      const bytes = Buffer.from(await file.arrayBuffer())
      const dataUrl = "data:" + file.type + ";base64," + bytes.toString("base64")
      const prompt = "Tunnista kuvasta " + systemName + " -miniatyyrejä ja niihin liittyviä tuotteita. Kuvassa voi olla yksi tai useita seuraavista: (1) yksittäisiä maalattuja tai maalaamattomia miniatyyrejä, (2) valmistajan tuotepakkauksia tai laatikoita, (3) armeija- tai yksikkölistoja, tulosteita tai ruutukaappauksia. Kaikki kuvat kuuluvat valittuun pelijärjestelmään " + systemName + "; älä vaihda järjestelmää toiseen.\n\n" +
        "Tunnista jokainen erillinen yksikkö tai tuotepakkaus omaksi tuotteekseen. Armeijalistasta poimi jokainen yksikkörivi ja sen määrä. Yksittäisestä miniatyyristä tunnista tarkin perusteltu katalogiyksikkö, mutta älä väitä yksittäistä hahmoa tietyksi yksiköksi, jos kuvasta ei voi erottaa sitä luotettavasti. Tuotepakkauksesta lue ensisijaisesti tuotteen/yksikön nimi, valmistaja ja tuotenumero jos näkyvissä; älä palauta pelkkää yleistä pelijärjestelmän nimeä. Jos laatikko sisältää useita eri yksiköitä, palauta ne erikseen vain jos sisältö on selvästi luettavissa.\n\n" +
        "Säilytä nimet mahdollisimman lähellä katalogissa käytettyä virallista nimeä. Tunnista faction vain jos se on kuvasta tai tuotetiedoista selvästi pääteltävissä. quantity tarkoittaa armeijalistan yksikkömäärää tai pakkauksen sisältämää yksikkömäärää vain silloin kun se on selvästi ilmoitettu; yksittäisen figuurin kohdalla käytä arvoa 1. Älä sekoita mallien lukumäärää yksikkömäärään. Jos määrä on epäselvä, käytä 1 ja selitä epävarmuus extra-kentässä.\n\n" +
        "Epävarmuutta saa ja pitää ilmaista: palauta paras perusteltu nimiehdotus myös silloin, kun confidence on matala, jotta käyttäjä voi tarkistaa sen. Älä keksi nimiä, factioneita tai määriä. Ohita vain kohteet, joista ei saa mitään käyttökelpoista tunnistetta. Palauta vain JSON muodossa {products:[{name:string,quantity:number,confidence:number,faction:string|null,productName:string|null,extra:string|null,position:string|null}]}. confidence 0–1."

      const response = await fetch("https://ai-gateway.vercel.sh/v1/chat/completions", {
        method: "POST",
        headers: { Authorization: "Bearer " + gatewayKey, "Content-Type": "application/json" },
        body: JSON.stringify({
          model: "openai/gpt-4.1-mini",
          temperature: 0,
          response_format: { type: "json_object" },
          messages: [{ role: "user", content: [
            { type: "text", text: prompt },
            { type: "image_url", image_url: { url: dataUrl, detail: "high" } },
          ] }],
        }),
        cache: "no-store",
      })
      if (!response.ok) throw new Error("Kuvan " + (imageIndex + 1) + " tunnistus epäonnistui (" + response.status + ")")
      const payload = await response.json()
      const raw = payload.choices?.[0]?.message?.content
      if (typeof raw !== "string") throw new Error("Kuvan " + (imageIndex + 1) + " tunnistus ei palauttanut nimikkeitä.")
      const parsed = JSON.parse(raw) as { products?: Array<Record<string, unknown>> }
      for (const product of (Array.isArray(parsed.products) ? parsed.products : []).slice(0, 40)) {
        const name = typeof product.name === "string" ? product.name.trim().slice(0, 180) : ""
        if (!name) continue
        recognitions.push({
          name,
          quantity: Math.max(1, Math.min(999, Number(product.quantity) || 1)),
          confidence: Math.max(0, Math.min(1, Number(product.confidence) || 0)),
          faction: typeof product.faction === "string" ? product.faction.slice(0, 120) : null,
          productName: typeof product.productName === "string" ? product.productName.slice(0, 180) : null,
          extra: typeof product.extra === "string" ? product.extra.slice(0, 500) : null,
          sourceImageIndex: imageIndex,
          position: typeof product.position === "string" ? product.position.slice(0, 80) : null,
        })
      }
    }

    if (!recognitions.length) throw new Error("Kuvista ei löytynyt tunnistettavia miniatyyri- tai yksikkönimikkeitä.")
    if (recognitions.length > 120) throw new Error("Tuontierässä voi olla enintään 120 tunnistettua nimikettä.")

    const { data: batch, error: batchError } = await db.from("collection_import_batches").insert({
      user_id: user.id, category: "miniatures", input_type: "image", status: "processing",
      source_storage_path: storagePaths[0],
      source_metadata: { systemCode, systemName, storagePaths, imageCount: storagePaths.length, recognitions },
    }).select("id").single()
    if (batchError) throw new Error(batchError.message)
    batchId = batch.id

    const itemRows = recognitions.map((item, index) => ({
      batch_id: batch.id, row_index: index, raw_text: item.name,
      parsed_data: {
        name: item.name, quantity: item.quantity, recognitionConfidence: item.confidence,
        faction: item.faction, productName: item.productName, extra: item.extra,
        sourceImageIndex: item.sourceImageIndex, position: item.position,
      },
      status: "unmatched",
    }))
    const { data: items, error: itemsError } = await db.from("collection_import_items")
      .insert(itemRows).select("id, parsed_data")
    if (itemsError) throw new Error(itemsError.message)

    const { error: updateError } = await db.from("collection_import_batches")
      .update({ status: "review", updated_at: new Date().toISOString() }).eq("id", batch.id)
    if (updateError) throw new Error(updateError.message)

    let candidateCount = 0
    for (const item of items ?? []) {
      const name = String((item.parsed_data as Record<string, unknown>)?.name ?? "")
      const result = await searchCollectionImportItem({ itemId: item.id, searchName: name })
      if (!result.success) throw new Error(result.error)
      candidateCount += result.candidateCount
    }

    return { success: true as const, batchId: batch.id, itemCount: recognitions.length, candidateCount, recognitions }
  } catch (error) {
    const message = error instanceof Error ? error.message : "Miniatyyrien kuvatuonti epäonnistui."
    if (batchId) {
      await db.from("collection_import_items").delete().eq("batch_id", batchId)
      await db.from("collection_import_batches").update({ status: "failed", error_message: message }).eq("id", batchId)
    }
    return { success: false as const, error: message }
  }
}
