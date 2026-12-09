"use client"

import { useState, useEffect } from "react"
import { useParams, useRouter } from "next/navigation"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { Badge } from "@/components/ui/badge"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog"
import { ArrowLeft, Star, Users, Clock, Loader2, Trash2 } from "lucide-react"
import Image from "next/image"
import Link from "next/link"
import { getGameById, updateGame, updateUserGame, removeGameFromCollection, reclassifyGameCategory, type GameCategory } from "@/app/actions/games"
import { GameExpansions } from "@/components/game-expansions"
import { useTranslations } from "@/lib/i18n"
import { ArchiveCard } from "@/components/archive-frame"
import { createClient } from "@/lib/supabase/client"

const CATEGORIES: { value: GameCategory; label: string }[] = [
  { value: "board_game", label: "Lautapeli" },
  { value: "rpg", label: "Roolipeli" },
  { value: "trading_card", label: "Keräilykortti" },
  { value: "miniature", label: "Miniatyyri" },
]

export default function GameDetailPage() {
  const params = useParams()
  const router = useRouter()
  const t = useTranslations()
  const gameId = params.id as string

  const [game, setGame] = useState<Record<string, unknown> | null>(null)
  const [userGame, setUserGame] = useState<Record<string, unknown> | null>(null)
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const isEditing = false
  const [basicInfoDialogOpen, setBasicInfoDialogOpen] = useState(false)
  const [deleteDialogOpen, setDeleteDialogOpen] = useState(false)
  const [categoryDialogOpen, setCategoryDialogOpen] = useState(false)
  const [categorySaving, setCategorySaving] = useState(false)
  const [rpgCatalogs, setRpgCatalogs] = useState<{ id: string; name: string }[]>([])
  const [deleting, setDeleting] = useState(false)

  // Edit form state
  const [editName, setEditName] = useState("")
  const [editYear, setEditYear] = useState("")
  const [editMinPlayers, setEditMinPlayers] = useState("")
  const [editMaxPlayers, setEditMaxPlayers] = useState("")
  const [editMinPlaytime, setEditMinPlaytime] = useState("")
  const [editMaxPlaytime, setEditMaxPlaytime] = useState("")
  const [editDescription, setEditDescription] = useState("")
  const [editImageFile, setEditImageFile] = useState<File | null>(null)
  const [editImagePreview, setEditImagePreview] = useState<string | null>(null)
  const [editError, setEditError] = useState<string | null>(null)
  const [personalCondition, setPersonalCondition] = useState('')
  const [personalRating, setPersonalRating] = useState('')
  const [personalNotes, setPersonalNotes] = useState('')
  const [personalDetailsEditing, setPersonalDetailsEditing] = useState(false)
  const [conditionPublic, setConditionPublic] = useState(false)
  const [ratingPublic, setRatingPublic] = useState(false)
  const [notesPublic, setNotesPublic] = useState(false)

  useEffect(() => {
    if (!editImagePreview?.startsWith("blob:")) return
    return () => URL.revokeObjectURL(editImagePreview)
  }, [editImagePreview])

  useEffect(() => {
    async function loadGame() {
      setLoading(true)
      const result = await getGameById(gameId)
      if (result.game) {
        setGame(result.game)
        setUserGame(result.userGame)
        setPersonalCondition((result.userGame?.condition as string) || '')
        setPersonalRating(result.userGame?.personal_rating != null ? String(result.userGame.personal_rating) : '')
        setPersonalNotes((result.userGame?.notes as string) || '')
        setConditionPublic(result.userGame?.condition_public === true)
        setRatingPublic(result.userGame?.personal_rating_public === true)
        setNotesPublic(result.userGame?.notes_public === true)
        // Initialize edit form
        setEditName(result.game.name || "")
        setRpgCatalogs(result.rpgCatalogs ?? [])
        setEditYear(result.game.year?.toString() || "")
        setEditMinPlayers(result.game.min_players?.toString() || "")
        setEditMaxPlayers(result.game.max_players?.toString() || "")
        setEditMinPlaytime(result.game.min_playtime?.toString() || "")
        setEditMaxPlaytime(result.game.max_playtime?.toString() || "")
        setEditDescription(result.game.description || "")
      }
      setLoading(false)
    }
    loadGame()
  }, [gameId])

  const handleImageChange = (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0] ?? null
    if (!file) return

    if (!["image/jpeg", "image/png", "image/webp"].includes(file.type)) {
      setEditError("Valitse JPEG-, PNG- tai WebP-kuva.")
      event.target.value = ""
      return
    }
    if (file.size > 8 * 1024 * 1024) {
      setEditError("Kuvan enimmäiskoko on 8 Mt.")
      event.target.value = ""
      return
    }

    setEditImageFile(file)
    setEditImagePreview(URL.createObjectURL(file))
    setEditError(null)
  }

  const handleSave = async () => {
    setSaving(true)
    setEditError(null)

    let uploadedPath: string | null = null
    let imageUrl: string | undefined

    if (editImageFile) {
      const supabase = createClient()
      const { data: { user }, error: userError } = await supabase.auth.getUser()
      if (userError || !user) {
        setEditError("Kirjaudu sisään ennen kuvan vaihtamista.")
        setSaving(false)
        return
      }

      const extension = editImageFile.type === "image/png" ? "png"
        : editImageFile.type === "image/webp" ? "webp" : "jpg"
      uploadedPath = `${user.id}/${gameId}/${crypto.randomUUID()}.${extension}`

      const { error: uploadError } = await supabase.storage
        .from("game-covers")
        .upload(uploadedPath, editImageFile, {
          contentType: editImageFile.type,
          cacheControl: "31536000",
          upsert: false,
        })

      if (uploadError) {
        setEditError(uploadError.message)
        setSaving(false)
        return
      }

      imageUrl = supabase.storage.from("game-covers").getPublicUrl(uploadedPath).data.publicUrl
    }

    const result = await updateGame(gameId, {
      name: editName,
      year: editYear ? parseInt(editYear) : null,
      min_players: editMinPlayers ? parseInt(editMinPlayers) : null,
      max_players: editMaxPlayers ? parseInt(editMaxPlayers) : null,
      min_playtime: editMinPlaytime ? parseInt(editMinPlaytime) : null,
      max_playtime: editMaxPlaytime ? parseInt(editMaxPlaytime) : null,
      description: editDescription || null,
    })

    if (result.success && imageUrl && userGame?.id) {
      const imageResult = await updateUserGame(userGame.id as string, { custom_image_url: imageUrl })
      if (!imageResult.success) {
        if (uploadedPath) await createClient().storage.from("game-covers").remove([uploadedPath])
        setEditError(imageResult.error || "Kuvan tallentaminen epäonnistui.")
        setSaving(false)
        return
      }
    }

    if (result.success) {
      // Refresh game data
      const refreshed = await getGameById(gameId)
      if (refreshed.game) setGame(refreshed.game)
      if (refreshed.userGame) setUserGame(refreshed.userGame)
      setEditImageFile(null)
      setEditImagePreview(null)
      setBasicInfoDialogOpen(false)
    } else {
      if (uploadedPath) {
        await createClient().storage.from("game-covers").remove([uploadedPath])
      }
      setEditError(result.error || "Pelin tallentaminen epäonnistui.")
    }
    setSaving(false)
  }

  const handleSavePersonalDetails = async () => {
    if (!userGame?.id) return
    setSaving(true)
    setEditError(null)
    const result = await updateUserGame(userGame.id as string, {
      condition: personalCondition ? personalCondition as 'mint' | 'like_new' | 'good' | 'fair' | 'poor' : undefined,
      personal_rating: personalRating ? Number(personalRating) : undefined,
      notes: personalNotes,
      condition_public: conditionPublic,
      personal_rating_public: ratingPublic,
      notes_public: notesPublic,
    })
    if (result.success) {
      const refreshed = await getGameById(gameId)
      if (refreshed.userGame) setUserGame(refreshed.userGame)
      setPersonalDetailsEditing(false)
    } else {
      setEditError(result.error || 'Omien kokoelmatietojen tallentaminen epäonnistui.')
    }
    setSaving(false)
  }

  const handleCategoryCorrection = async (category: "board_game" | "rpg") => {
    if (!game || category === game.category) return
    setCategorySaving(true)
    setEditError(null)
    const result = await reclassifyGameCategory(gameId, category)
    if (result.success) {
      const refreshed = await getGameById(gameId)
      if (refreshed.game) setGame(refreshed.game)
      if (refreshed.userGame) setUserGame(refreshed.userGame)
      setRpgCatalogs(refreshed.rpgCatalogs ?? [])
      setCategoryDialogOpen(false)
    } else {
      setEditError(result.error || "Kategorian korjaaminen epäonnistui.")
    }
    setCategorySaving(false)
  }

  const handleDelete = async () => {
    if (!userGame) return
    setDeleting(true)
    setEditError(null)
    try {
      const result = await removeGameFromCollection(userGame.id as string)
      if (result.success) {
        router.push("/collection")
        return
      }
      setEditError(result.error || "Pelin poistaminen kokoelmasta epäonnistui.")
    } catch (error) {
      console.error("Unexpected error removing game from collection:", error)
      setEditError("Pelin poistaminen epäonnistui odottamattoman virheen vuoksi.")
    } finally {
      setDeleting(false)
    }
  }

  const handleCancel = () => {
    // Reset form to original values
    if (game) {
      setEditName(game.name as string || "")
      setEditYear((game.year as number)?.toString() || "")
      setEditMinPlayers((game.min_players as number)?.toString() || "")
      setEditMaxPlayers((game.max_players as number)?.toString() || "")
      setEditMinPlaytime((game.min_playtime as number)?.toString() || "")
      setEditMaxPlaytime((game.max_playtime as number)?.toString() || "")
      setEditDescription(game.description as string || "")
    }
    setEditImageFile(null)
    setEditImagePreview(null)
    setEditError(null)
  }

  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center">
        <Loader2 className="h-8 w-8 animate-spin text-accent-gold" />
      </div>
    )
  }

  if (!game) {
    return (
      <div className="min-h-screen flex flex-col items-center justify-center gap-4">
        <p className="text-xl text-muted-foreground">{t("game.notFound")}</p>
        <Link href="/collection">
          <Button variant="outline" className="theme-accent-gold">
            <ArrowLeft className="h-4 w-4 mr-2" />
            {t("game.backToCollection")}
          </Button>
        </Link>
      </div>
    )
  }

  const canEdit = !!userGame

  return (
    <div className="min-h-screen pb-8">
      <div className="container max-w-4xl mx-auto px-4 py-6">
        {/* Header */}
        <div className="flex flex-wrap items-center gap-2 mb-6">
          <Link href="/collection" className="mr-auto">
            <Button variant="ghost" size="sm" className="text-muted-foreground hover:text-foreground">
              <ArrowLeft className="h-4 w-4 mr-1" />
              <span className="hidden sm:inline">{t("game.backToCollection")}</span>
            </Button>
          </Link>

                <Dialog open={deleteDialogOpen} onOpenChange={setDeleteDialogOpen}>
                  <DialogTrigger asChild>
                    <Button variant="outline" size="sm" className="text-destructive border-destructive hover:bg-destructive/10">
                      <Trash2 className="h-4 w-4" />
                    </Button>
                  </DialogTrigger>
                  <DialogContent>
                    <DialogHeader>
                      <DialogTitle>{t("game.deleteTitle")}</DialogTitle>
                      <DialogDescription>
                        {t("game.deleteDescription")}
                      </DialogDescription>
                    </DialogHeader>
                    <DialogFooter>
                      <Button variant="outline" onClick={() => setDeleteDialogOpen(false)}>
                        {t("common.cancel")}
                      </Button>
                      <Button
                        variant="destructive"
                        onClick={handleDelete}
                        disabled={deleting}
                      >
                        {deleting ? <Loader2 className="h-4 w-4 animate-spin" /> : t("common.delete")}
                      </Button>
                    </DialogFooter>
                  </DialogContent>
                </Dialog>
        </div>


        {canEdit && (
          <ArchiveCard>
            <div className="p-5 space-y-3">
              <div>
                <h2 className="font-cinzel text-xl font-semibold">Muokkaa pelin tietoja</h2>
                <p className="text-sm text-muted-foreground mt-1">Perustietojen muutokset tallentuvat vain omaan kokoelmaasi. Kategorian korjaus päivittää yhteistä peliluetteloa ja vaikuttaa kaikkiin käyttäjiin.</p>
              </div>
              <div className="flex flex-wrap gap-2">
                {((game.category === "board_game" || game.category === "rpg") || ((game.category === "trading_card" || game.category === "miniature") && !!game.bgg_id)) && <Dialog open={categoryDialogOpen} onOpenChange={setCategoryDialogOpen}>
                  <DialogTrigger asChild>
                    <Button variant="outline" size="sm" className="text-muted-foreground">Korjaa kategoria</Button>
                  </DialogTrigger>
                  <DialogContent>
                    <DialogHeader>
                      <DialogTitle>Korjaa pelin kategoria</DialogTitle>
                      <DialogDescription>
                        Muutos päivittää yhteisen peliluettelon tietueen kaikille käyttäjille. Lautapelin ja roolipelin välillä voi vaihtaa kumpaankin suuntaan. BGG:stä tuodun virheellisesti kortti- tai miniatyyrikategoriaan luokitellun pelin voi palauttaa lautapeliksi. Oikeiden kortti- ja miniatyyritietueiden omat kokoelmat eivät muutu.
                      </DialogDescription>
                    </DialogHeader>
                    <div className="flex flex-col gap-2">
                      <Button variant={game.category === "board_game" ? "default" : "outline"} disabled={categorySaving || game.category === "board_game"} onClick={() => handleCategoryCorrection("board_game")}>Lautapeli</Button>
                      {(game.category === "board_game" || game.category === "rpg") && (
                        <Button variant={game.category === "rpg" ? "default" : "outline"} disabled={categorySaving || game.category === "rpg"} onClick={() => handleCategoryCorrection("rpg")}>Roolipeli</Button>
                      )}
                    </div>
                    {categorySaving && <p className="text-sm text-muted-foreground">Tallennetaan…</p>}
                  </DialogContent>
                </Dialog>}

                {canEdit && (
                  <Dialog open={basicInfoDialogOpen} onOpenChange={setBasicInfoDialogOpen}>
                    <DialogTrigger asChild><Button variant="outline" size="sm">Muokkaa perustietoja</Button></DialogTrigger>
                    <DialogContent className="max-h-[85vh] overflow-y-auto">
                      <DialogHeader><DialogTitle>Muokkaa perustietoja</DialogTitle><DialogDescription>Muutokset tallennetaan vain omaan kokoelmaasi. Yhteisen peliluettelon tiedot eivät muutu.</DialogDescription></DialogHeader>
                      <div className="space-y-4">
                        <div><Label htmlFor="name">Nimi</Label><Input id="name" value={editName} onChange={(e) => setEditName(e.target.value)} /></div>
                        <div><Label htmlFor="year">Julkaisuvuosi</Label><Input id="year" type="number" value={editYear} onChange={(e) => setEditYear(e.target.value)} /></div>
                        <div className="grid grid-cols-2 gap-3"><div><Label htmlFor="minPlayers">Pelaajia vähintään</Label><Input id="minPlayers" type="number" value={editMinPlayers} onChange={(e) => setEditMinPlayers(e.target.value)} /></div><div><Label htmlFor="maxPlayers">Pelaajia enintään</Label><Input id="maxPlayers" type="number" value={editMaxPlayers} onChange={(e) => setEditMaxPlayers(e.target.value)} /></div></div>
                        <div className="grid grid-cols-2 gap-3"><div><Label htmlFor="minPlaytime">Kesto vähintään (min)</Label><Input id="minPlaytime" type="number" value={editMinPlaytime} onChange={(e) => setEditMinPlaytime(e.target.value)} /></div><div><Label htmlFor="maxPlaytime">Kesto enintään (min)</Label><Input id="maxPlaytime" type="number" value={editMaxPlaytime} onChange={(e) => setEditMaxPlaytime(e.target.value)} /></div></div>
                        <div><Label htmlFor="description">Kuvaus</Label><Textarea id="description" value={editDescription} onChange={(e) => setEditDescription(e.target.value)} className="min-h-[120px]" /></div>
                        {editError && <p role="alert" className="text-sm text-destructive">{editError}</p>}
                      </div>
                      <DialogFooter><Button variant="outline" onClick={handleCancel} disabled={saving}>Peruuta</Button><Button onClick={handleSave} disabled={saving}>{saving ? "Tallennetaan…" : "Tallenna omat perustiedot"}</Button></DialogFooter>
                    </DialogContent>
                  </Dialog>
                )}
              </div>
            </div>
          </ArchiveCard>
        )}

        {canEdit && (
          <ArchiveCard>
            <div className="p-6 space-y-4">
              <div className="flex items-center justify-between gap-3">
                <div><h2 className="font-cinzel text-xl font-semibold">Omat kokoelmatiedot</h2><p className="text-sm text-muted-foreground mt-1">Voit halutessasi jakaa valitsemiasi tietoja pelikavereille.</p></div>
                {!personalDetailsEditing && <Button variant="outline" size="sm" onClick={() => setPersonalDetailsEditing(true)}>Muokkaa tietoja</Button>}
              </div>
              {personalDetailsEditing ? (
                <>
                  <div className="space-y-1"><Label htmlFor="personal-condition">Pelin kunto</Label>
                    <select id="personal-condition" value={personalCondition} onChange={(e) => setPersonalCondition(e.target.value)} className="w-full h-10 rounded-md border border-input bg-background px-3 text-sm">
                      <option value="">Ei määritelty</option><option value="mint">Uudenveroinen</option><option value="like_new">Lähes uudenveroinen</option><option value="good">Hyvä</option><option value="fair">Tyydyttävä</option><option value="poor">Heikko</option>
                    </select>
                    <label className="flex items-center gap-2 pt-1 text-sm text-muted-foreground"><input type="checkbox" checked={conditionPublic} onChange={(e) => setConditionPublic(e.target.checked)} /> Näytä pelikavereille</label>
                  </div>
                  <div className="space-y-1"><Label htmlFor="personal-rating">Oma arvosana (1–10)</Label><Input id="personal-rating" type="number" min="1" max="10" step="1" value={personalRating} onChange={(e) => setPersonalRating(e.target.value)} placeholder="Ei arvioitu" />
                    <label className="flex items-center gap-2 pt-1 text-sm text-muted-foreground"><input type="checkbox" checked={ratingPublic} onChange={(e) => setRatingPublic(e.target.checked)} /> Näytä pelikavereille</label>
                  </div>
                  <div className="space-y-1"><Label htmlFor="personal-notes">Muistiinpanot</Label><Textarea id="personal-notes" value={personalNotes} onChange={(e) => setPersonalNotes(e.target.value)} placeholder="Esimerkiksi puuttuvat osat, säilytys tai omat huomiot…" className="min-h-[100px]" />
                    <label className="flex items-center gap-2 pt-1 text-sm text-muted-foreground"><input type="checkbox" checked={notesPublic} onChange={(e) => setNotesPublic(e.target.checked)} /> Näytä pelikavereille</label>
                  </div>
                  {editError && <p role="alert" className="text-sm text-destructive">{editError}</p>}
                  <div className="flex justify-end gap-2"><Button variant="outline" onClick={() => { setPersonalDetailsEditing(false); setEditError(null); }} disabled={saving}>Peruuta</Button><Button onClick={handleSavePersonalDetails} disabled={saving}>{saving ? "Tallennetaan…" : "Tallenna"}</Button></div>
                </>
              ) : (
                <div className="space-y-3">
                  <div className="flex items-center justify-between gap-3"><span className="text-sm text-muted-foreground">Pelin kunto</span><span className="font-medium">{({mint:"Uudenveroinen",like_new:"Lähes uudenveroinen",good:"Hyvä",fair:"Tyydyttävä",poor:"Heikko"} as Record<string,string>)[personalCondition] || "Ei määritelty"}</span></div>
                  <div className="flex items-center justify-between gap-3"><span className="text-sm text-muted-foreground">Oma arvosana</span><span className="font-medium">{personalRating ? `${personalRating}/10` : "Ei arvioitu"}</span></div>
                  {personalNotes && <div className="space-y-1"><span className="text-sm text-muted-foreground">Muistiinpanot</span><p className="whitespace-pre-wrap">{personalNotes}</p></div>}
                  {!personalCondition && !personalRating && !personalNotes && <p className="text-sm text-muted-foreground">Et ole vielä lisännyt omia kokoelmatietoja.</p>}
                  <p className="text-xs text-muted-foreground">{(conditionPublic || ratingPublic || notesPublic) ? `Jaettuna pelikavereille: ${[conditionPublic && "kunto",ratingPublic && "arvosana",notesPublic && "muistiinpanot"].filter(Boolean).join(", ")}` : "Omat tiedot näkyvät vain sinulle."}</p>
                </div>
              )}
            </div>
          </ArchiveCard>
        )}
        {/* Game Content */}
        <ArchiveCard>
          <div className="p-6">
            <div className="flex flex-col md:flex-row gap-6">
            {/* Image */}
            <div className="w-full md:w-1/3">
              <div className="aspect-[3/4] relative overflow-hidden rounded-lg bg-surface/50">
                <Image
                  src={editImagePreview || (userGame?.custom_image_url as string) || (game.image_url as string) || (game.thumbnail_url as string) || "/placeholder.svg"}
                  alt={game.name as string}
                  fill
                  className="object-cover"
                />
              </div>
              {canEdit && (
                <div className="mt-3 space-y-2">
                  <Label htmlFor="game-cover" className="text-sm text-muted-foreground">
                    Vaihda pelin kuva
                  </Label>
                  <Input
                    id="game-cover"
                    type="file"
                    accept="image/jpeg,image/png,image/webp"
                    onChange={handleImageChange}
                    disabled={saving}
                    className="text-xs"
                  />
                  <p className="text-xs text-muted-foreground">
                    JPEG, PNG tai WebP. Enintään 8 Mt.
                  </p>
                  {editError && (
                    <p role="alert" className="text-sm text-destructive">{editError}</p>
                  )}
                </div>
              )}
            </div>

            {editError && <p role="alert" className="mb-4 text-sm text-destructive">{editError}</p>}
              {/* Details */}
            <div className="flex-1 space-y-4">
              {isEditing ? (
                <>
                  {/* Edit Mode */}
                  <div className="space-y-4">
                    <div>
                      <Label htmlFor="name" className="text-sm text-muted-foreground">
                        {t("game.name")}
                      </Label>
                      <Input
                        id="name"
                        value={editName}
                        onChange={(e) => setEditName(e.target.value)}
                        className="mt-1"
                      />
                    </div>

                    <div>
                      <Label htmlFor="year" className="text-sm text-muted-foreground">
                        {t("game.yearPublished")}
                      </Label>
                      <Input
                        id="year"
                        type="number"
                        value={editYear}
                        onChange={(e) => setEditYear(e.target.value)}
                        className="mt-1"
                      />
                    </div>

                    <div className="grid grid-cols-2 gap-4">
                      <div>
                        <Label htmlFor="minPlayers" className="text-sm text-muted-foreground">
                          {t("game.minPlayers")}
                        </Label>
                        <Input
                          id="minPlayers"
                          type="number"
                          value={editMinPlayers}
                          onChange={(e) => setEditMinPlayers(e.target.value)}
                          className="mt-1"
                        />
                      </div>
                      <div>
                        <Label htmlFor="maxPlayers" className="text-sm text-muted-foreground">
                          {t("game.maxPlayers")}
                        </Label>
                        <Input
                          id="maxPlayers"
                          type="number"
                          value={editMaxPlayers}
                          onChange={(e) => setEditMaxPlayers(e.target.value)}
                          className="mt-1"
                        />
                      </div>
                    </div>

                    <div className="grid grid-cols-2 gap-4">
                      <div>
                        <Label htmlFor="minPlaytime" className="text-sm text-muted-foreground">
                          {t("game.minPlaytime")}
                        </Label>
                        <Input
                          id="minPlaytime"
                          type="number"
                          value={editMinPlaytime}
                          onChange={(e) => setEditMinPlaytime(e.target.value)}
                          className="mt-1"
                        />
                      </div>
                      <div>
                        <Label htmlFor="maxPlaytime" className="text-sm text-muted-foreground">
                          {t("game.maxPlaytime")}
                        </Label>
                        <Input
                          id="maxPlaytime"
                          type="number"
                          value={editMaxPlaytime}
                          onChange={(e) => setEditMaxPlaytime(e.target.value)}
                          className="mt-1"
                        />
                      </div>
                    </div>

                    <div>
                      <Label htmlFor="description" className="text-sm text-muted-foreground">
                        {t("game.description")}
                      </Label>
                      <Textarea
                        id="description"
                        value={editDescription}
                        onChange={(e) => setEditDescription(e.target.value)}
                        className="mt-1 min-h-[100px]"
                      />
                    </div>
                  </div>
                </>
              ) : (
                <>
                  {/* View Mode */}
                  <div>
                    <h1 className="font-cinzel text-3xl font-bold text-foreground mb-2">
                      {game.name as string}
                    </h1>
                    <Badge variant="outline" className="text-sm border-accent-gold/20 text-accent-gold">
                      {CATEGORIES.find(c => c.value === game.category)?.label || game.category as string}
                    </Badge>
                  </div>

                  <div className="flex flex-wrap items-center gap-4 text-muted-foreground">
                    {game.category === "board_game" && game.bgg_rating && (
                      <div className="flex items-center gap-1">
                        <Star className="h-5 w-5 fill-accent-gold text-accent-gold" />
                        <span className="font-medium">{(game.bgg_rating as number).toFixed(1)}</span>
                      </div>
                    )}
                    {game.category === "board_game" && (game.min_players || game.max_players) && (
                      <div className="flex items-center gap-1">
                        <Users className="h-5 w-5" />
                        <span>
                          {game.min_players === game.max_players
                            ? `${game.min_players}`
                            : `${game.min_players || "?"}-${game.max_players || "?"}`} {t("game.players")}
                        </span>
                      </div>
                    )}
                    {game.category === "board_game" && (game.min_playtime || game.max_playtime) && (
                      <div className="flex items-center gap-1">
                        <Clock className="h-5 w-5" />
                        <span>
                          {game.min_playtime === game.max_playtime
                            ? `${game.min_playtime}`
                            : `${game.min_playtime || "?"}-${game.max_playtime || "?"}`} min
                        </span>
                      </div>
                    )}
                    {game.year && (
                      <span>{t("game.published")} {game.year as number}</span>
                    )}
                  </div>

                  {game.category === "rpg" && game.game_system && (
                    <div className="pt-2 text-sm text-muted-foreground">Järjestelmä: <span className="text-foreground">{game.game_system as string}</span></div>
                  )}

                  {game.category === "rpg" && rpgCatalogs.length > 0 && (
                    <div className="pt-4 border-t border-border/50">
                      <h3 className="font-cinzel text-lg font-semibold mb-2">Roolipelijärjestelmät</h3>
                      <div className="flex flex-wrap gap-2">
                        {rpgCatalogs.map((catalog) => <Badge key={catalog.id} variant="outline">{catalog.name}</Badge>)}
                      </div>
                    </div>
                  )}

                  {game.description && (
                    <div className="pt-4 border-t border-border/50">
                      <h3 className="font-cinzel text-lg font-semibold mb-2">{t("game.description")}</h3>
                      <p className="text-muted-foreground whitespace-pre-wrap">
                        {game.description as string}
                      </p>
                    </div>
                  )}

                  {game.bgg_id && game.category === "board_game" && (
                    <div className="pt-4">
                      <a
                        href={`https://boardgamegeek.com/boardgame/${game.bgg_id}`}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="text-accent-gold hover:underline text-sm"
                      >
                        {t("game.viewOnBGG")}
                      </a>
                    </div>
                  )}

                  {game.category === "board_game" && <GameExpansions gameId={gameId} />}
                  {game.category === "rpg" && (
                    <p className="pt-4 text-sm text-muted-foreground border-t border-border/50">
                      Roolipelien järjestelmä- ja lähdetiedot näkyvät tässä silloin, kun tietue on yhdistetty RPG-luetteloon.
                    </p>
                  )}
                </>
              )}
            </div>
            </div>
          </div>
        </ArchiveCard>


      </div>
    </div>
  )
}
