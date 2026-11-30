"use server"

import { createClient } from "@/lib/supabase/server"
import { createServiceClient } from "@/lib/supabase/service"
import { createTextImportBatch, processCollectionImportBatch } from "@/app/actions/collection-import-batches"

export async function processGameProductPdfImport(input: { category: "board_game" | "rpg"; storagePath: string }) {
  const { category, storagePath } = input
  if (!["board_game", "rpg"].includes(category) || typeof storagePath !== "string" || storagePath.length > 500) {
    return { success: false as const, error: "Virheellinen PDF-tuonti." }
  }
  const supabase = await createClient()
  const { data: { user }, error: authError } = await supabase.auth.getUser()
  if (authError || !user) return { success: false as const, error: "Kirjautuminen vaaditaan." }
  if (!storagePath.startsWith(`${user.id}/`) || storagePath.includes("..")) {
    return { success: false as const, error: "Tiedoston käyttö estetty." }
  }

  try {
    const db = createServiceClient()
    const { data: file, error } = await db.storage.from("collection-import-images").download(storagePath)
    if (error || !file) throw new Error(error?.message ?? "PDF-tiedoston lataus epäonnistui.")
    if (file.type !== "application/pdf" || file.size > 20 * 1024 * 1024) {
      throw new Error("Valitse enintään 20 Mt:n PDF-tiedosto.")
    }
    const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs")
    const bytes = new Uint8Array(await file.arrayBuffer())
    const pdf = await pdfjs.getDocument({ data: bytes, useSystemFonts: true }).promise
    if (pdf.numPages > 40) throw new Error("PDF-tiedostossa voi olla enintään 40 sivua.")
    const pages: string[] = []
    for (let pageNumber = 1; pageNumber <= pdf.numPages; pageNumber++) {
      const page = await pdf.getPage(pageNumber)
      const content = await page.getTextContent()
      const text = content.items.map((item: any) => typeof item.str === "string" ? item.str : "").filter(Boolean).join(" ")
      if (text.trim()) pages.push(text)
    }
    const extractedText = pages.join("\n")
    if (extractedText.trim().length < 10) {
      throw new Error("PDF:stä ei löytynyt tekstikerrosta. Skannattu PDF kannattaa tuoda sivukuvina.")
    }
    if (extractedText.length > 50000) throw new Error("PDF:stä poimittu teksti on liian pitkä. Rajaa tiedosto enintään 50 000 merkkiin.")
    const created = await createTextImportBatch({
      category,
      sourceText: extractedText,
      sourceMetadata: { source: "pdf", originalFile: "uploaded-pdf", pageCount: pdf.numPages, storagePath },
    })
    if (!created.success) throw new Error(created.error)
    const processed = await processCollectionImportBatch(created.batch.id)
    if (!processed.success) throw new Error(processed.error)
    return { success: true as const, batchId: created.batch.id, itemCount: processed.itemCount, candidateCount: processed.candidateCount }
  } catch (error) {
    return { success: false as const, error: error instanceof Error ? error.message : "PDF-tuonti epäonnistui." }
  }
}
