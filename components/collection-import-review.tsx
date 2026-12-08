"use client"

import { useMemo, useState } from "react"
import Image from "next/image"
import { ArchiveCardButton, archiveField } from "@/components/archive-frame"
import { cn } from "@/lib/utils"
import { Badge } from "@/components/ui/badge"
import { Loader2, Upload, Check, X, RefreshCw } from "lucide-react"
import { useToast } from "@/hooks/use-toast"
import { createClient as createSupabaseBrowserClient } from "@/lib/supabase/client"
import { processPokemonCardImageImport } from "@/app/actions/pokemon-card-image-import"
import { processTcgCardImageImport } from "@/app/actions/tcg-card-image-import"
import { processGameProductImageImport } from "@/app/actions/game-product-image-import"
import { processMiniatureImageImport } from "@/app/actions/miniature-image-import"
import { processGameProductPdfImport } from "@/app/actions/game-product-pdf-import"
import {
  createTextImportBatch,
  processCollectionImportBatch,
  getCollectionImportBatch,
  reviewCollectionImportItem,
  commitCollectionImportBatch,
  searchCollectionImportItem,
  acceptAllImportItems,
} from "@/app/actions/collection-import-batches"

type ImportCategory = "tcg" | "miniatures" | "board_game" | "rpg"
type ImportItem = {
  id: string
  raw_text: string
  parsed_data: { name?: string; quantity?: number; setCode?: string | null }
  status: string
  review_reason?: string | null
  error_message?: string | null
}
type Candidate = {
  id: string
  item_id: string
  match_score: number
  match_reasons?: string[]
  candidate_data: Record<string, any>
}

export function CollectionImportReview({
  category,
  tcgGame = "magic",
  miniatureSystemCode = "wh40k",
  onImportComplete,
}: {
  category: ImportCategory
  tcgGame?: string
  miniatureSystemCode?: string
  onImportComplete?: () => void
}) {
  const [sourceText, setSourceText] = useState("")
  const [imageFiles, setImageFiles] = useState<File[]>([])
  const [imagePreviews, setImagePreviews] = useState<string[]>([])
  const [batchId, setBatchId] = useState<string | null>(null)
  const [items, setItems] = useState<ImportItem[]>([])
  const [candidates, setCandidates] = useState<Candidate[]>([])
  const [busy, setBusy] = useState(false)
  const [committed, setCommitted] = useState(false)
  const [analysisError, setAnalysisError] = useState<string | null>(null)
  const [searchTerms, setSearchTerms] = useState<Record<string, string>>({})
  const [selectedCandidateIds, setSelectedCandidateIds] = useState<Record<string, string>>({})
  const [selectedVersionIds, setSelectedVersionIds] = useState<Record<string, string>>({})
  const [quantityDrafts, setQuantityDrafts] = useState<Record<string, string>>({})
  const { toast } = useToast()

  const candidatesByItem = useMemo(() => {
    const grouped = new Map<string, Candidate[]>()
    for (const candidate of candidates) {
      grouped.set(candidate.item_id, [...(grouped.get(candidate.item_id) ?? []), candidate])
    }
    return grouped
  }, [candidates])

  const refreshBatch = async (id: string) => {
    const result = await getCollectionImportBatch(id)
    if (!result.success) throw new Error(result.error)
    setItems((result.items ?? []) as ImportItem[])
    setCandidates((result.candidates ?? []) as Candidate[])
    return result.batch
  }

  const handleTextFileChange = async (file?: File) => {
    if (!file) return
    if (file.size > 1024 * 1024) {
      setAnalysisError("Tekstitiedoston enimmäiskoko on 1 Mt.")
      return
    }
    try {
      const text = await file.text()
      if (!text.trim()) throw new Error("Tiedosto on tyhjä.")
      setSourceText(text)
      setAnalysisError(null)
    } catch (error) {
      setAnalysisError(error instanceof Error ? error.message : "Tiedoston lukeminen epäonnistui.")
    }
  }

  const handlePdfImport = async (file?: File) => {
    if (!file || busy || category !== "board_game") return
    if (file.type !== "application/pdf" || file.size > 20 * 1024 * 1024) {
      setAnalysisError("Valitse enintään 20 Mt:n PDF-tiedosto.")
      return
    }
    setBusy(true)
    setAnalysisError(null)
    try {
      const supabase = createSupabaseBrowserClient()
      const { data: { user }, error: userError } = await supabase.auth.getUser()
      if (userError || !user) throw new Error("Kirjaudu sisään ennen tiedoston tuontia.")
      const storagePath = `${user.id}/${crypto.randomUUID()}.pdf`
      const { error: uploadError } = await supabase.storage.from("collection-import-images").upload(storagePath, file, { contentType: "application/pdf", upsert: false })
      if (uploadError) throw new Error(uploadError.message)
      const processed = await processGameProductPdfImport({ category, storagePath })
      if (!processed.success) throw new Error(processed.error)
      await refreshBatch(processed.batchId)
      setBatchId(processed.batchId)
      toast({ title: "PDF käsitelty", description: `${processed.itemCount} riviä poimittu, ${processed.candidateCount} tuotetietokantaosumaa tarkistettavaksi.` })
    } catch (error) {
      const message = error instanceof Error ? error.message : "PDF-tuonti epäonnistui."
      setAnalysisError(message)
      toast({ title: "PDF-tuonti epäonnistui", description: message, variant: "destructive" })
    } finally {
      setBusy(false)
    }
  }
  const handleUnifiedFileChange = async (fileList?: FileList | null) => {
    const files = Array.from(fileList ?? [])
    if (!files.length) return
    const images = files.filter((file) => ["image/jpeg", "image/png", "image/webp"].includes(file.type))
    if (images.length === files.length) {
      if (images.length > 10 || images.some((file) => file.size > 10 * 1024 * 1024)) {
        setAnalysisError("Valitse enintään 10 kuvaa, kukin enintään 10 Mt.")
        return
      }
      setImageFiles(images)
      setImagePreviews(images.map((file) => URL.createObjectURL(file)))
      setAnalysisError(null)
      return
    }
    if (files.length !== 1) {
      setAnalysisError("Valitse joko useita kuvia tai yksi PDF-, TXT- tai CSV-tiedosto kerrallaan.")
      return
    }
    const file = files[0]
    setImageFiles([])
    setImagePreviews([])
    if (file.type === "application/pdf" || file.name.toLowerCase().endsWith(".pdf")) {
      if (category === "rpg") {
        setAnalysisError("RPG-kokoelmassa luetteloidaan omistettuja kirjoja. Kampanja-PDF:t tuodaan kampanjatyökalussa.")
        return
      }
      await handlePdfImport(file)
    } else if (["text/plain", "text/csv", ""].includes(file.type) || /\.(txt|csv)$/i.test(file.name)) {
      await handleTextFileChange(file)
    } else {
      setAnalysisError("Tiedostomuotoa ei tueta. Käytä kuvaa, PDF-, TXT- tai CSV-tiedostoa.")
    }
  }

  const handleAnalyze = async () => {
    if (!sourceText.trim() || busy) return
    setBusy(true)
    setAnalysisError(null)
    try {
      const created = await createTextImportBatch({ category, sourceText, sourceMetadata: { game: tcgGame, systemCode: miniatureSystemCode } })
      if (!created.success) throw new Error(created.error)
      const processed = await processCollectionImportBatch(created.batch.id)
      if (!processed.success) throw new Error(processed.error)
      await refreshBatch(created.batch.id)
      setBatchId(created.batch.id)
      toast({ title: "Lista analysoitu", description: `${processed.itemCount} riviä käsiteltävänä. Tarkista osumat ennen tuontia.` })
    } catch (error) {
      const message = error instanceof Error ? error.message : "Tuntematon virhe"
      setAnalysisError(message)
      toast({
        title: "Tuontia ei voitu analysoida",
        description: message,
        variant: "destructive",
      })
    } finally {
      setBusy(false)
    }
  }

  const handleImageAnalyze = async () => {
    if (!imageFiles.length || busy) return
    if (imageFiles.length > 10) {
      setAnalysisError("Voit valita enintään 10 kuvaa kerralla.")
      return
    }
    const invalidFile = imageFiles.find((file) => !["image/jpeg", "image/png", "image/webp"].includes(file.type))
    if (invalidFile) {
      setAnalysisError("Käytä JPEG-, PNG- tai WebP-kuvia.")
      return
    }
    if (imageFiles.some((file) => file.size > 10 * 1024 * 1024)) {
      setAnalysisError("Yksittäisen kuvan enimmäiskoko on 10 Mt.")
      return
    }
    setBusy(true)
    setAnalysisError(null)
    try {
      const supabase = createSupabaseBrowserClient()
      const { data: { user }, error: userError } = await supabase.auth.getUser()
      if (userError || !user) throw new Error("Kirjaudu sisään ennen kuvan tuontia.")
      const storagePaths: string[] = []
      for (const file of imageFiles) {
        const extension = file.type === "image/png" ? "png" : file.type === "image/webp" ? "webp" : "jpg"
        const storagePath = `${user.id}/${crypto.randomUUID()}.${extension}`
        const { error: uploadError } = await supabase.storage.from("collection-import-images").upload(storagePath, file, {
          contentType: file.type,
          upsert: false,
        })
        if (uploadError) throw new Error(uploadError.message)
        storagePaths.push(storagePath)
      }
      const processed = category === "board_game" || category === "rpg"
        ? await processGameProductImageImport({ category, storagePaths })
        : category === "miniatures"
          ? await processMiniatureImageImport({ systemCode: miniatureSystemCode, storagePaths })
          : tcgGame.toLowerCase() === "pokemon"
            ? await processPokemonCardImageImport(storagePaths)
            : await processTcgCardImageImport({ game: (tcgGame.toLowerCase() === "fab" ? "flesh-and-blood" : tcgGame.toLowerCase()) as "magic" | "yugioh" | "lorcana" | "flesh-and-blood" | "riftbound" | "digimon" | "gundam" | "star-wars-unlimited" | "dragon-ball-fusion-world", storagePaths })
      if (!processed.success) throw new Error(processed.error)
      if (category === "board_game" || category === "rpg") {
        const recognizedNames = "recognizedNames" in processed && Array.isArray(processed.recognizedNames)
          ? processed.recognizedNames.filter((name): name is string => typeof name === "string" && name.trim().length > 0)
          : []
        if (!recognizedNames.length) throw new Error(category === "rpg" ? "Kuvista ei löytynyt tunnistettavia kirjoja." : "Kuvista ei löytynyt lisättäviä pelinimiä.")

        // Both categories use the same flow: image recognition fills the
        // editable list; the user reviews it before catalog matching starts.
        setSourceText((current) => {
          const existing = new Set(current.split(/\r?\n/).map((line) => line.trim().toLocaleLowerCase()).filter(Boolean))
          const additions = recognizedNames.filter((name) => {
            const key = name.trim().toLocaleLowerCase()
            if (existing.has(key)) return false
            existing.add(key)
            return true
          })
          const base = current.trimEnd()
          return [base, additions.join("\n")].filter(Boolean).join(base ? "\n" : "")
        })
        toast({
          title: category === "rpg" ? "Kirjat tunnistettu" : "Pelit tunnistettu",
          description: `${recognizedNames.length} nimeä tunnistettu ${imageFiles.length} kuvasta. Tarkista ja muokkaa listaa ennen tuoterekisterihakua.`,
        })
      } else {
        if (!("batchId" in processed)) throw new Error("Tuontierän luonti epäonnistui.")
        await refreshBatch(processed.batchId)
        setBatchId(processed.batchId)
        toast({
          title: category === "miniatures" ? "Miniatyyrien tunnistus valmis" : "Kortit tunnistettu",
          description: category === "miniatures"
            ? `${processed.itemCount} nimikettä tunnistettu ${imageFiles.length} kuvasta. ${processed.candidateCount} katalogiosumaa tarkistettavaksi.`
            : processed.candidateCount > 0
              ? `${processed.itemCount} korttia tunnistettu ${imageFiles.length} kuvasta, ${processed.candidateCount} tietokantaosumaa tarkistettavaksi.`
              : `${processed.itemCount} korttia tunnistettu ${imageFiles.length} kuvasta, mutta tietokantaosumia ei löytynyt. Voit tarkistaa nimet.`
        })
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : "Tuntematon virhe"
      setAnalysisError(message)
      toast({ title: "Kuvantunnistus epäonnistui", description: message, variant: "destructive" })
    } finally {
      setBusy(false)
    }
  }

  const handleDecision = async (itemId: string, decision: "accept" | "reject", candidateId?: string) => {
    const item = items.find((entry) => entry.id === itemId)
    const quantity = Number(quantityDrafts[itemId] ?? item?.parsed_data.quantity ?? 1)
    if (decision === "accept" && category === "miniatures" && (!Number.isInteger(quantity) || quantity < 1 || quantity > 999)) {
      toast({ title: "Tarkista kappalemäärä", description: "Määrän pitää olla kokonaisluku väliltä 1–999.", variant: "destructive" })
      return
    }
    setBusy(true)
    try {
      const result = await reviewCollectionImportItem({
        itemId, decision, candidateId, versionId: selectedVersionIds[itemId] || null,
        ...(category === "miniatures" && decision === "accept" ? { quantity } : {}),
      })
      if (!result.success) throw new Error(result.error)
      if (decision === "accept") {
        setSelectedCandidateIds((current) => { const next = { ...current }; delete next[itemId]; return next })
        setQuantityDrafts((current) => { const next = { ...current }; delete next[itemId]; return next })
      }
      if (batchId) await refreshBatch(batchId)
    } catch (error) {
      toast({ title: "Tallennus epäonnistui", description: error instanceof Error ? error.message : "Tuntematon virhe", variant: "destructive" })
    } finally {
      setBusy(false)
    }
  }

  const searchImportItem = async (itemId: string, searchName: string) => {
    if (category !== "board_game") {
      return searchCollectionImportItem({ itemId, searchName })
    }

    // Ask the exact same endpoint used by Discover / Lisää peli. Pass its
    // ordered results through unchanged so mass import cannot invent a
    // different candidate set or reorder alternate-name matches.
    const response = await fetch(`/api/bgg/search?query=${encodeURIComponent(searchName)}`)
    const payload = await response.json()
    if (!response.ok || payload.error) {
      throw new Error(payload.error || "BoardGameGeek-haku epäonnistui.")
    }
    const bggResults = Array.isArray(payload.results) ? payload.results : []
    return searchCollectionImportItem({ itemId, searchName, bggResults })
  }

  const handleSearchAllRecognized = async () => {
    if (busy || !batchId) return
    const searchable = items.filter((item) => !["accepted", "imported", "rejected", "failed"].includes(item.status))
    if (!searchable.length) return
    setBusy(true)
    let found = 0
    let failed = 0
    try {
      for (const item of searchable) {
        const name = (searchTerms[item.id] ?? item.parsed_data.name ?? "").trim()
        if (!name) continue
        try {
          const result = await searchImportItem(item.id, name)
          if (result.success) found += result.candidateCount
          else failed++
        } catch {
          failed++
        }
      }
      await refreshBatch(batchId)
      toast({
        title: "Tuoterekisterin haut valmiit",
        description: `${found} ehdotusta löytyi. ${failed > 0 ? `${failed} hakua epäonnistui; tunnistetut tuotteet säilyivät ja haut voi uusia.` : "Voit tarkistaa osumat ja tarvittaessa hakea uudelleen."}`,
      })
    } catch (error) {
      toast({ title: "Hakutulosten päivitys epäonnistui", description: error instanceof Error ? error.message : "Tuntematon virhe", variant: "destructive" })
    } finally {
      setBusy(false)
    }
  }

  const handleSearchAgain = async (item: ImportItem) => {
    if (busy || !batchId) return
    const searchName = (searchTerms[item.id] ?? item.parsed_data.name ?? "").trim()
    if (!searchName) return
    setBusy(true)
    try {
      const result = await searchImportItem(item.id, searchName)
      if (!result.success) throw new Error(result.error)
      await refreshBatch(batchId)
      toast({
        title: result.candidateCount > 0 ? "Uusia ehdotuksia löytyi" : "Ei vieläkään osumia",
        description: result.candidateCount > 0 ? `${result.candidateCount} vaihtoehtoa tarkistettavaksi.` : "Voit muokata hakusanaa ja yrittää uudelleen.",
      })
    } catch (error) {
      toast({ title: "Uusi haku epäonnistui", description: error instanceof Error ? error.message : "Tuntematon virhe", variant: "destructive" })
    } finally {
      setBusy(false)
    }
  }

  const handleAcceptAll = async () => {
    if (!batchId || busy) return
    if (category === "miniatures") {
      const invalidItem = items.find((item) =>
        !["imported", "rejected", "failed"].includes(item.status) &&
        (candidatesByItem.get(item.id)?.length ?? 0) > 0 &&
        (() => {
          const quantity = Number(quantityDrafts[item.id] ?? item.parsed_data.quantity ?? 1)
          return !Number.isInteger(quantity) || quantity < 1 || quantity > 999
        })(),
      )
      if (invalidItem) {
        toast({ title: "Tarkista kappalemäärät", description: "Kaikkien hyväksyttävien rivien määrän pitää olla kokonaisluku väliltä 1–999.", variant: "destructive" })
        return
      }
    }
    const selections = items.flatMap((item) => {
      if (["imported", "rejected", "failed"].includes(item.status)) return []
      const itemCandidates = candidatesByItem.get(item.id) ?? []
      if (!itemCandidates.length) return []
      const savedId = (item as any).selected_candidate_id as string | undefined
      const chosenId = selectedCandidateIds[item.id] ?? savedId ?? itemCandidates[0].id
      const quantity = Number(quantityDrafts[item.id] ?? item.parsed_data.quantity ?? 1)
      const quantityChanged = category === "miniatures" && quantity !== (item.parsed_data.quantity ?? 1)
      const candidateChanged = !!selectedCandidateIds[item.id] && selectedCandidateIds[item.id] !== savedId
      const versionChanged = Object.prototype.hasOwnProperty.call(selectedVersionIds, item.id) && selectedVersionIds[item.id] !== ((item as any).selected_version_id ?? "")
      if (item.status === "accepted" && !quantityChanged && !candidateChanged && !versionChanged) return []
      return itemCandidates.some((candidate) => candidate.id === chosenId)
        ? [{
            itemId: item.id,
            candidateId: chosenId,
            versionId: Object.prototype.hasOwnProperty.call(selectedVersionIds, item.id) ? (selectedVersionIds[item.id] || null) : ((item as any).selected_version_id || null),
            ...(category === "miniatures" ? { quantity } : {}),
          }]
        : []
    })
    if (!selections.length) return
    setBusy(true)
    try {
      const result = await acceptAllImportItems({ batchId, selections })
      if (!result.success) throw new Error(result.error)
      await refreshBatch(batchId)
      setSelectedCandidateIds({})
      setSelectedVersionIds({})
      setQuantityDrafts({})
      toast({ title: "Ehdotukset hyväksytty", description: `${result.acceptedCount} ${category === "rpg" ? "kirjaa" : category === "board_game" ? "peliä" : category === "tcg" ? "korttia" : "yksikköä"} hyväksytty. Voit nyt lisätä ne kokoelmaan.` })
    } catch (error) {
      toast({ title: "Massahyväksyntä epäonnistui", description: error instanceof Error ? error.message : "Tuntematon virhe", variant: "destructive" })
    } finally {
      setBusy(false)
    }
  }

  const handleCommit = async () => {
    if (!batchId || busy) return
    setBusy(true)
    try {
      const result = await commitCollectionImportBatch(batchId)
      if (!result.success && !("failedCount" in result)) throw new Error(result.error)
      setCommitted(true)
      await refreshBatch(batchId)
      toast({
        title: result.failedCount ? "Tuonti osittain valmis" : "Tuonti valmis",
        description: `${result.committedCount ?? 0} lisätty, ${result.failedCount ?? 0} epäonnistui.`,
      })
      if ((result.committedCount ?? 0) > 0) onImportComplete?.()
    } catch (error) {
      toast({ title: "Tuonti epäonnistui", description: error instanceof Error ? error.message : "Tuntematon virhe", variant: "destructive" })
    } finally {
      setBusy(false)
    }
  }

  const acceptedCount = items.filter((item) => item.status === "accepted" || item.status === "imported").length
  const pendingCount = items.filter((item) => !["accepted", "imported", "rejected"].includes(item.status)).length

  return (
    <div className="space-y-4">
      <div className="space-y-2">
        <p className="text-sm text-muted-foreground font-body">
          {category === "tcg"
            ? "Liitä korttilista. Jokainen rivi täsmäytetään GameTablen korttitietokantaan, ja voit tarkistaa ehdotukset ennen kokoelmaan lisäämistä."
            : category === "miniatures"
              ? "Liitä miniatyyri- tai armeijalista. Tarkista yksikköehdotukset ennen kuin ne lisätään omistamaasi kokoelmaan."
              : category === "rpg"
                ? "Liitä omistamiesi roolipelikirjojen lista. Kirjat täsmäytetään RPGGeekin ja GameTablen RPG-tuoterekisteriin. Tarkista ehdotukset ennen kokoelmaan lisäämistä."
                : "Liitä lautapelilista. Tuotteet täsmäytetään GameTablen lautapelirekisteriin. Tarkista ehdotukset ennen kokoelmaan lisäämistä."}
        </p>
        {(category === "board_game" || category === "rpg" || category === "miniatures" || (category === "tcg" && ["pokemon", "magic", "mtg", "yugioh", "lorcana", "flesh-and-blood", "fab", "riftbound", "digimon", "gundam", "star-wars-unlimited", "dragon-ball-fusion-world"].includes(tcgGame.toLowerCase()))) && !batchId && (
          <div className="rounded-lg border border-accent-gold/25 bg-background/30 p-3 space-y-2">
            <div className="text-sm font-medium">{category === "rpg" ? "Tunnista roolipelikirjoja kuvista" : category === "board_game" ? "Tunnista lautapelejä kuvista" : category === "miniatures" ? "Tunnista miniatyyrejä kuvista" : `Tuo ${({ pokemon: "Pokémon", magic: "Magic: The Gathering", mtg: "Magic: The Gathering", yugioh: "Yu-Gi-Oh!", lorcana: "Disney Lorcana", fab: "Flesh and Blood", "flesh-and-blood": "Flesh and Blood", riftbound: "Riftbound", digimon: "Digimon Card Game", gundam: "Gundam Card Game", "star-wars-unlimited": "Star Wars: Unlimited", "dragon-ball-fusion-world": "Dragon Ball Super: Fusion World" } as Record<string, string>)[tcgGame.toLowerCase()]}-kortteja kuvasta`}</div>
            <p className="text-xs text-muted-foreground">{category === "rpg" ? "Valitse enintään 10 kuvaa omistamiesi roolipelikirjojen kansista. Tekoäly tunnistaa kirjojen nimet, minkä jälkeen voit tarkistaa ja muokata nimilistaa ennen RPGGeek-hakua." : category === "board_game" ? "Valitse enintään 10 kuvaa kansista, laatikoista tai tuotelistoista. Tekoäly tunnistaa näkyvät pelit, minkä jälkeen voit tarkistaa ja muokata nimilistaa ennen BGG-hakua." : category === "miniatures" ? "Valitse enintään 10 kuvaa yksittäisistä miniatyyreistä, tuotepakkauksista tai armeijalistoista. Tekoäly tunnistaa yksikköehdotukset ja hakee ne valitun pelijärjestelmän katalogista. Tarkista ehdotukset ennen kokoelmaan lisäämistä." : "Voit kuvata useita kortteja samalla kertaa. Valitse enintään 10 kansiosivua kerralla joko laitteen kuvakirjastosta tai ottamalla uudet kuvat. Jokaisesta kuvasta tunnistetaan enintään 12 korttia. Tunnistetut kortit haetaan valitun pelin omasta korttilähteestä ja kootaan yhteen tarkistettavaan tuontierään."}</p>

            {imagePreviews.length > 0 && <div className="space-y-2"><div className="grid grid-cols-3 sm:grid-cols-5 gap-2">{imagePreviews.map((preview, index) => <div key={preview} className="relative"><img src={preview} alt={`Kansiosivu ${index + 1}`} className="h-28 w-full rounded-md object-contain bg-black/10" /><span className="text-[10px] text-muted-foreground">{index + 1}. kuva</span></div>)}</div><p className="text-xs text-muted-foreground">{imageFiles.length} kuvaa valittuna. Varmista, että kortit näkyvät kokonaan ja keräilynumerot ovat luettavissa.</p></div>}
            <ArchiveCardButton onClick={handleImageAnalyze} active fullWidth disabled={!imageFiles.length || busy} icon={busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Upload className="h-4 w-4" />}>
              {busy ? "Tunnistetaan…" : category === "rpg" ? "Tunnista kirjat kuvista" : category === "board_game" ? "Tunnista pelit kuvista" : category === "miniatures" ? "Tunnista miniatyyrit kuvista" : "Tunnista kortit kuvasta"}
            </ArchiveCardButton>
          </div>
        )}
        <label className="block text-xs text-muted-foreground">
          {category === "rpg" ? "Lisää kirjojen kansikuvia tai nimikelista (kuvat enintään 10 kpl, TXT/CSV enintään 1 Mt)" : category === "miniatures" ? "Lisää miniatyyrikuvia tai yksikkölista (kuvat enintään 10 kpl, TXT/CSV enintään 1 Mt)" : "Lisää kuvia tai tiedosto (kuvat enintään 10 kpl, PDF enintään 20 Mt, TXT/CSV enintään 1 Mt)"}
          <input
            type="file"
            accept={category === "rpg" ? "image/jpeg,image/png,image/webp,.txt,.csv,text/plain,text/csv" : "image/jpeg,image/png,image/webp,application/pdf,.pdf,.txt,.csv,text/plain,text/csv"}
            multiple
            disabled={!!batchId || busy}
            onChange={(event) => handleUnifiedFileChange(event.target.files)}
            className="mt-1 block w-full text-sm file:mr-3 file:rounded-md file:border file:border-accent-gold/30 file:bg-background file:px-3 file:py-2 file:text-sm file:text-foreground"
          />
        </label>
        <textarea
          value={sourceText}
          onChange={(event) => setSourceText(event.target.value)}
          disabled={!!batchId}
          placeholder={category === "tcg"
            ? "4 Lightning Bolt\n2 Counterspell\n1 Sol Ring"
            : category === "miniatures"
              ? "5 Intercessors\n3 Aggressors\n1 Captain"
              : category === "rpg"
                ? "Dungeons & Dragons Player’s Handbook\nPathfinder Core Rulebook\nCall of Cthulhu Keeper Rulebook"
                : "Wingspan\nCatan\nTicket to Ride"}
          className={`w-full min-h-[130px] rounded-md px-3 py-2 text-sm font-mono ${archiveField}`}
        />
        {analysisError && !batchId && (
          <div role="alert" className="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm text-destructive break-words">
            Analysointi epäonnistui: {analysisError}
          </div>
        )}
        {!batchId && (
          <ArchiveCardButton onClick={handleAnalyze} active fullWidth disabled={!sourceText.trim() || busy} icon={busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Upload className="h-4 w-4" />}>
            {busy ? "Analysoidaan…" : "Analysoi lista ja tarkista osumat"}
          </ArchiveCardButton>
        )}
      </div>

      {batchId && (
        <div className="space-y-3">
          {imagePreviews.length > 0 && <div className="rounded-md border border-accent-gold/20 p-2 space-y-2"><div className="text-xs text-muted-foreground">Tuodut kansiosivut ({imagePreviews.length})</div><div className="flex gap-2 overflow-x-auto">{imagePreviews.map((preview, index) => <img key={preview} src={preview} alt={`Alkuperäinen kansiosivu ${index + 1}`} className="h-28 w-20 shrink-0 rounded object-contain" />)}</div></div>}
          <div className="flex flex-wrap items-center justify-between gap-2 border-y border-accent-gold/20 py-3">
            <div className="flex flex-wrap gap-2 text-sm">
              <Badge variant="outline">{items.length} riviä</Badge>
              <Badge variant="outline" className="border-green-600/40">{acceptedCount} hyväksytty</Badge>
              <Badge variant="outline">{pendingCount} tarkistettava</Badge>
            </div>
            <button type="button" onClick={() => refreshBatch(batchId).catch((e) => toast({ title: "Päivitys epäonnistui", description: e.message, variant: "destructive" }))} className="text-xs text-muted-foreground hover:text-foreground inline-flex items-center gap-1">
              <RefreshCw className="h-3 w-3" /> Päivitä
            </button>
          </div>

          {items.some((item) => !["accepted", "imported", "rejected", "failed"].includes(item.status) && (candidatesByItem.get(item.id)?.length ?? 0) > 0) && (
            <ArchiveCardButton onClick={handleAcceptAll} active fullWidth disabled={busy}>
              {busy ? "Hyväksytään…" : `Hyväksy kaikki ehdotukset (${items.filter((item) => !["accepted", "imported", "rejected", "failed"].includes(item.status) && (candidatesByItem.get(item.id)?.length ?? 0) > 0).length})`}
            </ArchiveCardButton>
          )}
          {(category === "board_game" || category === "rpg") && items.some((item) => !["accepted", "imported", "rejected", "failed"].includes(item.status)) && (
            <ArchiveCardButton onClick={handleSearchAllRecognized} active fullWidth disabled={busy}>
              {busy ? "Haetaan tuoterekisteristä…" : "Hae tunnistetut tuotteet tuoterekisteristä"}
            </ArchiveCardButton>
          )}
          <div className="max-h-[65vh] overflow-y-auto overscroll-contain pr-1 space-y-3">
            {items.map((item) => {
              const itemCandidates = candidatesByItem.get(item.id) ?? []
              const savedCandidateId = (item as any).selected_candidate_id as string | undefined
              const selectedCandidateId = selectedCandidateIds[item.id] ?? savedCandidateId
              const chosen = itemCandidates.find((candidate) => candidate.id === selectedCandidateId) ?? itemCandidates[0]
              const quantityValue = quantityDrafts[item.id] ?? String(item.parsed_data.quantity ?? 1)
              const quantityNumber = Number(quantityValue)
              const quantityChanged = category === "miniatures" && quantityNumber !== (item.parsed_data.quantity ?? 1)
              const quantityInvalid = category === "miniatures" && (!Number.isInteger(quantityNumber) || quantityNumber < 1 || quantityNumber > 999)
              const hasUnconfirmedSelection = (!!selectedCandidateIds[item.id] && selectedCandidateIds[item.id] !== savedCandidateId) || (Object.prototype.hasOwnProperty.call(selectedVersionIds, item.id) && selectedVersionIds[item.id] !== ((item as any).selected_version_id ?? "")) || quantityChanged || quantityInvalid
              const locked = item.status === "imported" || item.status === "rejected"
              return (
                <div key={item.id} className="rounded-lg border border-accent-gold/20 bg-background/40 p-3 space-y-3">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="font-medium text-sm">{item.parsed_data.name ?? item.raw_text}</div>
                      <div className="text-xs text-muted-foreground mt-1">Alkuperäinen rivi: {item.raw_text}</div>
                    </div>
                    <Badge variant="outline" className={item.status === "accepted" || item.status === "imported" ? "border-green-600/40" : item.status === "unmatched" ? "border-destructive/40" : ""}>
                      {item.status === "matched" ? "Ehdotus löytyi" : item.status === "needs_review" ? "Tarkista" : item.status === "unmatched" ? "Ei osumaa" : item.status === "accepted" ? "Hyväksytty" : item.status === "imported" ? "Lisätty" : item.status === "rejected" ? "Hylätty" : item.status}
                    </Badge>
                  </div>

                  {!locked && item.status !== "failed" && (
                    <div className="space-y-2">
                      <label className="block text-xs text-muted-foreground">
                        Tunnistettu nimi – voit korjata ennen uutta hakua
                        <input
                          value={searchTerms[item.id] ?? item.parsed_data.name ?? ""}
                          onChange={(event) => setSearchTerms((current) => ({ ...current, [item.id]: event.target.value }))}
                          disabled={busy}
                          className="mt-1 h-10 w-full rounded-md border border-input bg-background px-3 text-sm text-foreground"
                          placeholder="Muokkaa tuotteen nimeä"
                        />
                      </label>
                      <ArchiveCardButton onClick={() => handleSearchAgain(item)} active disabled={busy || !(searchTerms[item.id] ?? item.parsed_data.name ?? "").trim()} icon={busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <RefreshCw className="h-4 w-4" />}>
                        Hae tällä nimellä / päivitä ehdotukset
                      </ArchiveCardButton>
                    </div>
                  )}
                  {itemCandidates.length > 0 ? (
                    <div className="space-y-2">
                      {item.status === "accepted" && (
                        <div className="flex items-center gap-2 rounded-md border border-green-600/40 bg-green-600/10 px-3 py-2 text-sm text-green-700 dark:text-green-300">
                          <Check className="h-4 w-4 shrink-0" />
                          <span>Valittu osuma on hyväksytty</span>
                        </div>
                      )}
                      {itemCandidates.length > 1 ? (
                        <label className="block text-xs text-muted-foreground">
                          {item.status === "accepted" ? "Hyväksytty osuma (voit vaihtaa valintaa)" : "Valitse oikea tietokantaosuma"}
                          <select
                            value={chosen?.id ?? ""}
                            disabled={locked || busy}
                            onChange={(event) => setSelectedCandidateIds((current) => ({ ...current, [item.id]: event.target.value }))}
                            className={`mt-1 h-9 w-full rounded-md border px-2 text-sm text-foreground ${item.status === "accepted" ? "border-green-600/50 bg-green-600/5" : "border-input bg-background"}`}
                          >
                            {itemCandidates.map((candidate) => (
                              <option key={candidate.id} value={candidate.id}>
                                {candidate.candidate_data.name} {candidate.candidate_data.set ? `— ${candidate.candidate_data.set}` : ""} {candidate.candidate_data.factionName ? `— ${candidate.candidate_data.factionName}` : ""}
                              </option>
                            ))}
                          </select>
                        </label>
                      ) : (
                        <div className={`rounded-md border px-3 py-2 text-sm ${item.status === "accepted" ? "border-green-600/50 bg-green-600/5" : "border-transparent"}`}>
                          <div className="font-medium">{chosen?.candidate_data.name}</div>
                          <div className="text-xs text-muted-foreground">
                            {chosen?.candidate_data.set}{chosen?.candidate_data.factionName ? ` · ${chosen.candidate_data.factionName}` : ""}{chosen?.candidate_data.systemName ? ` · ${chosen.candidate_data.systemName}` : ""}
                            {typeof chosen?.candidate_data.modelCountMin === "number" && typeof chosen?.candidate_data.modelCountMax === "number" ? ` · ${chosen.candidate_data.modelCountMin}–${chosen.candidate_data.modelCountMax} models` : typeof chosen?.candidate_data.modelCountMin === "number" ? ` · ${chosen.candidate_data.modelCountMin}+ models` : ""}{typeof chosen?.candidate_data.basePoints === "number" && chosen.candidate_data.basePoints > 0 ? ` · ${chosen.candidate_data.basePoints} pts` : ""}
                          </div>
                        </div>
                      )}
                      {category === "miniatures" && !locked && item.status !== "failed" && (
                        <label className="block text-xs text-muted-foreground">
                          Kappalemäärä tähän yksikköön
                          <input
                            type="number"
                            min={1}
                            max={999}
                            step={1}
                            inputMode="numeric"
                            value={quantityValue}
                            onChange={(event) => setQuantityDrafts((current) => ({ ...current, [item.id]: event.target.value }))}
                            disabled={busy}
                            aria-invalid={quantityInvalid}
                            className={cn("mt-1 h-10 w-full rounded-md border bg-background px-3 text-sm text-foreground", quantityInvalid ? "border-destructive" : "border-input")}
                          />
                          <span className="mt-1 block">Tunnistettu määrä säilyy oletuksena. Voit muuttaa sitä ennen hyväksyntää.</span>
                        </label>
                      )}
                      {category === "board_game" && Array.isArray(chosen?.candidate_data.versions) && chosen.candidate_data.versions.length > 0 && (
                        <label className="block text-xs text-muted-foreground">
                          Valitse omistamasi painos
                          <select
                            value={selectedVersionIds[item.id] ?? (item as any).selected_version_id ?? ""}
                            disabled={locked || busy}
                            onChange={(event) => setSelectedVersionIds((current) => ({ ...current, [item.id]: event.target.value }))}
                            className="mt-1 h-10 w-full rounded-md border border-input bg-background px-2 text-sm text-foreground"
                          >
                            <option value="">En valitse painosta / peruspeli</option>
                            {chosen.candidate_data.versions.map((version: any) => (
                              <option key={version.id} value={version.id}>
                                {[version.name, version.year, version.publisher, version.language].filter(Boolean).join(" · ")}
                              </option>
                            ))}
                          </select>
                        </label>
                      )}
                      {chosen?.candidate_data.imageUrl && (
                        <div className="flex items-start gap-3 rounded-md border border-accent-gold/20 bg-background/30 p-2">
                          <div className="relative h-28 w-20 shrink-0 overflow-hidden rounded bg-black/20">
                            <Image
                              src={chosen.candidate_data.imageUrl}
                              alt={chosen.candidate_data.name ?? "Ehdotettu kortti"}
                              fill
                              sizes="80px"
                              unoptimized
                              className="object-contain"
                            />
                          </div>
                          <div className="min-w-0 text-xs text-muted-foreground">
                            <div className="font-medium text-foreground">{chosen.candidate_data.name}</div>
                            {chosen.candidate_data.set && <div className="mt-1">{chosen.candidate_data.set}</div>}
                            {chosen.candidate_data.collectorNumber && <div>Numero: {chosen.candidate_data.collectorNumber}</div>}
                            {chosen.candidate_data.rarity && <div>{chosen.candidate_data.rarity}</div>}
                          </div>
                        </div>
                      )}
                      {item.review_reason && item.status !== "accepted" && <p className="text-xs text-muted-foreground">{item.review_reason}</p>}
                    </div>
                  ) : (
                    <p className="text-sm text-muted-foreground">Tarkkaa tietokantaosumaa ei löytynyt. Korjaa tunnistettua nimeä yllä ja hae ehdotuksia uudelleen.</p>
                  )}

                  {item.error_message && <p className="text-xs text-destructive">{item.error_message}</p>}
                  {!locked && item.status !== "failed" && itemCandidates.length > 0 && (
                    <div className="flex flex-wrap gap-2">
                      {item.status !== "accepted" || hasUnconfirmedSelection ? (
                        <ArchiveCardButton onClick={() => handleDecision(item.id, "accept", selectedCandidateIds[item.id] ?? chosen?.id)} active disabled={busy} icon={<Check className="h-4 w-4" />}>{item.status === "accepted" ? (quantityChanged || quantityInvalid ? "Vahvista määrä" : "Vahvista uusi osuma") : "Hyväksy osuma"}</ArchiveCardButton>
                      ) : (
                        <span className="inline-flex items-center gap-1.5 rounded-md border border-green-600/40 px-3 py-2 text-xs font-medium text-green-700 dark:text-green-300">
                          <Check className="h-4 w-4" /> Hyväksytty – valmis lisättäväksi
                        </span>
                      )}
                      <ArchiveCardButton onClick={() => handleDecision(item.id, "reject")} disabled={busy} icon={<X className="h-4 w-4" />}>Hylkää rivi</ArchiveCardButton>
                    </div>
                  )}
                  {!locked && itemCandidates.length === 0 && item.status !== "failed" && (
                    <ArchiveCardButton onClick={() => handleDecision(item.id, "reject")} disabled={busy} icon={<X className="h-4 w-4" />}>Hylkää rivi</ArchiveCardButton>
                  )}
                </div>
              )
            })}
          </div>

          <div className="flex flex-col sm:flex-row gap-2 pt-2">
            <ArchiveCardButton onClick={handleCommit} active fullWidth disabled={busy || acceptedCount === 0 || committed} icon={busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Check className="h-4 w-4" />}>
              {busy ? "Lisätään…" : `Lisää hyväksytyt kokoelmaan (${acceptedCount})`}
            </ArchiveCardButton>
            <ArchiveCardButton onClick={() => { setBatchId(null); setItems([]); setCandidates([]); setSourceText(""); setImageFiles([]); setImagePreviews([]); setCommitted(false) }} fullWidth disabled={busy}>
              Uusi tuonti
            </ArchiveCardButton>
          </div>
          {pendingCount > 0 && <p className="text-xs text-muted-foreground">Vain hyväksytyt rivit lisätään. Tarkistamattomat ja hylätyt rivit ohitetaan.</p>}
        </div>
      )}
    </div>
  )
}
