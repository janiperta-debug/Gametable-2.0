"use client"

import { useCallback, useState } from "react"
import { useRouter } from "next/navigation"
import {
  ArchiveCard,
  ArchiveCardHeader,
  ArchiveCardTitle,
  ArchiveCardContent,
  ArchiveButton,
  ArchiveCardButton,
  ArchiveIconButton,
  archiveField,
} from "@/components/archive-frame"
import { ArchiveDivider } from "@/components/archive-divider"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Badge } from "@/components/ui/badge"
import { ArrowLeft, Search, ScanLine, Loader2, Plus, Minus, Star, Users, Clock, Puzzle } from "lucide-react"
import { useToast } from "@/hooks/use-toast"
import { addGameToCollection, type AddGameResult } from "@/app/actions/games"
import { saveRPGProductDetails } from "@/app/actions/rpg-products"
import { addCardToCollection, addManualTCGCard } from "@/app/actions/tcg"
import {
  addMiniatureToCollection,
  addUserMiniatureToCollection,
  createMiniatureArmy,
  getUserMiniatureArmies,
  type MiniatureArmyContext,
  type PaintStatus,
} from "@/app/actions/miniatures"
import { resolveMiniatureArmy } from "@/lib/miniatures/army-resolver"
import { useTranslations } from "@/lib/i18n"
import type { BGGSearchResult, BGGGameDetails } from "@/lib/types/database"
import type { TCGSearchResult } from "@/app/api/tcg/search/route"
import type { MiniatureSearchResult } from "@/app/api/miniatures/search/route"
import { getSearchResultId } from "@/lib/search-result-id"
import { BarcodeScanner } from "@/components/barcode-scanner"
import { ImportSection } from "@/components/import-section"

type GameCategory = "board_game" | "rpg" | "trading_card" | "miniature"

async function fetchWithTimeout(input: RequestInfo | URL, init: RequestInit = {}, timeoutMs = 12000) {
  const controller = new AbortController()
  const timeout = window.setTimeout(() => controller.abort(), timeoutMs)
  try {
    return await fetch(input, { ...init, signal: controller.signal })
  } finally {
    window.clearTimeout(timeout)
  }
}

// Union type for search results from different APIs
type SearchResult = BGGSearchResult | TCGSearchResult | MiniatureSearchResult
type GameDetails = BGGGameDetails | TCGSearchResult | MiniatureSearchResult

interface CategoryConfig {
  id: GameCategory
  image: string
  searchEndpoint: string
  detailsEndpoint: string
}

const categories: CategoryConfig[] = [
  { id: "board_game", image: "/images/category-board-games.png", searchEndpoint: "/api/bgg/search", detailsEndpoint: "/api/bgg/details" },
  { id: "rpg", image: "/images/category-rpg.png", searchEndpoint: "/api/rpgg/search", detailsEndpoint: "/api/rpgg/details" },
  { id: "trading_card", image: "/images/category-tcg.png", searchEndpoint: "/api/tcg/search", detailsEndpoint: "/api/tcg/details" },
  { id: "miniature", image: "/images/category-miniatures.png", searchEndpoint: "/api/miniatures/search", detailsEndpoint: "/api/miniatures/details" },
]

// A base game with its expansions nested underneath. `synthetic` means the base
// game itself was not in the search results (we inferred it from an expansion's
// baseGame link) — we still show it as a host so expansions never stand alone.
type BoardHost = {
  base: BGGSearchResult
  synthetic: boolean
  expansions: BGGSearchResult[]
}

function groupBoardResults(results: BGGSearchResult[]): BoardHost[] {
  const validResults = results.filter(
    (result): result is BGGSearchResult =>
      Boolean(result) &&
      Number.isFinite(result.id) &&
      typeof result.name === "string",
  )

  const hostsById = new Map<number, BoardHost>()
  const order: number[] = []

  const ensureHost = (base: BGGSearchResult, synthetic: boolean): BoardHost => {
    const existing = hostsById.get(base.id)
    if (existing) {
      if (!synthetic && existing.synthetic) {
        existing.base = base
        existing.synthetic = false
      }
      return existing
    }

    const host: BoardHost = { base, synthetic, expansions: [] }
    hostsById.set(base.id, host)
    order.push(base.id)
    return host
  }

  // First pass: real base games become hosts.
  for (const result of validResults) {
    if (result.type !== "expansion") ensureHost(result, false)
  }

  // Second pass: nest expansions under their base. If the API gives incomplete
  // base-game metadata, keep the expansion visible as its own fallback result.
  for (const result of validResults) {
    if (result.type !== "expansion") continue

    const baseId = result.baseGame?.bggId
    const baseName = result.baseGame?.name

    if (Number.isFinite(baseId) && typeof baseName === "string" && baseName.trim()) {
      const hadBase = hostsById.has(baseId)
      const base: BGGSearchResult = hostsById.get(baseId)?.base ?? {
        id: baseId,
        name: baseName,
        yearPublished: null,
        thumbnail: null,
        type: "base",
        baseGame: null,
      }
      ensureHost(base, !hadBase).expansions.push(result)
    } else {
      // No usable base info — show the expansion as its own host instead of
      // allowing malformed metadata to break the result list.
      ensureHost(result, false)
    }
  }

  return order.flatMap((id) => {
    const host = hostsById.get(id)
    return host ? [host] : []
  })
}

export default function AddGamePage() {
  const router = useRouter()
  const [selectedCategory, setSelectedCategory] = useState<GameCategory>("board_game")
  const [searchQuery, setSearchQuery] = useState("")
  const [searching, setSearching] = useState(false)
  const [barcodeScanning, setBarcodeScanning] = useState(false)
  const [barcodeCandidate, setBarcodeCandidate] = useState<string | null>(null)
  const [barcodeMappingHit, setBarcodeMappingHit] = useState(false)
  const [barcodeStatus, setBarcodeStatus] = useState<string | null>(null)
  const [searchResults, setSearchResults] = useState<SearchResult[]>([])
  const [addingGameId, setAddingGameId] = useState<number | string | null>(null)
  const [selectedGame, setSelectedGame] = useState<GameDetails | null>(null)
  const [tcgQuantity, setTcgQuantity] = useState(1)
  const [tcgGame, setTcgGame] = useState<"magic" | "pokemon" | "yugioh" | "lorcana" | "flesh-and-blood" | "one-piece" | "riftbound" | "digimon" | "gundam" | "star-wars-unlimited" | "dragon-ball-fusion-world">("magic")
  const [miniQuantity, setMiniQuantity] = useState(1)
  const [miniPaintStatus, setMiniPaintStatus] = useState<PaintStatus>("unpainted")
  const [miniatureArmies, setMiniatureArmies] = useState<MiniatureArmyContext[]>([])
  const [selectedArmy, setSelectedArmy] = useState<MiniatureArmyContext | null>(null)
  const [armyMode, setArmyMode] = useState<"idle" | "select" | "create">("idle")
  const [armyName, setArmyName] = useState("")
  const [armyLoading, setArmyLoading] = useState(false)
  const [loadingDetails, setLoadingDetails] = useState(false)
  const { toast } = useToast()
  const t = useTranslations()

  // Manual entry form state
  const [manualForm, setManualForm] = useState({
    name: "",
    year: "",
    minPlayers: "",
    maxPlayers: "",
    minPlaytime: "",
    maxPlaytime: "",
    description: "",
    imageUrl: "",
  })
  const [savingManual, setSavingManual] = useState(false)
  const [manualRpg, setManualRpg] = useState({
    name: "", gameSystem: "", productType: "", edition: "", publisher: "",
    authors: "", language: "", year: "", pageCount: "", isbn13: "",
    seriesName: "", physicalFormat: "", imageUrl: "", description: "",
  })
  const [savingManualRpg, setSavingManualRpg] = useState(false)
  const [manualMiniature, setManualMiniature] = useState({
    name: "", systemName: "", factionName: "", unitType: "", modelCount: "1",
    pointsTotal: "", paintStatus: "unpainted" as PaintStatus, imageUrl: "", notes: "",
  })
  const [savingManualMiniature, setSavingManualMiniature] = useState(false)
  const [manualTcg, setManualTcg] = useState({ name: "", setName: "", setCode: "", collectorNumber: "", rarity: "", language: "", imageUrl: "", quantity: "1", condition: "near_mint", foil: false })
  const [manualTcgSearch, setManualTcgSearch] = useState("")
  const [savingManualTcg, setSavingManualTcg] = useState(false)
  
  const categoryConfig = categories.find(c => c.id === selectedCategory)!

  const boardHosts =
    selectedCategory === "board_game"
      ? groupBoardResults(searchResults as BGGSearchResult[])
      : []

  const handleSearch = async (queryOverride?: string): Promise<SearchResult[]> => {
    const query = (queryOverride ?? searchQuery).trim()
    if (!query) return []

    setSearching(true)
    setSearchResults([])
    setSelectedGame(null)
    setBarcodeMappingHit(false)

    try {
      // TCG API uses 'q' parameter and needs 'game', BGG/RPGG use 'query'
      let url = ""
      if (selectedCategory === "trading_card") {
        url = `${categoryConfig.searchEndpoint}?q=${encodeURIComponent(query)}&game=${tcgGame}`
      } else {
        url = `${categoryConfig.searchEndpoint}?query=${encodeURIComponent(query)}`
      }
      const response = await fetchWithTimeout(url, {}, 12000)
      const data = await response.json()

      if (data.error) {
        throw new Error(data.error)
      }

      const results = (data.results || []) as SearchResult[]
      setSearchResults(results)
      return results
    } catch (error) {
      console.error("Search error:", error)
      toast({
        title: t("common.error"),
        description: t("collection.searchFailed"),
        variant: "destructive",
      })
      return []
    } finally {
      setSearching(false)
    }
  }

  const handleSelectGame = async (gameId: number | string) => {
    setLoadingDetails(true)
    setTcgQuantity(1) // Reset quantity for new selection
    setMiniQuantity(1)
    setMiniPaintStatus("unpainted")
    setMiniatureArmies([])
    setSelectedArmy(null)
    setArmyMode("idle")
    try {
      // For TCG, also pass game type
      // For TCG and miniatures, use the search result directly (already has all data)
      if (selectedCategory === "trading_card" || selectedCategory === "miniature") {
        const searchResult = searchResults.find(r => getSearchResultId(r) === gameId)
        if (searchResult) {
          // Ensure the game field is set for TCG cards
          if (selectedCategory === "trading_card") {
            (searchResult as TCGSearchResult).game = tcgGame
          }
          setSelectedGame(searchResult as GameDetails)
        }
        setLoadingDetails(false)
        return
      }
      
      // For board games and RPGs, fetch details from API
      const response = await fetch(`${categoryConfig.detailsEndpoint}?id=${gameId}`)
      const details = await response.json()
      
      if (details && (details.id !== undefined || details.name)) {
        setSelectedGame(details)
      }
    } catch (error) {
      console.error("Details error:", error)
      toast({
        title: t("common.error"),
        description: t("collection.detailsFailed"),
        variant: "destructive",
      })
    } finally {
      setLoadingDetails(false)
    }
  }

  const handleBarcodeDetected = useCallback(async (barcode: string) => {
    // Keep the scanner visible while the barcode is being resolved and added.
    // Previously we closed it immediately, which hid every error that happened
    // after the camera successfully read the barcode.
    setBarcodeCandidate(barcode)
    setBarcodeMappingHit(false)
    setBarcodeStatus(t("collection.barcodeRead", { barcode }))
    setSearching(true)

    try {
      if (selectedCategory !== "board_game" && selectedCategory !== "rpg") {
        throw new Error(t("collection.barcodeUnsupported"))
      }

      const resolveResponse = await fetchWithTimeout(
        `/api/barcode/resolve?barcode=${encodeURIComponent(barcode)}&category=${selectedCategory}`,
        {},
        12000,
      )
      const resolved = await resolveResponse.json()

      if (!resolveResponse.ok) {
        throw new Error(resolved?.error || t("collection.barcodeResolveFailed"))
      }

      let gameId: string | number | null = null

      if (resolved.resolved && resolved.externalGameId) {
        setBarcodeStatus(
          resolved.source === "mapping"
            ? t("collection.barcodeFoundCatalog")
            : t("collection.barcodeFoundExternal"),
        )
        gameId = resolved.externalGameId

        if (resolved.source === "mapping") {
          setBarcodeCandidate(null)
          setBarcodeMappingHit(true)
        }
      } else {
        const suggestedQuery = resolved.suggestedQuery || resolved.providerResult?.name

        if (suggestedQuery) {
          setBarcodeStatus(t("collection.barcodeRecognized", { name: suggestedQuery }))
          setSearchQuery(suggestedQuery)
          const results = await handleSearch(suggestedQuery)
          const firstResult = results[0]
          if (firstResult) {
            gameId = getSearchResultId(firstResult)
          }
        }
      }

      if (gameId === null) {
        setBarcodeStatus(t("collection.barcodeNotFound"))
        setSearchQuery(barcode)
        throw new Error(t("collection.barcodeNotFoundError"))
      }

      // Keep the complete barcode flow in this page: resolve -> details -> the
      // same server action used by the normal "Add to collection" button.
      const config = categories.find((category) => category.id === selectedCategory)
      if (!config) throw new Error(t("collection.categoryNotFound"))

      setBarcodeStatus(t("collection.barcodeGetDetails"))
      const detailsResponse = await fetchWithTimeout(
        `${config.detailsEndpoint}?id=${encodeURIComponent(String(gameId))}`,
        {},
        15000,
      )
      const details = await detailsResponse.json()

      if (!detailsResponse.ok || !details?.id || !details?.name) {
        throw new Error(details?.error || t("collection.gameDetailsFailed"))
      }

      setSelectedGame(details as GameDetails)
      setLoadingDetails(false)
      setBarcodeStatus(t("collection.barcodeAdding", { name: details.name }))

      const result = await addGameToCollection(
        details as BGGGameDetails,
        "owned",
        selectedCategory,
      )

      if (result.error) {
        throw new Error(result.error)
      }

      setBarcodeCandidate(null)
      toast({
        title: t("common.success"),
        description: `${details.name} ${t("collection.addedToCollection")}`,
      })
      setBarcodeScanning(false)
      router.push("/collection")
    } catch (error) {
      console.error("Barcode add error:", error)
      const message =
        error instanceof DOMException && error.name === "AbortError"
          ? t("collection.barcodeTimeout")
          : error instanceof Error
            ? error.message
            : t("collection.barcodeFailed")
      setBarcodeStatus(message)
      toast({
        title: t("common.error"),
        description: message,
        variant: "destructive",
      })
    } finally {
      setSearching(false)
    }
  }, [handleSearch, selectedCategory, t, toast, router])

  const handleCreateMiniatureArmy = async () => {
    const miniature = selectedGame as MiniatureSearchResult | null
    if (!miniature?.factionId || !armyName.trim()) return
    setArmyLoading(true)
    try {
      const result = await createMiniatureArmy(armyName, miniature.factionId)
      if (!result.success || !result.data) throw new Error(result.error)
      setSelectedArmy(result.data)
      setArmyMode("idle")
      setArmyName("")
      toast({ title: t("common.success"), description: t("collection.armySelected", { name: result.data.name }) })
    } catch (error) {
      toast({ title: t("common.error"), description: error instanceof Error ? error.message : t("collection.createArmyFailed"), variant: "destructive" })
    } finally {
      setArmyLoading(false)
    }
  }

  const handleAddGame = async () => {
    if (!selectedGame) return
    
    setAddingGameId(getSearchResultId(selectedGame))

    try {
      let result: AddGameResult

      if (selectedCategory === "trading_card") {
        // Use TCG-specific action
        const tcgResult = await addCardToCollection(selectedGame as TCGSearchResult, tcgQuantity, "owned")
        result = tcgResult.success ? {} : { error: tcgResult.error }
      } else if (selectedCategory === "miniature") {
        const miniature = selectedGame as MiniatureSearchResult
        if (!selectedArmy) {
          setArmyLoading(true)
          const armiesResult = await getUserMiniatureArmies()
          if (!armiesResult.success) throw new Error(armiesResult.error)
          const resolution = resolveMiniatureArmy(miniature.factionId, armiesResult.data)
          setMiniatureArmies(resolution.candidates)
          if (resolution.kind === "create") {
            setArmyMode("create")
            setArmyLoading(false)
            result = { error: t("collection.createArmyBeforeAdd") }
            return
          }
          if (resolution.kind === "select") {
            setArmyMode("select")
            setArmyLoading(false)
            result = { error: t("collection.selectArmyBeforeAdd") }
            return
          }
          setSelectedArmy(resolution.army)
          setArmyMode("idle")
          setArmyLoading(false)
          const miniResult = await addMiniatureToCollection(miniature, miniQuantity, miniPaintStatus, "owned", false, resolution.army)
          result = miniResult.success ? {} : { error: miniResult.error }
        } else {
          const miniResult = await addMiniatureToCollection(miniature, miniQuantity, miniPaintStatus, "owned", false, selectedArmy)
          result = miniResult.success ? {} : { error: miniResult.error }
        }
      } else {
        // Use general game action
        result = await addGameToCollection(selectedGame as BGGGameDetails, "owned", selectedCategory)
      }

      if (result.error) {
        toast({
          title: t("common.error"),
          description: result.error,
          variant: "destructive",
        })
      } else {
        toast({
          title: t("common.success"),
          description: `${selectedGame.name} ${t("collection.addedToCollection")}`,
        })
        router.push("/collection")
      }
    } catch (error) {
      console.error("Add game error:", error)
      toast({
        title: t("common.error"),
        description: t("collection.addFailed"),
        variant: "destructive",
      })
    } finally {
      setAddingGameId(null)
    }
  }

  const handleManualSubmit = async () => {
    console.log("handleManualSubmit called with:", manualForm, "category:", selectedCategory)
    
    if (!manualForm.name.trim()) {
      toast({
        title: t("common.error"),
        description: t("collection.nameRequired"),
        variant: "destructive",
      })
      return
    }

    setSavingManual(true)

    try {
      const gameDetails: BGGGameDetails = {
        id: Date.now(), // Temporary ID for manual entries
        name: manualForm.name.trim(),
        yearPublished: manualForm.year ? parseInt(manualForm.year, 10) : null,
        minPlayers: manualForm.minPlayers ? parseInt(manualForm.minPlayers, 10) : null,
        maxPlayers: manualForm.maxPlayers ? parseInt(manualForm.maxPlayers, 10) : null,
        minPlaytime: manualForm.minPlaytime ? parseInt(manualForm.minPlaytime, 10) : null,
        maxPlaytime: manualForm.maxPlaytime ? parseInt(manualForm.maxPlaytime, 10) : null,
        description: manualForm.description || null,
        rating: null,
        image: manualForm.imageUrl || null,
        thumbnail: manualForm.imageUrl || null,
      }

      console.log("Calling addGameToCollection with:", gameDetails)
      const result = await addGameToCollection(gameDetails, "owned", selectedCategory, true)
      console.log("addGameToCollection result:", result)

      if (result.error) {
        toast({
          title: t("common.error"),
          description: result.error,
          variant: "destructive",
        })
      } else {
        toast({
          title: t("common.success"),
          description: `${manualForm.name} ${t("collection.addedToCollection")}`,
        })
        router.push("/collection")
      }
    } catch (error) {
      console.error("Manual add error:", error)
      toast({
        title: t("common.error"),
        description: t("collection.addFailed"),
        variant: "destructive",
      })
    } finally {
      setSavingManual(false)
    }
  }

  const handleManualRpgSubmit = async () => {
    if (!manualRpg.name.trim()) {
      toast({ title: t("common.error"), description: t("collection.nameRequired"), variant: "destructive" })
      return
    }
    const year = manualRpg.year.trim() ? Number(manualRpg.year) : null
    const pageCount = manualRpg.pageCount.trim() ? Number(manualRpg.pageCount) : null
    if ((year !== null && (!Number.isInteger(year) || year < 0 || year > 9999)) ||
        (pageCount !== null && (!Number.isInteger(pageCount) || pageCount < 1))) {
      toast({ title: t("common.error"), description: t("collection.rpgInvalidNumbers"), variant: "destructive" })
      return
    }

    setSavingManualRpg(true)
    try {
      const result = await addGameToCollection({
        id: Date.now(),
        name: manualRpg.name.trim(),
        yearPublished: year,
        minPlayers: null,
        maxPlayers: null,
        minPlaytime: null,
        maxPlaytime: null,
        rating: null,
        image: manualRpg.imageUrl.trim() || null,
        thumbnail: manualRpg.imageUrl.trim() || null,
        description: manualRpg.description.trim() || null,
        gameSystem: manualRpg.gameSystem.trim() || null,
      }, "owned", "rpg", true)

      if (result.error || !result.gameId) throw new Error(result.error || t("collection.addFailed"))

      const detailsResult = await saveRPGProductDetails(result.gameId, {
        product_type: manualRpg.productType,
        edition: manualRpg.edition,
        publisher: manualRpg.publisher,
        authors: manualRpg.authors.split(",").map((value) => value.trim()).filter(Boolean),
        language: manualRpg.language,
        page_count: pageCount,
        isbn_13: manualRpg.isbn13,
        series_name: manualRpg.seriesName,
        physical_format: manualRpg.physicalFormat,
      })

      if (!detailsResult.success) {
        toast({ title: t("common.success"), description: t("collection.rpgAddedDetailsWarning"), variant: "default" })
      } else {
        toast({ title: t("common.success"), description: manualRpg.name.trim() + " " + t("collection.addedToCollection") })
      }
      router.push("/collection")
    } catch (error) {
      toast({ title: t("common.error"), description: error instanceof Error ? error.message : t("collection.addFailed"), variant: "destructive" })
    } finally {
      setSavingManualRpg(false)
    }
  }

  const handleManualMiniatureSubmit = async () => {
    if (!manualMiniature.name.trim()) {
      toast({ title: t("common.error"), description: t("collection.nameRequired"), variant: "destructive" })
      return
    }
    const modelCount = Number(manualMiniature.modelCount)
    const pointsTotal = manualMiniature.pointsTotal.trim() ? Number(manualMiniature.pointsTotal) : null
    if (!Number.isInteger(modelCount) || modelCount < 1 || (pointsTotal !== null && (!Number.isInteger(pointsTotal) || pointsTotal < 0))) {
      toast({ title: t("common.error"), description: t("collection.miniatureInvalidNumbers"), variant: "destructive" })
      return
    }

    setSavingManualMiniature(true)
    try {
      const result = await addUserMiniatureToCollection({
        name: manualMiniature.name,
        systemName: manualMiniature.systemName,
        factionName: manualMiniature.factionName,
        unitType: manualMiniature.unitType,
        modelCount,
        pointsTotal,
        paintStatus: manualMiniature.paintStatus,
        imageUrl: manualMiniature.imageUrl,
        notes: manualMiniature.notes,
      })
      if (!result.success) throw new Error(result.error || t("collection.addFailed"))
      toast({ title: t("common.success"), description: manualMiniature.name + " " + t("collection.addedToCollection") })
      router.push("/collection")
    } catch (error) {
      toast({ title: t("common.error"), description: error instanceof Error ? error.message : t("collection.addFailed"), variant: "destructive" })
    } finally {
      setSavingManualMiniature(false)
    }
  }

  const handleCategoryChange = (category: GameCategory) => {
    setSelectedCategory(category)
    setSearchResults([])
    setSelectedGame(null)
    setSearchQuery("")
    setBarcodeCandidate(null)
    setBarcodeMappingHit(false)
    setParsedItems([])
    setBulkText("")
  }

  return (
    <div className="min-h-screen room-environment">
      <main className="container mx-auto px-4 py-8">
        <div className="max-w-2xl mx-auto">
          {/* Header */}
          <div className="flex items-center gap-4 mb-8">
            <ArchiveButton icon={<ArrowLeft className="h-4 w-4" />} onClick={() => router.back()}>
              {t("collection.back")}
            </ArchiveButton>
            <h1 className="ornate-text font-heading text-3xl font-bold">{t("collection.addGame")}</h1>
          </div>

          {/* Category Selector */}
          <ArchiveCard className="mb-6">
            <ArchiveCardHeader>
              <ArchiveCardTitle>{t("collection.selectCategory")}</ArchiveCardTitle>
            </ArchiveCardHeader>
            <ArchiveCardContent>
              <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
                {categories.map(({ id, image }) => (
                  <button
                    key={id}
                    type="button"
                    aria-pressed={selectedCategory === id}
                    onClick={() => handleCategoryChange(id)}
                    className={`group relative flex min-h-[150px] flex-col items-center justify-center rounded-xl px-3 py-4 text-center transition-all duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--archive-gold,#d9b65c)]/70 ${
                      selectedCategory === id
                        ? "bg-[var(--archive-gold,#d9b65c)]/10 ring-2 ring-[var(--archive-gold,#d9b65c)]/80 shadow-[0_0_24px_rgba(217,182,92,0.22)]"
                        : "bg-black/10 ring-1 ring-[var(--archive-gold,#d9b65c)]/20 hover:bg-[var(--archive-gold,#d9b65c)]/5 hover:ring-[var(--archive-gold,#d9b65c)]/45"
                    }`}
                  >
                    <img
                      src={image}
                      alt={t(`collection.${id === "board_game" ? "boardGames" : id === "rpg" ? "rpgs" : id === "trading_card" ? "tradingCards" : "miniatures"}`)}
                      className="h-24 w-full object-contain drop-shadow-[0_6px_10px_rgba(0,0,0,0.35)] transition-transform duration-200 group-hover:scale-105"
                    />
                    <span className="mt-2 font-cinzel text-sm font-semibold text-foreground">
                      {t(`collection.${id === "board_game" ? "boardGames" : id === "rpg" ? "rpgs" : id === "trading_card" ? "tradingCards" : "miniatures"}`)}
                    </span>
                  </button>
                ))}
              </div>
            </ArchiveCardContent>
          </ArchiveCard>

          <ArchiveCard>
            <ArchiveCardContent className="pt-6 space-y-6">
              <ImportSection
                selectedCategory={
                  selectedCategory === "board_game"
                    ? "board-games"
                    : selectedCategory === "rpg"
                      ? "rpgs"
                      : selectedCategory === "trading_card"
                        ? "trading-cards"
                        : "miniatures"
                }
                tcgGame={tcgGame}
                onTcgGameChange={(game) => {
                  setTcgGame(game)
                  setSearchResults([])
                  setSelectedGame(null)
                }}
                embedded
                onImportComplete={() => router.push("/collection")}
              />

              {(selectedCategory === "board_game" || selectedCategory === "rpg") && (
                <div className="space-y-4 border-t border-accent-gold/20 pt-5">
                  {!barcodeScanning ? (
                    <ArchiveButton
                      type="button"
                      onClick={() => setBarcodeScanning(true)}
                      icon={<ScanLine className="h-4 w-4" />}
                      fullWidth
                    >
                      {t("collection.scanBarcode")}
                    </ArchiveButton>
                  ) : (
                    <BarcodeScanner
                      onDetected={handleBarcodeDetected}
                      onClose={() => {
                        setBarcodeScanning(false)
                        setBarcodeStatus(null)
                      }}
                      externalStatus={barcodeStatus}
                    />
                  )}

                  {barcodeMappingHit && selectedGame && (
                    <div className="flex items-center gap-2 rounded-lg border border-accent-gold/20 bg-accent-gold/5 px-3 py-2">
                      <span className="text-sm text-accent-gold" aria-hidden="true">✓</span>
                      <p className="text-xs text-muted-foreground font-body">
                        Viivakoodi tunnistettu GameTablen omasta varmistetusta tunnistuksesta.
                      </p>
                    </div>
                  )}

                  {barcodeCandidate && selectedGame && (
                    <div className="flex items-center justify-between gap-3 rounded-lg border border-accent-gold/20 bg-accent-gold/5 px-3 py-2">
                      <p className="text-xs text-muted-foreground font-body">
                        {t("collection.barcodeConfirmPrompt")}
                      </p>
                      <ArchiveButton
                        type="button"
                        onClick={async () => {
                          try {
                            const response = await fetch("/api/barcode/confirm", {
                              method: "POST",
                              headers: { "Content-Type": "application/json" },
                              body: JSON.stringify({
                                barcode: barcodeCandidate,
                                category: selectedCategory,
                                externalGameId: String((selectedGame as BGGGameDetails).id),
                              }),
                            })
                            const data = await response.json()
                            if (!response.ok) throw new Error(data.error || t("collection.verifyFailed"))
                            setBarcodeCandidate(null)
                            toast({ title: t("common.success"), description: t("collection.barcodeConfirmed") })
                          } catch (error) {
                            toast({
                              title: t("common.error"),
                              description: error instanceof Error ? error.message : t("collection.barcodeConfirmFailed"),
                              variant: "destructive",
                            })
                          }
                        }}
                        className="shrink-0"
                      >
                        {t("collection.confirm")}
                      </ArchiveButton>
                    </div>
                  )}
                </div>
              )}



                  {/* Selected Game Preview */}
                  {selectedGame && (
                    <div className="p-4 rounded-lg border border-accent-gold/30 bg-accent-gold/5">
                      <div className="flex gap-4">
                        {(selectedGame as BGGGameDetails).thumbnail || (selectedGame as TCGSearchResult).thumbnailUrl ? (
                          <img
                            src={(selectedGame as BGGGameDetails).thumbnail || (selectedGame as TCGSearchResult).thumbnailUrl || ""}
                            alt={selectedGame.name}
                            className="w-24 h-24 object-cover rounded"
                          />
                        ) : null}
                        <div className="flex-1 min-w-0">
                          <h3 className="font-heading font-semibold text-xl text-accent-gold">{selectedGame.name}</h3>
                          <div className="flex flex-wrap gap-2 mt-2">
                            {/* Board game / RPG specific badges */}
                            {selectedCategory !== "trading_card" && (selectedGame as BGGGameDetails).yearPublished && (
                              <Badge variant="outline" className="text-xs border-accent-gold/30">
                                {(selectedGame as BGGGameDetails).yearPublished}
                              </Badge>
                            )}
                            {selectedCategory !== "trading_card" && (selectedGame as BGGGameDetails).rating && (
                              <Badge variant="outline" className="text-xs border-accent-gold/30">
                                <Star className="h-3 w-3 mr-1 fill-accent-gold text-accent-gold" />
                                {(selectedGame as BGGGameDetails).rating}
                              </Badge>
                            )}
                            {selectedCategory !== "trading_card" && (selectedGame as BGGGameDetails).minPlayers && (selectedGame as BGGGameDetails).maxPlayers && (
                              <Badge variant="outline" className="text-xs border-accent-gold/30">
                                <Users className="h-3 w-3 mr-1" />
                                {(selectedGame as BGGGameDetails).minPlayers}-{(selectedGame as BGGGameDetails).maxPlayers}
                              </Badge>
                            )}
                            {selectedCategory !== "trading_card" && (selectedGame as BGGGameDetails).minPlaytime && (
                              <Badge variant="outline" className="text-xs border-accent-gold/30">
                                <Clock className="h-3 w-3 mr-1" />
                                {(selectedGame as BGGGameDetails).minPlaytime}-{(selectedGame as BGGGameDetails).maxPlaytime || (selectedGame as BGGGameDetails).minPlaytime}m
                              </Badge>
                            )}
                            {/* TCG specific badges */}
                            {selectedCategory === "trading_card" && (selectedGame as TCGSearchResult).set && (
                              <Badge variant="outline" className="text-xs border-accent-gold/30">
                                {(selectedGame as TCGSearchResult).set}
                              </Badge>
                            )}
                            {selectedCategory === "trading_card" && (selectedGame as TCGSearchResult).rarity && (
                              <Badge variant="outline" className="text-xs border-accent-gold/30">
                                {(selectedGame as TCGSearchResult).rarity}
                              </Badge>
                            )}
                            {selectedCategory === "trading_card" && (selectedGame as TCGSearchResult).type && (
                              <Badge variant="outline" className="text-xs border-accent-gold/30">
                                {(selectedGame as TCGSearchResult).type}
                              </Badge>
                            )}
                            {selectedCategory === "trading_card" && (selectedGame as TCGSearchResult).price && (
                              <Badge variant="outline" className="text-xs border-accent-gold/30 text-green-500">
                                ${(selectedGame as TCGSearchResult).price?.toFixed(2)}
                              </Badge>
                            )}
                            {/* Miniature specific badges */}
                            {selectedCategory === "miniature" && (selectedGame as MiniatureSearchResult).factionName && (
                              <Badge variant="outline" className="text-xs border-accent-gold/30">
                                {(selectedGame as MiniatureSearchResult).factionName}
                              </Badge>
                            )}
                            {selectedCategory === "miniature" && (selectedGame as MiniatureSearchResult).systemName && (
                              <Badge variant="outline" className="text-xs border-accent-gold/30">
                                {(selectedGame as MiniatureSearchResult).systemName}
                              </Badge>
                            )}
                            {selectedCategory === "miniature" && ((selectedGame as MiniatureSearchResult).pointsLabel || (selectedGame as MiniatureSearchResult).basePoints != null) && (
                              <Badge variant="outline" className="text-xs border-accent-gold/30">
                                {(selectedGame as MiniatureSearchResult).pointsLabel || `${(selectedGame as MiniatureSearchResult).basePoints} pts`}
                              </Badge>
                            )}
                            {selectedCategory === "miniature" && (selectedGame as MiniatureSearchResult).modelCountMin && (
                              <Badge variant="outline" className="text-xs border-accent-gold/30">
                                {(selectedGame as MiniatureSearchResult).modelCountMin} models
                              </Badge>
                            )}
                          </div>
                          {selectedGame.description && (
                            <p className="mt-3 text-sm text-muted-foreground line-clamp-3 font-body">
                              {selectedGame.description.replace(/<[^>]*>/g, '')}
                            </p>
                          )}
                        </div>
                      </div>
                      {/* Quantity selector for TCG */}
                      {selectedCategory === "trading_card" && (
                        <div className="flex items-center gap-3 mt-4 pt-4 border-t border-accent-gold/20">
                          <Label className="text-accent-gold font-cinzel text-sm">{t("collection.quantity") || "Quantity"}:</Label>
                          <div className="flex items-center gap-2">
                            <ArchiveIconButton
                              type="button"
                              aria-label={t("collection.decrease") || "Decrease"}
                              onClick={() => setTcgQuantity(Math.max(1, tcgQuantity - 1))}
                              icon={<Minus className="h-4 w-4" />}
                            />
                            <Input
                              type="number"
                              min="1"
                              value={tcgQuantity}
                              onChange={(e) => setTcgQuantity(Math.max(1, parseInt(e.target.value) || 1))}
                              className="w-16 h-8 text-center"
                            />
                            <ArchiveIconButton
                              type="button"
                              aria-label={t("collection.increase") || "Increase"}
                              onClick={() => setTcgQuantity(tcgQuantity + 1)}
                              icon={<Plus className="h-4 w-4" />}
                            />
                          </div>
                        </div>
                      )}
                      {/* Miniature quantity and paint status */}
                      {selectedCategory === "miniature" && (
                        <div className="flex flex-wrap items-center gap-4 mt-4 pt-4 border-t border-accent-gold/20">
                          <div className="flex items-center gap-2">
                            <Label className="text-accent-gold font-cinzel text-sm">{t("collection.quantity") || "Quantity"}:</Label>
                            <div className="flex items-center gap-1">
                              <ArchiveIconButton
                                type="button"
                                aria-label={t("collection.decrease") || "Decrease"}
                                onClick={() => setMiniQuantity(Math.max(1, miniQuantity - 1))}
                                icon={<Minus className="h-4 w-4" />}
                              />
                              <Input
                                type="number"
                                min="1"
                                value={miniQuantity}
                                onChange={(e) => setMiniQuantity(Math.max(1, parseInt(e.target.value) || 1))}
                                className="w-16 h-8 text-center"
                              />
                              <ArchiveIconButton
                                type="button"
                                aria-label={t("collection.increase") || "Increase"}
                                onClick={() => setMiniQuantity(miniQuantity + 1)}
                                icon={<Plus className="h-4 w-4" />}
                              />
                            </div>
                          </div>
                          <div className="flex items-center gap-2">
                            <Label className="text-accent-gold font-cinzel text-sm">{t("collection.paintStatus") || "Paint Status"}:</Label>
                            <select
                              value={miniPaintStatus}
                              onChange={(e) => setMiniPaintStatus(e.target.value as PaintStatus)}
                              className="h-8 rounded-md border border-input bg-background px-2 text-sm font-body"
                            >
                              <option value="unpainted">{t("collection.unpainted") || "Unpainted"}</option>
                              <option value="primed">{t("collection.primed") || "Primed"}</option>
                              <option value="in_progress">{t("collection.inProgress") || "In Progress"}</option>
                              <option value="painted">{t("collection.painted") || "Painted"}</option>
                              <option value="based">{t("collection.based") || "Based"}</option>
                            </select>
                          </div>
                        </div>
                      )}
                      {selectedCategory === "miniature" && armyMode !== "idle" && (
                        <div className="mt-4 rounded border border-accent-gold/20 p-3 space-y-2">
                          {armyMode === "select" ? (
                            <>
                              <Label className="text-accent-gold font-cinzel text-sm">{t("collection.armyContext")}</Label>
                              <select
                                value={selectedArmy?.id ?? ""}
                                onChange={(event) => setSelectedArmy(miniatureArmies.find((army) => army.id === event.target.value) ?? null)}
                                className="h-9 w-full rounded-md border border-input bg-background px-2 text-sm"
                              >
                                <option value="">{t("collection.selectArmy")}</option>
                                {miniatureArmies.map((army) => <option key={army.id} value={army.id}>{army.name}</option>)}
                              </select>
                            </>
                          ) : (
                            <>
                              <Label className="text-accent-gold font-cinzel text-sm">{t("collection.createArmyContext")}</Label>
                              <div className="flex gap-2">
                                <Input value={armyName} onChange={(event) => setArmyName(event.target.value)} placeholder={t("collection.armyNamePlaceholder")} />
                                <ArchiveButton type="button" onClick={handleCreateMiniatureArmy} disabled={armyLoading || !armyName.trim()}>
                                  {armyLoading ? <Loader2 className="h-4 w-4 animate-spin" />  : t("collection.create")}
                                </ArchiveButton>
                              </div>
                            </>
                          )}
                        </div>
                      )}
                      <div className={`flex justify-end gap-3 mt-4 ${selectedCategory !== "trading_card" && selectedCategory !== "miniature" ? "pt-4 border-t border-accent-gold/20" : ""}`}>
                        <ArchiveButton onClick={() => setSelectedGame(null)}>
                          {t("common.cancel")}
                        </ArchiveButton>
                        <ArchiveButton
                          onClick={handleAddGame}
                          disabled={addingGameId === getSearchResultId(selectedGame) || (selectedCategory === "miniature" && armyMode !== "idle" && !selectedArmy)}
                          icon={
                            addingGameId === getSearchResultId(selectedGame) ? (
                              <Loader2 className="h-4 w-4 animate-spin" />
                            ) : (
                              <Plus className="h-4 w-4" />
                            )
                          }
                        >
                          {t("collection.addToCollection")}
                        </ArchiveButton>
                      </div>
                    </div>
                  )}



{selectedCategory === "trading_card" ? (
                <div className="mt-6 border-t border-accent-gold/20 pt-5 space-y-5">
                  <div>
                    <h2 className="font-cinzel text-lg text-accent-gold">{t("collection.manualCardTitle")}</h2>
                    <p className="mt-2 text-sm text-muted-foreground font-body">{t("collection.manualCardDescription")}</p>
                  </div>
                  <div className="flex gap-2">
                    <Input value={manualTcgSearch} onChange={(e) => setManualTcgSearch(e.target.value)} placeholder={t("collection.searchCardPlaceholder")} className={archiveField}
                      onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); handleSearch(manualTcgSearch) } }} />
                    <ArchiveButton type="button" onClick={() => handleSearch(manualTcgSearch)} disabled={!manualTcgSearch.trim() || searching} icon={searching ? <Loader2 className="h-4 w-4 animate-spin" /> : <Search className="h-4 w-4" />}>{t("collection.search")}</ArchiveButton>
                  </div>
                  <p className="text-xs text-muted-foreground">{t("collection.cardSearchHelp")}</p>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div><Label className="text-accent-gold font-cinzel text-sm">{t("collection.cardName")} *</Label><Input value={manualTcg.name} onChange={(e) => setManualTcg({...manualTcg,name:e.target.value})} placeholder={t("collection.cardNamePlaceholder")} className={archiveField}/></div>
                    <div><Label className="text-accent-gold font-cinzel text-sm">{t("collection.setName")}</Label><Input value={manualTcg.setName} onChange={(e) => setManualTcg({...manualTcg,setName:e.target.value})} placeholder={t("collection.setNamePlaceholder")} className={archiveField}/></div>
                    <div><Label className="text-accent-gold font-cinzel text-sm">{t("collection.setCode")}</Label><Input value={manualTcg.setCode} onChange={(e) => setManualTcg({...manualTcg,setCode:e.target.value})} className={archiveField}/></div>
                    <div><Label className="text-accent-gold font-cinzel text-sm">{t("collection.collectorNumber")}</Label><Input value={manualTcg.collectorNumber} onChange={(e) => setManualTcg({...manualTcg,collectorNumber:e.target.value})} className={archiveField}/></div>
                    <div><Label className="text-accent-gold font-cinzel text-sm">{t("collection.rarity")}</Label><Input value={manualTcg.rarity} onChange={(e) => setManualTcg({...manualTcg,rarity:e.target.value})} className={archiveField}/></div>
                    <div><Label className="text-accent-gold font-cinzel text-sm">{t("collection.language")}</Label><Input value={manualTcg.language} onChange={(e) => setManualTcg({...manualTcg,language:e.target.value})} placeholder={t("collection.languagePlaceholder")} className={archiveField}/></div>
                    <div><Label className="text-accent-gold font-cinzel text-sm">{t("collection.imageUrl")}</Label><Input value={manualTcg.imageUrl} onChange={(e) => setManualTcg({...manualTcg,imageUrl:e.target.value})} placeholder="https://…" className={archiveField}/></div>
                    <div><Label className="text-accent-gold font-cinzel text-sm">{t("collection.quantity")}</Label><Input type="number" min="1" value={manualTcg.quantity} onChange={(e) => setManualTcg({...manualTcg,quantity:e.target.value})} className={archiveField}/></div>
                    <div><Label className="text-accent-gold font-cinzel text-sm">{t("collection.condition")}</Label><select value={manualTcg.condition} onChange={(e) => setManualTcg({...manualTcg,condition:e.target.value})} className={"h-10 w-full rounded-md border px-3 bg-background/40 " + archiveField}><option value="near_mint">{t("collection.nearMint")}</option><option value="lightly_played">{t("collection.lightlyPlayed")}</option><option value="moderately_played">{t("collection.moderatelyPlayed")}</option><option value="heavily_played">{t("collection.heavilyPlayed")}</option><option value="damaged">{t("collection.damaged")}</option></select></div>
                    <label className="flex items-center gap-2 self-end text-sm text-foreground pb-2"><input type="checkbox" checked={manualTcg.foil} onChange={(e) => setManualTcg({...manualTcg,foil:e.target.checked})}/>{t("collection.foil")}</label>
                  </div>
                  <div className="flex justify-end">
                    <ArchiveButton type="button" disabled={savingManualTcg || !manualTcg.name.trim() || Number(manualTcg.quantity) < 1}
                      onClick={async () => {
                        setSavingManualTcg(true)
                        try {
                          const result = await addManualTCGCard({ game: tcgGame, name: manualTcg.name, setName: manualTcg.setName, setCode: manualTcg.setCode, collectorNumber: manualTcg.collectorNumber, rarity: manualTcg.rarity, language: manualTcg.language, imageUrl: manualTcg.imageUrl, quantity: Math.floor(Number(manualTcg.quantity)), condition: manualTcg.condition, foil: manualTcg.foil })
                          if (!result.success) throw new Error(result.error || t("collection.cardAddFailed"))
                          toast({title:t("common.success"),description:manualTcg.name + " " + t("collection.gameAdded")})
                          router.push("/collection")
                        } catch (error) {
                          toast({title:t("common.error"),description:error instanceof Error ? error.message : t("collection.cardAddFailed"),variant:"destructive"})
                        } finally { setSavingManualTcg(false) }
                      }}
                      icon={savingManualTcg ? <Loader2 className="h-4 w-4 animate-spin"/> : <Plus className="h-4 w-4"/>}>{savingManualTcg ? t("collection.addingCard") : t("collection.addCard")}</ArchiveButton>
                  </div>
                </div>
              ) : selectedCategory === "rpg" ? (
                <div className="mt-6 border-t border-accent-gold/20 pt-5">
                  <div className="space-y-5">
                    <div>
                      <h2 className="font-cinzel text-lg font-semibold tracking-wider text-accent-gold">{t("collection.manualRpgTitle")}</h2>
                      <p className="mt-2 font-body text-sm text-muted-foreground">{t("collection.manualRpgDescription")}</p>
                    </div>
                    <div>
                      <Label htmlFor="manualRpgName" className="text-accent-gold font-cinzel text-sm">{t("collection.gameName")} *</Label>
                      <Input id="manualRpgName" value={manualRpg.name} onChange={(e) => setManualRpg({...manualRpg,name:e.target.value})} placeholder={t("collection.rpgNamePlaceholder")} className={`mt-1 font-body ${archiveField}`}/>
                    </div>
                    <div className="grid grid-cols-2 gap-4">
                      <div><Label htmlFor="manualRpgSystem" className="text-accent-gold font-cinzel text-sm">{t("collection.rpgGameSystem")}</Label><Input id="manualRpgSystem" value={manualRpg.gameSystem} onChange={(e) => setManualRpg({...manualRpg,gameSystem:e.target.value})} placeholder={t("collection.rpgGameSystemPlaceholder")} className={`mt-1 font-body ${archiveField}`}/></div>
                      <div><Label htmlFor="manualRpgProductType" className="text-accent-gold font-cinzel text-sm">{t("collection.rpgProductType")}</Label><Input id="manualRpgProductType" value={manualRpg.productType} onChange={(e) => setManualRpg({...manualRpg,productType:e.target.value})} placeholder={t("collection.rpgProductTypePlaceholder")} className={`mt-1 font-body ${archiveField}`}/></div>
                    </div>
                    <div className="grid grid-cols-2 gap-4">
                      <div><Label htmlFor="manualRpgEdition" className="text-accent-gold font-cinzel text-sm">{t("collection.rpgEdition")}</Label><Input id="manualRpgEdition" value={manualRpg.edition} onChange={(e) => setManualRpg({...manualRpg,edition:e.target.value})} placeholder={t("collection.rpgEditionPlaceholder")} className={`mt-1 font-body ${archiveField}`}/></div>
                      <div><Label htmlFor="manualRpgPublisher" className="text-accent-gold font-cinzel text-sm">{t("collection.rpgPublisher")}</Label><Input id="manualRpgPublisher" value={manualRpg.publisher} onChange={(e) => setManualRpg({...manualRpg,publisher:e.target.value})} placeholder={t("collection.rpgPublisherPlaceholder")} className={`mt-1 font-body ${archiveField}`}/></div>
                    </div>
                    <div className="grid grid-cols-2 gap-4">
                      <div><Label htmlFor="manualRpgAuthors" className="text-accent-gold font-cinzel text-sm">{t("collection.rpgAuthors")}</Label><Input id="manualRpgAuthors" value={manualRpg.authors} onChange={(e) => setManualRpg({...manualRpg,authors:e.target.value})} placeholder={t("collection.rpgAuthorsPlaceholder")} className={`mt-1 font-body ${archiveField}`}/></div>
                      <div><Label htmlFor="manualRpgLanguage" className="text-accent-gold font-cinzel text-sm">{t("collection.rpgLanguage")}</Label><Input id="manualRpgLanguage" value={manualRpg.language} onChange={(e) => setManualRpg({...manualRpg,language:e.target.value})} placeholder={t("collection.rpgLanguagePlaceholder")} className={`mt-1 font-body ${archiveField}`}/></div>
                    </div>
                    <div className="grid grid-cols-2 gap-4">
                      <div><Label htmlFor="manualRpgYear" className="text-accent-gold font-cinzel text-sm">{t("collection.yearPublished")}</Label><Input id="manualRpgYear" type="number" min="0" max="9999" value={manualRpg.year} onChange={(e) => setManualRpg({...manualRpg,year:e.target.value})} placeholder="2024" className={`mt-1 font-body ${archiveField}`}/></div>
                      <div><Label htmlFor="manualRpgPages" className="text-accent-gold font-cinzel text-sm">{t("collection.rpgPageCount")}</Label><Input id="manualRpgPages" type="number" min="1" value={manualRpg.pageCount} onChange={(e) => setManualRpg({...manualRpg,pageCount:e.target.value})} placeholder="256" className={`mt-1 font-body ${archiveField}`}/></div>
                    </div>
                    <div className="grid grid-cols-2 gap-4">
                      <div><Label htmlFor="manualRpgIsbn" className="text-accent-gold font-cinzel text-sm">ISBN-13</Label><Input id="manualRpgIsbn" value={manualRpg.isbn13} onChange={(e) => setManualRpg({...manualRpg,isbn13:e.target.value})} placeholder="978…" className={`mt-1 font-body ${archiveField}`}/></div>
                      <div><Label htmlFor="manualRpgSeries" className="text-accent-gold font-cinzel text-sm">{t("collection.rpgSeries")}</Label><Input id="manualRpgSeries" value={manualRpg.seriesName} onChange={(e) => setManualRpg({...manualRpg,seriesName:e.target.value})} placeholder={t("collection.rpgSeriesPlaceholder")} className={`mt-1 font-body ${archiveField}`}/></div>
                    </div>
                    <div className="grid grid-cols-2 gap-4">
                      <div><Label htmlFor="manualRpgFormat" className="text-accent-gold font-cinzel text-sm">{t("collection.rpgPhysicalFormat")}</Label><Input id="manualRpgFormat" value={manualRpg.physicalFormat} onChange={(e) => setManualRpg({...manualRpg,physicalFormat:e.target.value})} placeholder={t("collection.rpgPhysicalFormatPlaceholder")} className={`mt-1 font-body ${archiveField}`}/></div>
                      <div><Label htmlFor="manualRpgImage" className="text-accent-gold font-cinzel text-sm">{t("collection.imageUrl")}</Label><Input id="manualRpgImage" type="url" value={manualRpg.imageUrl} onChange={(e) => setManualRpg({...manualRpg,imageUrl:e.target.value})} placeholder="https://…" className={`mt-1 font-body ${archiveField}`}/></div>
                    </div>
                    <div><Label htmlFor="manualRpgDescription" className="text-accent-gold font-cinzel text-sm">{t("collection.description")}</Label><textarea id="manualRpgDescription" value={manualRpg.description} onChange={(e) => setManualRpg({...manualRpg,description:e.target.value})} placeholder={t("collection.rpgDescriptionPlaceholder")} className={`mt-1 w-full min-h-[100px] rounded-md px-3 py-2 text-sm font-body focus-visible:outline-none ${archiveField}`}/></div>
                    <div className="flex justify-end pt-2"><ArchiveButton type="button" disabled={savingManualRpg || !manualRpg.name.trim()} onClick={handleManualRpgSubmit} icon={savingManualRpg ? <Loader2 className="h-4 w-4 animate-spin"/> : <Plus className="h-4 w-4"/>}>{savingManualRpg ? t("collection.addingRpg") : t("collection.addRpg")}</ArchiveButton></div>
                  </div>
                </div>
              ) : selectedCategory === "miniature" ? (
                <div className="mt-6 border-t border-accent-gold/20 pt-5">
                  <div className="space-y-5">
                    <h2 className="font-cinzel text-lg font-semibold tracking-wider text-accent-gold">{t("collection.manualMiniatureTitle")}</h2>
                    <p className="font-body text-sm text-muted-foreground">{t("collection.manualMiniatureDescription")}</p>
                    <div>
                      <Label htmlFor="manualMiniatureName" className="text-accent-gold font-cinzel text-sm">{t("collection.miniatureName")} *</Label>
                      <Input id="manualMiniatureName" value={manualMiniature.name} onChange={(e) => setManualMiniature({...manualMiniature,name:e.target.value})} placeholder={t("collection.miniatureNamePlaceholder")} className={`mt-1 font-body ${archiveField}`}/>
                    </div>
                    <div className="grid grid-cols-2 gap-4">
                      <div><Label htmlFor="manualMiniatureSystem" className="text-accent-gold font-cinzel text-sm">{t("collection.miniatureSystem")}</Label><Input id="manualMiniatureSystem" value={manualMiniature.systemName} onChange={(e) => setManualMiniature({...manualMiniature,systemName:e.target.value})} placeholder={t("collection.miniatureSystemPlaceholder")} className={`mt-1 font-body ${archiveField}`}/></div>
                      <div><Label htmlFor="manualMiniatureFaction" className="text-accent-gold font-cinzel text-sm">{t("collection.miniatureFaction")}</Label><Input id="manualMiniatureFaction" value={manualMiniature.factionName} onChange={(e) => setManualMiniature({...manualMiniature,factionName:e.target.value})} placeholder={t("collection.miniatureFactionPlaceholder")} className={`mt-1 font-body ${archiveField}`}/></div>
                    </div>
                    <div className="grid grid-cols-2 gap-4">
                      <div><Label htmlFor="manualMiniatureType" className="text-accent-gold font-cinzel text-sm">{t("collection.miniatureUnitType")}</Label><Input id="manualMiniatureType" value={manualMiniature.unitType} onChange={(e) => setManualMiniature({...manualMiniature,unitType:e.target.value})} placeholder={t("collection.miniatureUnitTypePlaceholder")} className={`mt-1 font-body ${archiveField}`}/></div>
                      <div><Label htmlFor="manualMiniatureCount" className="text-accent-gold font-cinzel text-sm">{t("collection.modelCount")}</Label><Input id="manualMiniatureCount" type="number" min="1" step="1" value={manualMiniature.modelCount} onChange={(e) => setManualMiniature({...manualMiniature,modelCount:e.target.value})} className={`mt-1 font-body ${archiveField}`}/></div>
                    </div>
                    <div className="grid grid-cols-2 gap-4">
                      <div><Label htmlFor="manualMiniaturePoints" className="text-accent-gold font-cinzel text-sm">{t("collection.pointsValue")}</Label><Input id="manualMiniaturePoints" type="number" min="0" step="1" value={manualMiniature.pointsTotal} onChange={(e) => setManualMiniature({...manualMiniature,pointsTotal:e.target.value})} placeholder={t("collection.pointsOptional")} className={`mt-1 font-body ${archiveField}`}/></div>
                      <div><Label htmlFor="manualMiniaturePaint" className="text-accent-gold font-cinzel text-sm">{t("collection.paintStatusLabel")}</Label><select id="manualMiniaturePaint" value={manualMiniature.paintStatus} onChange={(e) => setManualMiniature({...manualMiniature,paintStatus:e.target.value as PaintStatus})} className={`mt-1 h-10 w-full rounded-md border px-3 bg-background/40 ${archiveField}`}><option value="unpainted">{t("collection.unpainted")}</option><option value="primed">{t("collection.primed")}</option><option value="in_progress">{t("collection.inProgress")}</option><option value="painted">{t("collection.painted")}</option><option value="based">{t("collection.based")}</option></select></div>
                    </div>
                    <div><Label htmlFor="manualMiniatureImage" className="text-accent-gold font-cinzel text-sm">{t("collection.imageUrl")}</Label><Input id="manualMiniatureImage" type="url" value={manualMiniature.imageUrl} onChange={(e) => setManualMiniature({...manualMiniature,imageUrl:e.target.value})} placeholder="https://…" className={`mt-1 font-body ${archiveField}`}/></div>
                    <div><Label htmlFor="manualMiniatureNotes" className="text-accent-gold font-cinzel text-sm">{t("collection.description")}</Label><textarea id="manualMiniatureNotes" value={manualMiniature.notes} onChange={(e) => setManualMiniature({...manualMiniature,notes:e.target.value})} placeholder={t("collection.miniatureNotesPlaceholder")} className={`mt-1 w-full min-h-[100px] rounded-md px-3 py-2 text-sm font-body focus-visible:outline-none ${archiveField}`}/></div>
                    <div className="flex justify-end pt-2"><ArchiveButton type="button" disabled={savingManualMiniature || !manualMiniature.name.trim()} onClick={handleManualMiniatureSubmit} icon={savingManualMiniature ? <Loader2 className="h-4 w-4 animate-spin"/> : <Plus className="h-4 w-4"/>}>{savingManualMiniature ? t("collection.addingMiniature") : t("collection.addMiniature")}</ArchiveButton></div>
                  </div>
                </div>
              ) : (
              <div className="mt-6 border-t border-accent-gold/20 pt-5">
                <div className="space-y-6">
                  <h2 className="font-cinzel text-lg font-semibold tracking-wider text-accent-gold">{t("collection.manualEntry")}</h2>
                  <p className="font-body text-muted-foreground text-sm">
                    {t("collection.manualEntryDescription")}
                  </p>

                  <div className="space-y-4">
                    <div>
                      <Label htmlFor="name" className="text-accent-gold font-cinzel text-sm uppercase tracking-wider">
                        {t("collection.gameName")} *
                      </Label>
                      <Input
                        id="name"
                        value={manualForm.name}
                        onChange={(e) => setManualForm({ ...manualForm, name: e.target.value })}
                        placeholder={t("collection.gameNamePlaceholder")}
                        className={`mt-1 font-body ${archiveField}`}
                      />
                    </div>

                    <div className="grid grid-cols-2 gap-4">
                      <div>
                        <Label htmlFor="year" className="text-accent-gold font-cinzel text-sm uppercase tracking-wider">
                          {t("collection.yearPublished")}
                        </Label>
                        <Input
                          id="year"
                          type="number"
                          value={manualForm.year}
                          onChange={(e) => setManualForm({ ...manualForm, year: e.target.value })}
                          placeholder="2024"
                          className={`mt-1 font-body ${archiveField}`}
                        />
                      </div>
                      <div className="grid grid-cols-2 gap-2">
                        <div>
                          <Label htmlFor="minPlayers" className="text-accent-gold font-cinzel text-sm uppercase tracking-wider">
                            {t("collection.minPlayers")}
                          </Label>
                          <Input
                            id="minPlayers"
                            type="number"
                            min="1"
                            value={manualForm.minPlayers}
                            onChange={(e) => setManualForm({ ...manualForm, minPlayers: e.target.value })}
                            placeholder="1"
                            className={`mt-1 font-body ${archiveField}`}
                          />
                        </div>
                        <div>
                          <Label htmlFor="maxPlayers" className="text-accent-gold font-cinzel text-sm uppercase tracking-wider">
                            {t("collection.maxPlayers")}
                          </Label>
                          <Input
                            id="maxPlayers"
                            type="number"
                            min="1"
                            value={manualForm.maxPlayers}
                            onChange={(e) => setManualForm({ ...manualForm, maxPlayers: e.target.value })}
                            placeholder="4"
                            className={`mt-1 font-body ${archiveField}`}
                          />
                        </div>
                      </div>
                    </div>

                    <div className="grid grid-cols-2 gap-4">
                      <div>
                        <Label htmlFor="minPlaytime" className="text-accent-gold font-cinzel text-sm uppercase tracking-wider">
                          {t("collection.minPlaytime")}
                        </Label>
                        <Input
                          id="minPlaytime"
                          type="number"
                          min="1"
                          value={manualForm.minPlaytime}
                          onChange={(e) => setManualForm({ ...manualForm, minPlaytime: e.target.value })}
                          placeholder="30"
                          className={`mt-1 font-body ${archiveField}`}
                        />
                      </div>
                      <div>
                        <Label htmlFor="maxPlaytime" className="text-accent-gold font-cinzel text-sm uppercase tracking-wider">
                          {t("collection.maxPlaytime")}
                        </Label>
                        <Input
                          id="maxPlaytime"
                          type="number"
                          min="1"
                          value={manualForm.maxPlaytime}
                          onChange={(e) => setManualForm({ ...manualForm, maxPlaytime: e.target.value })}
                          placeholder="60"
                          className={`mt-1 font-body ${archiveField}`}
                        />
                      </div>
                    </div>

                    <div>
                      <Label htmlFor="imageUrl" className="text-accent-gold font-cinzel text-sm uppercase tracking-wider">
                        {t("collection.imageUrl") || "Image URL"}
                      </Label>
                      <Input
                        id="imageUrl"
                        type="url"
                        value={manualForm.imageUrl}
                        onChange={(e) => setManualForm({ ...manualForm, imageUrl: e.target.value })}
                        placeholder="https://example.com/game-image.jpg"
                        className={`mt-1 font-body ${archiveField}`}
                      />
                      <p className="mt-1 text-xs text-muted-foreground">
                        {t("collection.imageUrlHelp") || "Optional: Paste a URL to an image of the game"}
                      </p>
                    </div>

                    <div>
                      <Label htmlFor="description" className="text-accent-gold font-cinzel text-sm uppercase tracking-wider">
                        {t("collection.description")}
                      </Label>
                      <textarea
                        id="description"
                        value={manualForm.description}
                        onChange={(e) => setManualForm({ ...manualForm, description: e.target.value })}
                        placeholder={t("collection.descriptionPlaceholder")}
                        className={`mt-1 w-full min-h-[100px] rounded-md px-3 py-2 text-sm font-body focus-visible:outline-none ${archiveField}`}
                      />
                    </div>

                    <div className="flex justify-end pt-4">
                      <ArchiveButton
                        onClick={handleManualSubmit}
                        disabled={savingManual || !manualForm.name.trim()}
                        icon={
                          savingManual ? (
                            <Loader2 className="h-4 w-4 animate-spin" />
                          ) : (
                            <Plus className="h-4 w-4" />
                          )
                        }
                      >
                        {t("collection.addToCollection")}
                      </ArchiveButton>
                    </div>
                  </div>
                </div>
              </div>
              )}

            </ArchiveCardContent>
          </ArchiveCard>
        </div>
      </main>
    </div>
  )
}