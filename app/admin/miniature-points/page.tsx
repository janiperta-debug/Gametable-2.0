"use client"

import { useEffect, useMemo, useState } from "react"
import Link from "next/link"
import { ArrowLeft, FileUp, Loader2, Shield, Upload, CheckCircle2 } from "lucide-react"
import { ArchiveButton, ArchiveCard, ArchiveCardContent } from "@/components/archive-frame"
import { checkIsAdmin } from "@/app/actions/admin"
import { useUser } from "@/hooks/useUser"

const DEFAULT_COMMIT = "6eed7b100ae508c1faa76a42bf7b55ecabb59107"

type ImportPreview = {
  sourceVersion: string
  sourceUpdatedAt: string
  sourceCommit: string
  factions: number
  factionScopedUnitEntries: number
  existingUnits: number
  newUnits: number
  costOptions: number
  unitPointRows: number
  wargearAddonRows: number
  wargearRows: number
  unmatched: number
  ambiguous: number
}

type ImportResult = {
  sourceVersion: string
  sourceUpdatedAt: string
  factions: number
  factionScopedUnitEntries: number
  insertedUnits: number
  existingUnits: number
  costOptions: number
  insertedCosts: number
  existingCosts: number
  unitPointRows: number
  wargearAddonRows: number
  wargearRows: number
}

export default function MiniaturePointsAdminPage() {
  const { user, loading: userLoading } = useUser()
  const [authorized, setAuthorized] = useState<boolean | null>(null)
  const [files, setFiles] = useState<File[]>([])
  const [sourceCommit, setSourceCommit] = useState(DEFAULT_COMMIT)
  const [preview, setPreview] = useState<ImportPreview | null>(null)
  const [result, setResult] = useState<ImportResult | null>(null)
  const [busy, setBusy] = useState<"preview" | "publish" | null>(null)
  const [error, setError] = useState("")

  useEffect(() => {
    if (userLoading) return
    if (!user) { setAuthorized(false); return }
    let active = true
    void checkIsAdmin().then(({ isAdmin }) => { if (active) setAuthorized(isAdmin) })
      .catch(() => { if (active) setAuthorized(false) })
    return () => { active = false }
  }, [user, userLoading])

  const totalBytes = useMemo(() => files.reduce((sum, file) => sum + file.size, 0), [files])

  function selectFiles(fileList: FileList | null) {
    const next = Array.from(fileList ?? [])
    setFiles(next)
    setPreview(null)
    setResult(null)
    setError("")
  }

  async function submit(mode: "preview" | "publish") {
    setError("")
    setResult(null)
    if (files.length !== 31) {
      setError(`Valitse kaikki 31 YAML-tiedostoa. Nyt valittuna: ${files.length}.`)
      return
    }
    if (!/^[a-f0-9]{40}$/i.test(sourceCommit.trim())) {
      setError("Lähdecommitin tulee olla 40 merkkiä pitkä SHA-tunniste.")
      return
    }
    if (totalBytes > 4 * 1024 * 1024) {
      setError("Tiedostojen yhteiskoko ylittää 4 Mt.")
      return
    }

    const form = new FormData()
    form.set("sourceCommit", sourceCommit.trim())
    files.forEach(file => form.append("snapshot", file, file.name))
    setBusy(mode)
    try {
      const response = await fetch(`/api/admin/miniature-points-import?mode=${mode}`, {
        method: "POST",
        body: form,
      })
      const data = await response.json()
      if (!response.ok) throw new Error(data.error || "Tuonti epäonnistui.")
      if (mode === "preview") setPreview(data.preview as ImportPreview)
      else { setResult(data.result as ImportResult); setPreview(null) }
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Tuonti epäonnistui.")
    } finally {
      setBusy(null)
    }
  }

  if (userLoading || authorized === null) return <main className="min-h-screen page-background flex items-center justify-center"><Loader2 className="h-8 w-8 animate-spin text-accent-gold" /></main>
  if (!authorized) return <main className="min-h-screen page-background p-6"><ArchiveCard><ArchiveCardContent className="space-y-3 p-8 text-center"><Shield className="mx-auto h-10 w-10 text-accent-gold"/><h1 className="font-heading text-2xl">Vain ylläpidolle</h1><Link href="/profile" className="text-accent-gold underline">Takaisin profiiliin</Link></ArchiveCardContent></ArchiveCard></main>

  return <main className="min-h-screen page-background px-3 py-6 sm:px-6">
    <div className="mx-auto max-w-4xl space-y-5">
      <Link href="/admin" className="inline-flex items-center gap-2 text-sm text-accent-gold hover:underline"><ArrowLeft className="h-4 w-4"/> Ylläpidon etusivu</Link>
      <ArchiveCard><ArchiveCardContent className="space-y-5 p-5 sm:p-8">
        <header className="flex items-start gap-3"><FileUp className="mt-1 h-8 w-8 shrink-0 text-accent-gold"/><div><h1 className="font-heading text-2xl text-accent-gold sm:text-3xl">Warhammer 40,000 – pisteaineistot</h1><p className="mt-2 text-sm text-muted-foreground">Lataa uusi MFM-aineisto, tarkista muutokset ja julkaise pisteet GameTableen.</p></div></header>

        <section className="space-y-3">
          <div><h2 className="font-heading text-lg">1. Valitse aineisto</h2><p className="text-sm text-muted-foreground">Valitse samasta MFM-julkaisusta kaikki 30 ryhmittymien YAML-tiedostoa sekä meta.yaml. Tiedostot löytyvät lähderepositorion data-kansiosta.</p></div>
          <label className="block rounded-xl border border-dashed border-accent-gold/50 bg-black/20 p-5 text-center">
            <FileUp className="mx-auto h-8 w-8 text-accent-gold"/>
            <span className="mt-2 block font-medium">Valitse 31 YAML-tiedostoa</span>
            <span className="mt-1 block text-xs text-muted-foreground">Yhteensä enintään 4 Mt</span>
            <input type="file" accept=".yaml,.yml" multiple onChange={event => selectFiles(event.target.files)} className="mt-4 block w-full text-sm file:mr-3 file:rounded-md file:border-0 file:bg-accent-gold file:px-3 file:py-2 file:font-semibold file:text-black"/>
          </label>
          <p className="text-sm tabular-nums text-muted-foreground">{files.length} / 31 tiedostoa valittuna · {(totalBytes / 1024).toFixed(0)} kt</p>
          <div className="space-y-1"><label htmlFor="source-commit" className="text-sm font-medium">Lähteen Git commit</label><input id="source-commit" value={sourceCommit} onChange={event => { setSourceCommit(event.target.value); setPreview(null); setResult(null) }} spellCheck={false} className="w-full rounded-lg border border-accent-gold/30 bg-black/30 px-3 py-2 font-mono text-xs text-foreground"/></div>
        </section>

        <section className="space-y-3">
          <div><h2 className="font-heading text-lg">2. Tarkista ennen julkaisua</h2><p className="text-sm text-muted-foreground">Esikatselu ei muuta tietokantaa. Se tarkistaa aineiston version, kaikki ryhmittymät sekä yksikkö- ja pistevastaavuudet.</p></div>
          <ArchiveButton onClick={() => void submit("preview")} disabled={busy !== null || files.length !== 31}>{busy === "preview" ? <><Loader2 className="mr-2 h-4 w-4 animate-spin"/>Tarkistetaan…</> : <><FileUp className="mr-2 h-4 w-4"/>Tarkista aineisto</>}</ArchiveButton>
        </section>

        {preview && <section className="space-y-3 rounded-xl border border-accent-gold/30 bg-black/20 p-4">
          <div className="flex items-center gap-2"><CheckCircle2 className="h-5 w-5 text-emerald-400"/><h2 className="font-heading text-lg">Esikatselu hyväksytty</h2></div>
          <p className="text-sm text-muted-foreground">MFM v{preview.sourceVersion} · Päivitetty {preview.sourceUpdatedAt}</p>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
            <Metric label="Ryhmittymiä" value={preview.factions}/>
            <Metric label="Yksikkömerkintöjä" value={preview.factionScopedUnitEntries}/>
            <Metric label="Pistevaihtoehtoja" value={preview.costOptions}/>
            <Metric label="Uusia yksiköitä" value={preview.newUnits}/>
            <Metric label="Jo löytyviä yksiköitä" value={preview.existingUnits}/>
            <Metric label="Yksiköiden pistearvot" value={preview.unitPointRows}/>
          </div>
          <p className="text-xs text-muted-foreground">Lisäksi {preview.wargearAddonRows} varustelisäriviä ja {preview.wargearRows} varusteriviä. Täsmäämättömiä: {preview.unmatched}, epäselviä: {preview.ambiguous}.</p>
          <p className="text-sm">Julkaisu lisää puuttuvat yksiköt ja ottaa uuden pisteversion käyttöön. Aiempi MFM-versio merkitään vanhaksi vasta uuden aineiston tallennuksen jälkeen.</p>
          <ArchiveButton onClick={() => void submit("publish")} disabled={busy !== null}>{busy === "publish" ? <><Loader2 className="mr-2 h-4 w-4 animate-spin"/>Julkaistaan…</> : <><Upload className="mr-2 h-4 w-4"/>Julkaise pisteet</>}</ArchiveButton>
        </section>}

        {result && <section role="status" className="space-y-3 rounded-xl border border-emerald-500/30 bg-emerald-950/20 p-4">
          <div className="flex items-center gap-2"><CheckCircle2 className="h-5 w-5 text-emerald-400"/><h2 className="font-heading text-lg">Pisteaineisto julkaistu</h2></div>
          <p className="text-sm">MFM v{result.sourceVersion} · {result.sourceUpdatedAt}</p>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
            <Metric label="Uusia yksiköitä" value={result.insertedUnits}/>
            <Metric label="Uusia pistearvorivejä" value={result.insertedCosts}/>
            <Metric label="Jo olemassa olevia rivejä" value={result.existingCosts}/>
            <Metric label="Yksikköpisteitä" value={result.unitPointRows}/>
            <Metric label="Varustelisärivejä" value={result.wargearAddonRows}/>
            <Metric label="Varusterivejä" value={result.wargearRows}/>
          </div>
        </section>}

        {error && <pre role="alert" className="whitespace-pre-wrap rounded-lg border border-red-500/30 bg-red-950/20 p-3 text-xs text-red-300">{error}</pre>}
        <p className="text-xs text-muted-foreground">Turvallisuus: kirjautuminen ja Admin-rooli tarkistetaan palvelimella. Palvelin käyttää olemassa olevaa Supabase service client -yhteyttä; salaisia avaimia ei lähetetä selaimeen. Aineistoa ei julkaista, jos ryhmittymät tai yksikkömatchit eivät täsmää.</p>
      </ArchiveCardContent></ArchiveCard>
    </div>
  </main>
}

function Metric({ label, value }: { label: string; value: number }) {
  return <div className="rounded-lg border border-accent-gold/20 bg-black/20 p-3"><p className="text-xs text-muted-foreground">{label}</p><p className="mt-1 text-2xl font-heading tabular-nums">{value.toLocaleString("fi-FI")}</p></div>
}
