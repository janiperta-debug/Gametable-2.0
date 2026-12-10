"use client"

import { useCallback, useEffect, useState } from "react"
import Link from "next/link"
import { ArrowLeft, ImagePlus, Loader2, RefreshCw, Shield, Upload } from "lucide-react"
import { ArchiveButton, ArchiveCard, ArchiveCardContent } from "@/components/archive-frame"
import { checkIsAdmin } from "@/app/actions/admin"
import { applyMiniatureImageEnrichment, getMiniatureImageStats, type MiniatureImageStats } from "@/app/actions/miniature-images"
import { useUser } from "@/hooks/useUser"

const EXAMPLE = JSON.stringify([
  {
    "catalogId": "00000000-0000-4000-8000-000000000000",
    "systemCode": "wh40k",
    "imageUrl": "https://assets.warhammer-community.com/example.jpg",
    "sourceUrl": "https://www.warhammer-community.com/en-gb/articles/example/"
  }
], null, 2)

export default function MiniatureImagesAdminPage() {
  const { user, loading: userLoading } = useUser()
  const [authorized, setAuthorized] = useState<boolean | null>(null)
  const [stats, setStats] = useState<MiniatureImageStats[]>([])
  const [loading, setLoading] = useState(true)
  const [payload, setPayload] = useState(EXAMPLE)
  const [saving, setSaving] = useState(false)
  const [message, setMessage] = useState("")
  const [error, setError] = useState("")

  const refresh = useCallback(async () => {
    setLoading(true)
    const result = await getMiniatureImageStats()
    if (result.error) setError(result.error)
    else setStats(result.stats)
    setLoading(false)
  }, [])

  useEffect(() => {
    if (userLoading) return
    if (!user) { setAuthorized(false); setLoading(false); return }
    let active = true
    void checkIsAdmin().then(async ({ isAdmin }) => {
      if (!active) return
      setAuthorized(isAdmin)
      if (isAdmin) await refresh()
      else setLoading(false)
    }).catch(() => { if (active) { setAuthorized(false); setLoading(false) } })
    return () => { active = false }
  }, [user, userLoading, refresh])

  async function submit() {
    setError("")
    setMessage("")
    let parsed: unknown
    try { parsed = JSON.parse(payload) } catch { setError("JSON-muoto ei ole kelvollinen."); return }
    if (!Array.isArray(parsed)) { setError("Syötä JSON-taulukko kuvatietueista."); return }
    setSaving(true)
    const result = await applyMiniatureImageEnrichment(parsed)
    setSaving(false)
    setMessage(`Tallennettu: ${result.updated}. Ohitettu: ${result.skipped}.`)
    if (result.errors.length) setError(result.errors.join("\n"))
    await refresh()
  }

  if (userLoading || authorized === null) return <main className="min-h-screen page-background flex items-center justify-center"><Loader2 className="h-8 w-8 animate-spin text-accent-gold" /></main>
  if (!authorized) return <main className="min-h-screen page-background p-6"><ArchiveCard><ArchiveCardContent className="p-8 text-center space-y-3"><Shield className="mx-auto h-10 w-10 text-accent-gold"/><h1 className="font-heading text-2xl">Vain ylläpidolle</h1><Link href="/profile" className="text-accent-gold underline">Takaisin profiiliin</Link></ArchiveCardContent></ArchiveCard></main>

  const total = stats.reduce((sum, item) => sum + item.total, 0)
  const images = stats.reduce((sum, item) => sum + item.withImage, 0)

  return <main className="min-h-screen page-background px-3 py-6 sm:px-6">
    <div className="mx-auto max-w-4xl space-y-5">
      <Link href="/admin" className="inline-flex items-center gap-2 text-sm text-accent-gold hover:underline"><ArrowLeft className="h-4 w-4"/> Ylläpidon etusivu</Link>
      <ArchiveCard><ArchiveCardContent className="space-y-5 p-5 sm:p-8">
        <header className="flex items-start gap-3"><ImagePlus className="mt-1 h-8 w-8 shrink-0 text-accent-gold"/><div><h1 className="font-heading text-2xl text-accent-gold sm:text-3xl">Miniatyyrit – kuvarikastus</h1><p className="mt-2 text-sm text-muted-foreground">Tuo katalogiin tarkistetut viralliset kuvat. Olemassa olevia kuvia ei korvata.</p></div></header>
        <div className="grid grid-cols-2 gap-3"><div className="rounded-xl border border-accent-gold/30 bg-black/20 p-4"><p className="text-xs text-muted-foreground">Katalogiyksiköitä</p><p className="mt-1 text-3xl font-heading tabular-nums">{total}</p></div><div className="rounded-xl border border-accent-gold/30 bg-black/20 p-4"><p className="text-xs text-muted-foreground">Kuvallisia yksiköitä</p><p className="mt-1 text-3xl font-heading tabular-nums">{images}</p></div></div>
        <div className="space-y-2"><div className="flex items-center justify-between gap-3"><h2 className="font-heading text-lg">Järjestelmäkohtainen tilanne</h2><button type="button" onClick={() => void refresh()} disabled={loading} className="inline-flex items-center gap-2 text-sm text-accent-gold disabled:opacity-50"><RefreshCw className="h-4 w-4"/> Päivitä</button></div>
          {loading ? <Loader2 className="h-6 w-6 animate-spin text-accent-gold"/> : <div className="space-y-2">{stats.map(item => <div key={item.systemCode} className="flex items-center justify-between gap-3 border-b border-accent-gold/15 py-2 text-sm"><span>{item.systemName}</span><strong className="tabular-nums">{item.withImage} / {item.total}</strong></div>)}</div>}
        </div>
        <div className="space-y-2"><h2 className="font-heading text-lg">Lisää tarkistetut kuvat</h2><p className="text-sm text-muted-foreground">Liitä JSON-taulukko. Jokainen rivi tarvitsee katalogin UUID:n, järjestelmäkoodin, suoran kuvatiedoston URL:n sekä alkuperäisen lähdesivun URL:n. Vain hyväksytyt viralliset kuvalähteet kelpaavat.</p>
          <textarea value={payload} onChange={event => setPayload(event.target.value)} rows={12} spellCheck={false} className="w-full rounded-lg border border-accent-gold/30 bg-black/30 p-3 font-mono text-xs text-foreground focus:outline-none focus:ring-1 focus:ring-accent-gold"/>
          <div className="flex flex-wrap items-center gap-3"><ArchiveButton onClick={submit} disabled={saving}>{saving ? <><Loader2 className="mr-2 h-4 w-4 animate-spin"/>Tallennetaan…</> : <><Upload className="mr-2 h-4 w-4"/>Tuo kuvat</>}</ArchiveButton><button type="button" onClick={() => setPayload("[]")} className="text-sm text-muted-foreground underline">Tyhjennä</button></div>
          {message && <p role="status" className="text-sm text-emerald-400">{message}</p>}
          {error && <pre role="alert" className="whitespace-pre-wrap rounded-lg border border-red-500/30 bg-red-950/20 p-3 text-xs text-red-300">{error}</pre>}
        </div>
        <p className="text-xs text-muted-foreground">Turvallisuus: ylläpitäjäoikeus tarkistetaan palvelimella, kuvatietueen järjestelmä varmistetaan UUID:n perusteella, lähde- ja kuvatunnukset rajataan sallittuihin domaineihin, eikä jo tallennettua kuvaa ylikirjoiteta.</p>
      </ArchiveCardContent></ArchiveCard>
    </div>
  </main>
}
