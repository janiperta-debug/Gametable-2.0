"use client"

import { useCallback, useEffect, useState } from "react"
import { useParams, useRouter } from "next/navigation"
import Image from "next/image"
import { ArrowLeft, Loader2, Trash2 } from "lucide-react"
import { getUserMiniatureDetails, updateUserMiniatureDetails, removeUserMiniatureFromCollection, type MiniatureDetailData, type PaintStatus } from "@/app/actions/miniatures"
import { ArchiveButton, ArchiveCard, ArchiveFrame, archiveField } from "@/components/archive-frame"
import { useTranslations } from "@/lib/i18n"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog"

const PAINT_STATUSES: PaintStatus[] = ["unpainted", "primed", "in_progress", "painted", "based"]

export default function MiniatureDetailPage() {
  const params = useParams()
  const router = useRouter()
  const t = useTranslations()
  const id = params.id as string
  const [detail, setDetail] = useState<MiniatureDetailData | null>(null)
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState("")
  const [name, setName] = useState("")
  const [systemName, setSystemName] = useState("")
  const [factionName, setFactionName] = useState("")
  const [unitType, setUnitType] = useState("")
  const [modelCount, setModelCount] = useState("1")
  const [pointsTotal, setPointsTotal] = useState("")
  const [paintStatus, setPaintStatus] = useState<PaintStatus>("unpainted")
  const [imageUrl, setImageUrl] = useState("")
  const [notes, setNotes] = useState("")
  const [isWarlord, setIsWarlord] = useState(false)
  const [editing, setEditing] = useState(false)
  const [personalDetailsEditing, setPersonalDetailsEditing] = useState(false)
  const [deleteDialogOpen, setDeleteDialogOpen] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const [paintStatusPublic, setPaintStatusPublic] = useState(false)
  const [notesPublic, setNotesPublic] = useState(false)
  const [modelCountPublic, setModelCountPublic] = useState(false)

  const loadDetail = useCallback(async () => {
    setLoading(true)
    setError("")
    const result = await getUserMiniatureDetails(id)
    if (!result.success || !result.data) {
      setError(result.error || t("collection.miniatureDetail.loadFailed"))
      setLoading(false)
      return
    }
    const value = result.data
    setDetail(value)
    setName(value.name)
    setSystemName(value.systemName ?? "")
    setFactionName(value.factionName ?? "")
    setUnitType(value.unitType ?? "")
    setModelCount(String(value.modelCount))
    setPointsTotal(value.pointsTotal == null ? "" : String(value.pointsTotal))
    setPaintStatus(value.paintStatus)
    setImageUrl(value.imageUrl ?? "")
    setNotes(value.notes ?? "")
    setIsWarlord(value.isWarlord)
    setPaintStatusPublic(value.paintStatusPublic)
    setNotesPublic(value.notesPublic)
    setModelCountPublic(value.modelCountPublic)
    setLoading(false)
  }, [id, t])

  useEffect(() => {
    void loadDetail()
  }, [loadDetail])

  async function save() {
    if (!detail) return
    setSaving(true)
    setError("")
    const result = await updateUserMiniatureDetails(detail.id, detail.kind, {
      name,
      systemName,
      factionName,
      unitType,
      modelCount: Number(modelCount),
      pointsTotal: pointsTotal.trim() === "" ? null : Number(pointsTotal),
      paintStatus,
      imageUrl,
      notes,
      isWarlord,
      paintStatusPublic,
      notesPublic,
      modelCountPublic,
    })
    setSaving(false)
    if (!result.success) {
      setError(result.error || t("collection.miniatureDetail.saveFailed"))
      return
    }
    await loadDetail()
    setPersonalDetailsEditing(false)
  }

  async function deleteMiniature() {
    if (!detail) return
    setDeleting(true)
    setError("")
    const result = await removeUserMiniatureFromCollection(detail.id, detail.kind)
    setDeleting(false)
    if (result.success) router.push("/collection?category=miniatures")
    else setError(result.error || "Miniatyyrin poistaminen kokoelmasta epäonnistui.")
  }

  function cancelEdit() {
    if (!detail) return
    setName(detail.name)
    setSystemName(detail.systemName ?? "")
    setFactionName(detail.factionName ?? "")
    setUnitType(detail.unitType ?? "")
    setModelCount(String(detail.modelCount))
    setPointsTotal(detail.pointsTotal == null ? "" : String(detail.pointsTotal))
    setPaintStatus(detail.paintStatus)
    setImageUrl(detail.imageUrl ?? "")
    setNotes(detail.notes ?? "")
    setIsWarlord(detail.isWarlord)
    setModelCountPublic(detail.modelCountPublic)
    setPaintStatusPublic(detail.paintStatusPublic)
    setNotesPublic(detail.notesPublic)
    setError("")
  }

  if (loading) {
    return <div className="flex min-h-[60vh] items-center justify-center"><Loader2 className="h-8 w-8 animate-spin text-accent-gold" /></div>
  }

  if (!detail) {
    return (
      <main className="container mx-auto max-w-3xl px-4 py-8">
        <ArchiveCard><div className="space-y-4 p-5">
          <h1 className="font-heading text-xl font-semibold">{t("collection.miniatureDetail.notFound")}</h1>
          <p className="text-sm text-muted-foreground">{error}</p>
          <ArchiveButton onClick={() => router.push(detail ? (detail.systemCode || detail.systemName ? `/collection?category=miniatures&miniatureSystem=${encodeURIComponent(detail.systemCode || detail.systemName || "")}` : "/collection?category=miniatures") : "/collection?category=miniatures")}>{t("collection.miniatureDetail.backToCollection")}</ArchiveButton>
        </div></ArchiveCard>
      </main>
    )
  }

  const fieldClass = `h-11 w-full rounded-md px-3 text-sm text-foreground ${archiveField}`
  const labelClass = "mb-1.5 block text-sm font-medium text-foreground"

  return (
    <main className="container mx-auto max-w-5xl px-4 py-6">
      <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
        <button type="button" onClick={() => router.push(detail.systemCode || detail.systemName ? `/collection?category=miniatures&miniatureSystem=${encodeURIComponent(detail.systemCode || detail.systemName || "")}` : "/collection?category=miniatures")} className="inline-flex items-center gap-2 text-sm text-muted-foreground transition-colors hover:text-foreground">
          <ArrowLeft className="h-4 w-4" /> {t("collection.miniatureDetail.back")}
        </button>
        <div className="flex items-center gap-2">
          {editing ? <><ArchiveButton onClick={save} disabled={saving}>{saving ? "Tallennetaan…" : "Tallenna"}</ArchiveButton><ArchiveButton onClick={() => { cancelEdit(); setEditing(false) }} disabled={saving}>Peruuta</ArchiveButton></> : <ArchiveButton onClick={() => setEditing(true)}>Muokkaa perustietoja</ArchiveButton>}
          <Dialog open={deleteDialogOpen} onOpenChange={setDeleteDialogOpen}>
            <DialogTrigger asChild><button type="button" aria-label="Poista miniatyyri kokoelmasta" className="inline-flex h-9 w-9 items-center justify-center rounded-md border border-destructive text-destructive transition-colors hover:bg-destructive/10"><Trash2 className="h-4 w-4"/></button></DialogTrigger>
            <DialogContent>
              <DialogHeader><DialogTitle>Poista miniatyyri kokoelmasta?</DialogTitle><DialogDescription>Tämä poistaa miniatyyrin omasta kokoelmastasi. Yhteinen miniatyyriluettelon tietue säilyy ennallaan.</DialogDescription></DialogHeader>
              <DialogFooter><ArchiveButton onClick={() => setDeleteDialogOpen(false)} disabled={deleting}>Peruuta</ArchiveButton><ArchiveButton onClick={deleteMiniature} disabled={deleting}>{deleting ? "Poistetaan…" : "Poista kokoelmasta"}</ArchiveButton></DialogFooter>
            </DialogContent>
          </Dialog>
        </div>
      </div>
      <ArchiveCard className="mb-5">
        <div className="p-5 space-y-4">
          <div className="flex items-center justify-between gap-3"><div><h2 className="font-heading text-xl font-semibold">Omat kokoelmatiedot</h2><p className="mt-1 text-sm text-muted-foreground">Voit halutessasi jakaa valitsemiasi tietoja pelikavereille.</p></div>{!personalDetailsEditing && <ArchiveButton onClick={() => setPersonalDetailsEditing(true)}>Muokkaa tietoja</ArchiveButton>}</div>
          {personalDetailsEditing ? <>
            <div><label className={labelClass}>{t("collection.miniatureDetail.modelCount")}</label><input type="number" min="1" step="1" value={modelCount} onChange={(event) => setModelCount(event.target.value)} className={fieldClass}/><label className="mt-2 flex items-center gap-2 text-sm text-muted-foreground"><input type="checkbox" checked={modelCountPublic} onChange={(event) => setModelCountPublic(event.target.checked)}/> Näytä pelikavereille</label></div>
            <div><label className={labelClass}>{t("collection.miniatureDetail.paintStatus")}</label><select value={paintStatus} onChange={(event) => setPaintStatus(event.target.value as PaintStatus)} className={fieldClass}>{PAINT_STATUSES.map((status) => <option key={status} value={status}>{t(`collection.miniatureView.paintStatuses.${status}`)}</option>)}</select><label className="mt-2 flex items-center gap-2 text-sm text-muted-foreground"><input type="checkbox" checked={paintStatusPublic} onChange={(event) => setPaintStatusPublic(event.target.checked)}/> Näytä pelikavereille</label></div>
            <div><label className={labelClass}>{t("collection.miniatureDetail.notes")}</label><textarea value={notes} onChange={(event) => setNotes(event.target.value)} rows={3} className={`w-full rounded-md px-3 py-2 text-sm text-foreground ${archiveField}`}/><label className="mt-2 flex items-center gap-2 text-sm text-muted-foreground"><input type="checkbox" checked={notesPublic} onChange={(event) => setNotesPublic(event.target.checked)}/> Näytä pelikavereille</label></div>
            {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
            <div className="flex justify-end gap-2"><ArchiveButton onClick={() => { cancelEdit(); setPersonalDetailsEditing(false) }} disabled={saving}>Peruuta</ArchiveButton><ArchiveButton onClick={save} disabled={saving}>{saving ? "Tallennetaan…" : "Tallenna"}</ArchiveButton></div>
          </> : <div className="space-y-3 text-sm"><div className="flex items-center justify-between gap-3"><span className="text-muted-foreground">{t("collection.miniatureDetail.modelCount")}</span><span className="font-medium">{detail.modelCount}</span></div><div className="flex items-center justify-between gap-3"><span className="text-muted-foreground">{t("collection.miniatureDetail.paintStatus")}</span><span className="font-medium">{t(`collection.miniatureView.paintStatuses.${detail.paintStatus}`)}</span></div><div className="space-y-1"><span className="text-muted-foreground">{t("collection.miniatureDetail.notes")}</span><p className="whitespace-pre-wrap">{detail.notes || "Ei muistiinpanoja"}</p></div><p className="text-xs text-muted-foreground">{(modelCountPublic || paintStatusPublic || notesPublic) ? `Jaettuna pelikavereille: ${[modelCountPublic && "mallimäärä",paintStatusPublic && "maalaustilanne",notesPublic && "muistiinpanot"].filter(Boolean).join(", ")}` : "Omat tiedot näkyvät vain sinulle."}</p></div>}
        </div>
      </ArchiveCard>
      <ArchiveCard>
        <div className="p-4 sm:p-6">
          <div className="grid gap-6 md:grid-cols-[minmax(0,0.85fr)_minmax(0,1fr)]">
            <div className="mx-auto w-full max-w-[420px]">
              <ArchiveFrame weight="thin" corners={false} centerOrnaments={false} className="overflow-hidden">
                <div className="relative aspect-[4/5] bg-black/20">
                  <Image src={detail.imageUrl || "/images/fallbacks/miniatures-fallback.png"} alt={detail.name} fill sizes="(max-width: 768px) 90vw, 420px" className="object-contain" priority />
                </div>
              </ArchiveFrame>
            </div>
            <div className="min-w-0 space-y-5">
              <header>
                <p className="text-xs uppercase tracking-wider text-accent-gold">{detail.systemName || t("collection.miniatureDetail.miniature")}</p>
                <h1 className="mt-1 font-heading text-2xl font-semibold text-foreground">{detail.name}</h1>
                {detail.factionName && <p className="mt-1 text-sm text-muted-foreground">{detail.factionName}</p>}
              </header>

              <div className="grid grid-cols-2 gap-3 text-sm">
                {detail.unitType && <div><p className="text-muted-foreground">{t("collection.miniatureDetail.unitType")}</p><p className="mt-1 font-medium">{detail.unitType}</p></div>}
                {detail.basePoints != null && <div><p className="text-muted-foreground">{t("collection.miniatureDetail.basePoints")}</p><p className="mt-1 font-medium">{detail.basePoints} pts</p></div>}
              </div>

              <div className="grid grid-cols-2 gap-3 text-sm">
                <div><p className="text-muted-foreground">{t("collection.miniatureDetail.points")}</p><p className="mt-1 font-medium">{detail.pointsTotal ?? detail.basePoints ?? "—"}</p></div>
                {detail.kind === "catalog" && <div><p className="text-muted-foreground">Rooli</p><p className="mt-1 font-medium">{detail.isWarlord ? "Warlord" : "Ei Warlord"}</p></div>}
              </div>
              {editing ? <div className="space-y-4">
                <div>
                  <label className={labelClass}>{t("collection.miniatureDetail.name")}</label>
                  <input value={name} onChange={(event) => setName(event.target.value)} className={fieldClass} />
                </div>
                {detail.kind === "custom" && <>
                  <div><label className={labelClass}>{t("collection.miniatureDetail.system")}</label><input value={systemName} onChange={(event) => setSystemName(event.target.value)} className={fieldClass} /></div>
                  <div><label className={labelClass}>{t("collection.miniatureDetail.faction")}</label><input value={factionName} onChange={(event) => setFactionName(event.target.value)} className={fieldClass} /></div>
                  <div><label className={labelClass}>{t("collection.miniatureDetail.unitType")}</label><input value={unitType} onChange={(event) => setUnitType(event.target.value)} className={fieldClass} /></div>
                </>}
                <div className="grid grid-cols-2 gap-3">
                  <div><label className={labelClass}>{t("collection.miniatureDetail.points")}</label><input type="number" min="0" step="1" value={pointsTotal} onChange={(event) => setPointsTotal(event.target.value)} placeholder={detail.basePoints == null ? "—" : String(detail.basePoints)} className={fieldClass} /></div>
                </div>
                <div><label className={labelClass}>{t("collection.miniatureDetail.imageUrl")}</label><input type="url" value={imageUrl} onChange={(event) => setImageUrl(event.target.value)} className={fieldClass} placeholder="https://..." /></div>
                {detail.kind === "catalog" && (
                  <label className="flex items-center gap-3 rounded-lg border border-border/60 bg-background/40 p-3 text-sm text-foreground">
                    <input type="checkbox" checked={isWarlord} onChange={(event) => setIsWarlord(event.target.checked)} className="h-4 w-4 accent-[var(--archive-gold,#d9b65c)]" />
                    {t("collection.miniatureDetail.warlord")}
                  </label>
                )}
                {error && <p role="alert" className="rounded-md border border-destructive/50 bg-destructive/10 p-3 text-sm text-destructive">{error}</p>}
              </div> : null}
              {!editing && error && <p role="alert" className="rounded-md border border-destructive/50 bg-destructive/10 p-3 text-sm text-destructive">{error}</p>}
            </div>
          </div>
        </div>
      </ArchiveCard>
    </main>
  )
}
