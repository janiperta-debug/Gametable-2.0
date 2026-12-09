"use client"

import { useCallback, useEffect, useState } from "react"
import { useParams, useRouter } from "next/navigation"
import Image from "next/image"
import Link from "next/link"
import { ArrowLeft, Loader2, Minus, Plus, Trash2 } from "lucide-react"
import { getUserTCGCollection, updateTCGCollectionDetails, updateTCGCollectionQuantity, removeCardFromCollection } from "@/app/actions/tcg"
import { ArchiveButton, ArchiveCard, ArchiveFrame, ArchiveIconButton, archiveField } from "@/components/archive-frame"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog"

type TCGRow = {
  id: string
  quantity: number | null
  condition: string | null
  foil: boolean | null
  custom_image_url?: string | null
  condition_public?: boolean
  foil_public?: boolean
  card: {
    id: string
    external_id: string | null
    name: string | null
    tcg_system: string | null
    set_name: string | null
    set_code: string | null
    rarity: string | null
    image_url: string | null
  } | null
}

const CONDITIONS = [
  ["near_mint", "Near Mint"],
  ["lightly_played", "Lightly Played"],
  ["moderately_played", "Moderately Played"],
  ["heavily_played", "Heavily Played"],
  ["damaged", "Damaged"],
] as const

function cardGroupKey(row: TCGRow) {
  return [
    row.card?.tcg_system ?? "unknown",
    (row.card?.name ?? "").trim().toLocaleLowerCase(),
    row.card?.set_code ?? row.card?.set_name ?? "unknown-set",
    row.card?.rarity ?? "",
    row.condition ?? "near_mint",
    row.foil ? "foil" : "nonfoil",
  ].join("|")
}

export default function TCGCardDetailPage() {
  const params = useParams()
  const router = useRouter()
  const cardId = params.id as string
  const [rows, setRows] = useState<TCGRow[]>([])
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState("")
  const [condition, setCondition] = useState("near_mint")
  const [foil, setFoil] = useState(false)
  const [saving, setSaving] = useState(false)
  const [customImageUrl, setCustomImageUrl] = useState("")
  const [conditionPublic, setConditionPublic] = useState(false)
  const [foilPublic, setFoilPublic] = useState(false)
  const [editing, setEditing] = useState(false)
  const [personalDetailsEditing, setPersonalDetailsEditing] = useState(false)
  const [quantityBusy, setQuantityBusy] = useState(false)
  const [deleteDialogOpen, setDeleteDialogOpen] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const [error, setError] = useState("")

  const loadCards = useCallback(async () => {
    setLoading(true)
    setLoadError("")
    try {
      const result = await getUserTCGCollection()
      if (result.error) throw new Error(result.error)
      setRows((result.cards ?? []) as TCGRow[])
    } catch (cause) {
      setLoadError(cause instanceof Error ? cause.message : "Korttikokoelman lataaminen epäonnistui.")
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void loadCards()
  }, [loadCards])

  const selectedRow = rows.find((row) => row.id === cardId) ?? null
  const groupedRows = selectedRow ? rows.filter((row) => cardGroupKey(row) === cardGroupKey(selectedRow)) : []
  const entryIds = groupedRows.map((row) => row.id)
  const quantity = groupedRows.reduce((sum, row) => sum + (row.quantity ?? 1), 0)
  const card = selectedRow?.card ?? null

  useEffect(() => {
    if (!selectedRow) return
    setCondition(selectedRow.condition ?? "near_mint")
    setFoil(selectedRow.foil === true)
    setCustomImageUrl(selectedRow.custom_image_url ?? "")
    setConditionPublic(selectedRow.condition_public === true)
    setFoilPublic(selectedRow.foil_public === true)
  }, [selectedRow?.id, selectedRow?.condition, selectedRow?.foil, selectedRow?.custom_image_url, selectedRow?.condition_public, selectedRow?.foil_public])

  async function saveDetails(): Promise<boolean> {
    if (!selectedRow) return false
    setSaving(true)
    setError("")
    const result = await updateTCGCollectionDetails(selectedRow.id, entryIds, { condition, foil, custom_image_url: customImageUrl.trim() || null, condition_public: conditionPublic, foil_public: foilPublic })
    setSaving(false)
    if (result.success) {
      await loadCards()
      return true
    }
    setError(result.error ?? "Kortin tietojen tallentaminen epäonnistui.")
    return false
  }

  function cancelEdit() {
    if (selectedRow) {
      setCondition(selectedRow.condition ?? "near_mint")
      setFoil(selectedRow.foil === true)
      setCustomImageUrl(selectedRow.custom_image_url ?? "")
      setConditionPublic(selectedRow.condition_public === true)
      setFoilPublic(selectedRow.foil_public === true)
    }
    setError("")
  }

  async function deleteCard() {
    if (!selectedRow) return
    setDeleting(true)
    setError("")
    const result = await removeCardFromCollection(selectedRow.id)
    setDeleting(false)
    if (result.success) router.push("/collection")
    else setError(result.error ?? "Kortin poistaminen kokoelmasta epäonnistui.")
  }

  async function changeQuantity(delta: number) {
    if (!selectedRow) return
    setQuantityBusy(true)
    setError("")
    const result = await updateTCGCollectionQuantity(selectedRow.id, delta, entryIds)
    setQuantityBusy(false)
    if (result.success) await loadCards()
    else setError(result.error ?? "Kokoelmamäärän muuttaminen epäonnistui.")
  }

  if (loading) {
    return <div className="flex min-h-[60vh] items-center justify-center"><Loader2 className="h-8 w-8 animate-spin text-accent-gold" /></div>
  }

  if (loadError) {
    return (
      <main className="container mx-auto max-w-3xl px-4 py-8">
        <ArchiveCard><div className="space-y-4 p-5">
          <h1 className="font-heading text-xl font-semibold">Kortin tietoja ei voitu ladata</h1>
          <p className="text-sm text-muted-foreground">{loadError}</p>
          <ArchiveButton onClick={() => void loadCards()}>Yritä uudelleen</ArchiveButton>
        </div></ArchiveCard>
      </main>
    )
  }

  if (!selectedRow || !card) {
    return (
      <main className="container mx-auto max-w-3xl px-4 py-8">
        <ArchiveCard><div className="space-y-4 p-5 text-center">
          <h1 className="font-heading text-xl font-semibold">Korttia ei löytynyt</h1>
          <p className="text-muted-foreground">Kortti ei ole enää kokoelmassasi tai siihen ei ole käyttöoikeutta.</p>
          <Link href="/collection"><ArchiveButton>Takaisin kokoelmaan</ArchiveButton></Link>
        </div></ArchiveCard>
      </main>
    )
  }

  return (
    <main className="container mx-auto max-w-4xl px-4 py-6">
      <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
        <button type="button" onClick={() => router.back()} className="inline-flex items-center gap-2 text-sm text-muted-foreground transition-colors hover:text-foreground">
          <ArrowLeft className="h-4 w-4" /> Takaisin kokoelmaan
        </button>
        <Dialog open={deleteDialogOpen} onOpenChange={setDeleteDialogOpen}>
          <DialogTrigger asChild><button type="button" aria-label="Poista kortti kokoelmasta" className="inline-flex h-9 w-9 items-center justify-center rounded-md border border-destructive text-destructive transition-colors hover:bg-destructive/10"><Trash2 className="h-4 w-4"/></button></DialogTrigger>
          <DialogContent>
            <DialogHeader><DialogTitle>Poista kortti kokoelmasta?</DialogTitle><DialogDescription>Tämä poistaa kortin omasta kokoelmastasi. Kortin yhteinen tietue säilyy muiden käyttäjien käytössä.</DialogDescription></DialogHeader>
            <DialogFooter><ArchiveButton onClick={() => setDeleteDialogOpen(false)} disabled={deleting}>Peruuta</ArchiveButton><ArchiveButton onClick={deleteCard} disabled={deleting}>{deleting ? "Poistetaan…" : "Poista kokoelmasta"}</ArchiveButton></DialogFooter>
          </DialogContent>
        </Dialog>
      </div>
      <ArchiveCard className="mb-5">
        <div className="p-5 space-y-4">
          <div className="flex items-center justify-between gap-3"><div><h2 className="font-heading text-xl font-semibold">Omat kokoelmatiedot</h2><p className="mt-1 text-sm text-muted-foreground">Voit halutessasi jakaa valitsemiasi tietoja pelikavereille.</p></div>{!personalDetailsEditing && <ArchiveButton onClick={() => setPersonalDetailsEditing(true)}>Muokkaa tietoja</ArchiveButton>}</div>
          {personalDetailsEditing ? <>
            <div className="space-y-2"><label className="block text-sm font-medium">Kortin kunto</label><select value={condition} onChange={(event) => setCondition(event.target.value)} className={`h-11 w-full rounded-md px-3 text-sm text-foreground ${archiveField}`}>{CONDITIONS.map(([value,label]) => <option key={value} value={value}>{label}</option>)}</select><label className="flex items-center gap-2 text-sm text-muted-foreground"><input type="checkbox" checked={conditionPublic} onChange={(event) => setConditionPublic(event.target.checked)}/> Näytä pelikavereille</label></div>
            <div className="space-y-2"><label className="block text-sm font-medium">Kortin versio</label><label className="flex items-center justify-between gap-3 rounded-lg border border-border/60 bg-background/40 p-3 text-sm"><span>{foil ? "Foil" : "Non-foil"}</span><span className="flex items-center gap-2"><input type="checkbox" checked={foil} onChange={(event) => setFoil(event.target.checked)}/> Foil</span></label><label className="flex items-center gap-2 text-sm text-muted-foreground"><input type="checkbox" checked={foilPublic} onChange={(event) => setFoilPublic(event.target.checked)}/> Näytä pelikavereille</label></div>
            {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
            <div className="flex justify-end gap-2"><ArchiveButton onClick={() => { cancelEdit(); setPersonalDetailsEditing(false) }} disabled={saving}>Peruuta</ArchiveButton><ArchiveButton onClick={async () => { if (await saveDetails()) setPersonalDetailsEditing(false) }} disabled={saving}>{saving ? "Tallennetaan…" : "Tallenna"}</ArchiveButton></div>
          </> : <div className="space-y-3 text-sm"><div className="flex items-center justify-between gap-3"><span className="text-muted-foreground">Kortin kunto</span><span className="font-medium">{CONDITIONS.find(([value]) => value === (selectedRow.condition ?? "near_mint"))?.[1] ?? "Near Mint"}</span></div><div className="flex items-center justify-between gap-3"><span className="text-muted-foreground">Kortin versio</span><span className="font-medium">{selectedRow.foil ? "Foil" : "Non-foil"}</span></div><p className="text-xs text-muted-foreground">{conditionPublic || foilPublic ? `Jaettuna pelikavereille: ${[conditionPublic && "kunto",foilPublic && "versio"].filter(Boolean).join(", ")}` : "Omat tiedot näkyvät vain sinulle."}</p></div>}
        </div>
      </ArchiveCard>
      <ArchiveCard>
        <div className="p-4 sm:p-6">
          <div className="grid gap-6 md:grid-cols-[minmax(0,0.9fr)_minmax(0,1fr)]">
            <div className="mx-auto w-full max-w-[360px]">
              <ArchiveFrame weight="thin" corners={false} centerOrnaments={false} className="overflow-hidden">
                <Image src={selectedRow.custom_image_url || card.image_url || "/images/fallbacks/tcg-fallback.png"} alt={card.name || "Keräilykortti"} width={600} height={840} sizes="(max-width: 768px) 90vw, 360px" className="h-auto w-full object-contain" priority />
              </ArchiveFrame>
            </div>
            <div className="min-w-0 space-y-5">
              <header>
                <h1 className="font-heading text-2xl font-semibold text-foreground">{card.name || "Nimetön kortti"}</h1>
                <p className="mt-1 text-sm text-muted-foreground">Kortin tiedot ja kokoelmamäärä</p>
              </header>
              <dl className="grid grid-cols-2 gap-x-4 gap-y-4 text-sm">
                {card.set_name && <div><dt className="text-muted-foreground">Setti</dt><dd className="mt-1 font-medium text-foreground">{card.set_name}</dd></div>}
                {card.set_code && <div><dt className="text-muted-foreground">Settikoodi</dt><dd className="mt-1 font-medium text-foreground">{card.set_code}</dd></div>}
                {card.rarity && <div><dt className="text-muted-foreground">Harvinaisuus</dt><dd className="mt-1 font-medium text-foreground">{card.rarity}</dd></div>}
                {card.external_id && <div><dt className="text-muted-foreground">Korttitunniste</dt><dd className="mt-1 break-all font-medium text-foreground">{card.external_id}</dd></div>}
              </dl>
              <div className="flex flex-wrap justify-end gap-2">{editing ? <><ArchiveButton onClick={saveDetails} disabled={saving}>{saving ? "Tallennetaan…" : "Tallenna perustiedot"}</ArchiveButton><ArchiveButton onClick={() => { cancelEdit(); setEditing(false) }} disabled={saving}>Peruuta</ArchiveButton></> : <ArchiveButton onClick={() => setEditing(true)}>Muokkaa perustietoja</ArchiveButton>}</div>
              {editing && <div className="space-y-2"><label htmlFor="card-personal-image" className="block text-sm font-medium text-foreground">Oma kuvan URL</label><input id="card-personal-image" type="url" value={customImageUrl} onChange={(event) => setCustomImageUrl(event.target.value)} placeholder="https://…" className={`h-11 w-full rounded-md px-3 text-sm text-foreground ${archiveField}`} /></div>}
              <ArchiveFrame weight="thin" corners={false} centerOrnaments={false}>
                <div className="flex items-center justify-between gap-3 p-3">
                  <div><p className="text-sm text-muted-foreground">Kokoelmassa</p><p className="text-xl font-semibold text-foreground">×{quantity}</p></div>
                  <div className="flex items-center gap-2">
                    <ArchiveIconButton onClick={() => changeQuantity(-1)} disabled={quantityBusy} aria-label="Vähennä kappalemäärää" icon={<Minus className="h-4 w-4" />} />
                    <ArchiveIconButton onClick={() => changeQuantity(1)} disabled={quantityBusy} aria-label="Lisää kappalemäärää" icon={<Plus className="h-4 w-4" />} />
                  </div>
                </div>
              </ArchiveFrame>
              {error && <p role="alert" className="rounded-md border border-destructive/50 bg-destructive/10 p-3 text-sm text-destructive">{error}</p>}
            </div>
          </div>
        </div>
      </ArchiveCard>
    </main>
  )
}
