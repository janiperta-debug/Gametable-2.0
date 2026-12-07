"use server"

import { createClient } from "@/lib/supabase/server"
import { createServiceClient } from "@/lib/supabase/service"

type ProductCategory = "board_game" | "rpg"

export async function processGameProductImageImport(input: {
  category: ProductCategory
  storagePaths: string[]
}) {
  const { category, storagePaths } = input
  if (!["board_game", "rpg"].includes(category) || !Array.isArray(storagePaths) || storagePaths.length < 1 || storagePaths.length > 10) {
    return { success: false as const, error: "Valitse 1–10 kelvollista kuvaa." }
  }
  const supabase = await createClient()
  const { data: { user }, error: authError } = await supabase.auth.getUser()
  if (authError || !user) return { success: false as const, error: "Kirjautuminen vaaditaan." }
  if (storagePaths.some((path) => typeof path !== "string" || !path.startsWith(`${user.id}/`) || path.includes("..") || path.length > 500)) {
    return { success: false as const, error: "Kuvatiedoston käyttö estetty." }
  }

  const db = createServiceClient()
  let batchId: string | null = null
  try {
    const gatewayKey = process.env.AI_GATEWAY_API_KEY
    if (!gatewayKey) throw new Error("AI Gateway -yhteys puuttuu Vercelin ympäristömuuttujista")
    const label = category === "rpg" ? "roolipelikirjoja" : "lautapelejä"
    const recognitionInstructions = category === "rpg"
      ? `Tunnista roolipelikirjojen kannesta koko nimihierarkia, ei vain yhtä suurta tai helposti luettavaa tekstiriviä. Lue järjestelmän/pelisarjan nimi JA yksittäisen kirjan nimi tai alaotsikko erikseen. Esimerkiksi kannessa "DUNGEONS & DRAGONS" ja "SET 1: BASIC RULES" tunnistuksen on oltava "Dungeons & Dragons – Set 1: Basic Rules", ei pelkkä "Set 1: Basic Rules". Palauta name-kentässä aina yhdistetty yksilöivä nimi muodossa "[pelijärjestelmä] – [kirjan nimi/alaotsikko]". Jos kannessa on lisäksi esimerkiksi "Fantasy Role-Playing Game", käsittele sitä kuvailevana tekstinä, älä kirjan nimenä. Älä jätä pelijärjestelmää pois, vaikka se olisi logossa tai eri kohdassa kantta kuin kirjan nimi. Älä myöskään korvaa kirjan nimeä pelkällä pelijärjestelmällä. Jos järjestelmän nimeä ei voi lukea varmasti, älä arvaa sitä; palauta luettavissa oleva kirjan nimi ja mainitse epävarmuus extra-kentässä.`
      : "Tunnista lautapelin koko nimi ja mahdollinen painos tai versio kannesta.";
    const recognitions: Array<{ name: string; quantity: number; confidence: number; extra: string | null; imageIndex: number; publisher: string | null; edition: string | null; year: number | null; language: string | null; alternateNames: string[]; searchTerms: string[] }> = []

    for (let imageIndex = 0; imageIndex < storagePaths.length; imageIndex++) {
      const { data: file, error } = await db.storage.from("collection-import-images").download(storagePaths[imageIndex])
      if (error || !file) throw new Error(error?.message ?? `Kuvan ${imageIndex + 1} lataus epäonnistui`)
      if (!["image/jpeg", "image/png", "image/webp"].includes(file.type)) throw new Error("Käytä JPEG-, PNG- tai WebP-kuvia.")
      if (file.size > 10 * 1024 * 1024) throw new Error(`Kuvan ${imageIndex + 1} enimmäiskoko on 10 Mt.`)
      const bytes = Buffer.from(await file.arrayBuffer())
      const dataUrl = `data:${file.type};base64,${bytes.toString("base64")}`
      const response = await fetch("https://ai-gateway.vercel.sh/v1/chat/completions", {
        method: "POST",
        headers: { Authorization: `Bearer ${gatewayKey}`, "Content-Type": "application/json" },
        body: JSON.stringify({
          model: "openai/gpt-4.1-mini",
          temperature: 0,
          response_format: { type: "json_object" },
          messages: [{ role: "user", content: [
            { type: "text", text: `Tunnista kuvasta näkyvät ${label}. ${recognitionInstructions} Lue jokainen erillinen laatikko tai kirja omaksi tuotteekseen, enintään 30 tuotetta järjestyksessä vasemmalta oikealle ja ylhäältä alas. Erota toisistaan tuotteen varsinainen nimi, mahdollinen paikallinen/markkinointinimi, peruspeli tai pelisarja, painos tai versio, julkaisija, julkaisuvuosi, kieli ja tuotetunnus jos ne näkyvät. Älä päättele kansainvälistä nimeä pelkän samankaltaisuuden perusteella. Älä sekoita eri pelejä tai lisäosia toisiinsa. Jos kuvassa lukee esimerkiksi paikallinen nimi, säilytä se ensisijaisena nimenä ja lisää mahdollinen tunnettu rinnakkaisnimi erikseen vain jos se on selvä. Anna hakutermeiksi nimi, vaihtoehtoiset nimet ja tunnistukseen perustuvat lähihakusanat. Älä keksi tietoja: tuntemattomat kentät null tai tyhjä lista. Palauta vain JSON: {products:[{name:string,quantity:number,confidence:number,publisher:string|null,edition:string|null,year:number|null,language:string|null,alternateNames:string[],searchTerms:string[],extra:string|null}]}. confidence 0–1.` },
            { type: "image_url", image_url: { url: dataUrl, detail: "high" } },
          ] }],
        }),
        cache: "no-store",
      })
      if (!response.ok) throw new Error(`Kuvan ${imageIndex + 1} tunnistus epäonnistui (${response.status})`)
      const payload = await response.json()
      const raw = payload.choices?.[0]?.message?.content
      if (typeof raw !== "string") throw new Error("Tekoäly ei palauttanut tuotetietoja.")
      const parsed = JSON.parse(raw) as { products?: Array<Record<string, unknown>> }
      for (const product of (Array.isArray(parsed.products) ? parsed.products : []).slice(0, 30)) {
        const name = typeof product.name === "string" ? product.name.trim().slice(0, 180) : ""
        if (!name) continue
        recognitions.push({
          name,
          quantity: Math.max(1, Math.min(99, Number(product.quantity) || 1)),
          confidence: Math.max(0, Math.min(1, Number(product.confidence) || 0)),
          extra: typeof product.extra === "string" ? product.extra.slice(0, 300) : null,
          imageIndex,
          publisher: typeof product.publisher === "string" ? product.publisher.slice(0, 160) : null,
          edition: typeof product.edition === "string" ? product.edition.slice(0, 160) : null,
          year: Number.isInteger(Number(product.year)) && Number(product.year) > 0 ? Number(product.year) : null,
          language: typeof product.language === "string" ? product.language.slice(0, 60) : null,
          alternateNames: Array.isArray(product.alternateNames) ? product.alternateNames.filter((v): v is string => typeof v === "string").slice(0, 8).map(v => v.slice(0, 120)) : [],
          searchTerms: Array.isArray(product.searchTerms) ? product.searchTerms.filter((v): v is string => typeof v === "string").slice(0, 10).map(v => v.slice(0, 120)) : [],
        })
      }
    }
    if (!recognitions.length) throw new Error(`Kuvista ei löytynyt tunnistettavia ${label}.`)
    if (recognitions.length > 120) throw new Error("Tuontierässä voi olla enintään 120 tuotetta.")

    // Board-game and RPG image recognition both feed the same editable
    // name-list workflow. The user reviews/corrects the recognized book or
    // game titles before any catalog search or import batch is created.
    if (category === "board_game" || category === "rpg") {
      const recognizedNames = recognitions.map((product) => product.name)
      await db.storage.from("collection-import-images").remove(storagePaths)
      return { success: true as const, recognizedNames, itemCount: recognizedNames.length }
    }

    const { data: batch, error: batchError } = await db.from("collection_import_batches").insert({
      user_id: user.id, category, input_type: "image", status: "processing",
      source_storage_path: storagePaths[0],
      source_metadata: { storagePaths, imageCount: storagePaths.length, recognitions },
    }).select("id").single()
    if (batchError) throw new Error(batchError.message)
    batchId = batch.id
    const itemRows = recognitions.map((product, index) => ({
      batch_id: batch.id, row_index: index, raw_text: product.name,
      parsed_data: { name: product.name, quantity: product.quantity, recognitionConfidence: product.confidence, extra: product.extra, sourceImageIndex: product.imageIndex, publisher: product.publisher, edition: product.edition, year: product.year, language: product.language, alternateNames: product.alternateNames, searchTerms: product.searchTerms },
      status: "unmatched",
    }))
    const { data: items, error: itemsError } = await db.from("collection_import_items").insert(itemRows).select("id, parsed_data")
    if (itemsError) throw new Error(itemsError.message)
    await db.from("collection_import_batches").update({ status: "review", updated_at: new Date().toISOString() }).eq("id", batch.id)

    // Recognition is persisted independently. Catalog matching is a separate,
    // retryable step so a slow or unavailable external catalog cannot erase it.
    return { success: true as const, batchId: batch.id, itemCount: recognitions.length, candidateCount: 0 }
  } catch (error) {
    const message = error instanceof Error ? error.message : "Kuvatuonti epäonnistui."
    await db.storage.from("collection-import-images").remove(storagePaths)
    if (batchId) {
      await db.from("collection_import_items").delete().eq("batch_id", batchId)
      await db.from("collection_import_batches").update({ status: "failed", error_message: message }).eq("id", batchId)
    }
    return { success: false as const, error: message }
  }
}
