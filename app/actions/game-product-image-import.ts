"use server"

import { createClient } from "@/lib/supabase/server"
import { createServiceClient } from "@/lib/supabase/service"
import { searchCollectionImportItem } from "@/app/actions/collection-import-batches"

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
    const label = category === "rpg" ? "roolipeli- ja roolipelituotteet" : "lautapelit"
    const recognitions: Array<{ name: string; quantity: number; confidence: number; extra: string | null; imageIndex: number }> = []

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
            { type: "text", text: `Tunnista kuvasta näkyvät ${label}. Lue jokainen erillinen tuote, kirjan kansi tai laatikko omaksi tuotteekseen. Palauta enintään 30 tuotetta järjestyksessä vasemmalta oikealle ja ylhäältä alas. Anna tuotteen nimi mahdollisimman tarkasti, määrä vain jos sama tuote esiintyy useasti, sekä lyhyt lisätieto kuten painos, julkaisija tai kieli jos se näkyy. Älä keksi tietoja. Älä tulkitse koristeita tai taustatekstiä tuotteiksi. Palauta vain JSON: {products:[{name:string,quantity:number,confidence:number,extra:string|null}]}. confidence 0–1.` },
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
        })
      }
    }
    if (!recognitions.length) throw new Error(`Kuvista ei löytynyt tunnistettavia ${label}.`)
    if (recognitions.length > 120) throw new Error("Tuontierässä voi olla enintään 120 tuotetta.")

    const { data: batch, error: batchError } = await db.from("collection_import_batches").insert({
      user_id: user.id, category, input_type: "image", status: "processing",
      source_storage_path: storagePaths[0],
      source_metadata: { storagePaths, imageCount: storagePaths.length, recognitions },
    }).select("id").single()
    if (batchError) throw new Error(batchError.message)
    batchId = batch.id
    const itemRows = recognitions.map((product, index) => ({
      batch_id: batch.id, row_index: index, raw_text: product.name,
      parsed_data: { name: product.name, quantity: product.quantity, recognitionConfidence: product.confidence, extra: product.extra, sourceImageIndex: product.imageIndex },
      status: "unmatched",
    }))
    const { data: items, error: itemsError } = await db.from("collection_import_items").insert(itemRows).select("id, parsed_data")
    if (itemsError) throw new Error(itemsError.message)
    await db.from("collection_import_batches").update({ status: "review", updated_at: new Date().toISOString() }).eq("id", batch.id)

    let candidateCount = 0
    for (const item of items ?? []) {
      const result = await searchCollectionImportItem({ itemId: item.id, searchName: String((item.parsed_data as Record<string, unknown>)?.name ?? "") })
      if (!result.success) throw new Error(result.error)
      candidateCount += result.candidateCount
    }
    return { success: true as const, batchId: batch.id, itemCount: recognitions.length, candidateCount }
  } catch (error) {
    const message = error instanceof Error ? error.message : "Kuvatuonti epäonnistui."
    if (batchId) {
      await db.from("collection_import_items").delete().eq("batch_id", batchId)
      await db.from("collection_import_batches").update({ status: "failed", error_message: message }).eq("id", batchId)
    }
    return { success: false as const, error: message }
  }
}
