"use client"

import { useState } from 'react'
import { ArchiveButton, ArchiveCard, ArchiveCardContent, ArchiveCardHeader, ArchiveCardTitle } from '@/components/archive-frame'
import { Input } from '@/components/ui/input'

type SearchPayload = {
  items?: Array<Record<string, unknown>>
  total?: number
  page?: number
  limit?: number
  error?: string
  details?: unknown
}

export default function GrimoireCodexTestPage() {
  const [query, setQuery] = useState("D&D 5e Player's Handbook")
  const [results, setResults] = useState<SearchPayload | null>(null)
  const [selected, setSelected] = useState<Record<string, unknown> | null>(null)
  const [loading, setLoading] = useState(false)
  const [detailsLoading, setDetailsLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [browserTest, setBrowserTest] = useState<string | null>(null)
  const [browserTesting, setBrowserTesting] = useState(false)

  async function search() {
    if (query.trim().length < 2) return
    setLoading(true)
    setError(null)
    setSelected(null)
    try {
      const response = await fetch(`/api/rpg-catalog-test/search?query=${encodeURIComponent(query.trim())}`)
      const data = await response.json()
      if (!response.ok) throw new Error(data.error || 'Haku epäonnistui')
      setResults(data)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Haku epäonnistui')
      setResults(null)
    } finally {
      setLoading(false)
    }
  }

  async function testBrowserConnection() {
    setBrowserTesting(true)
    setBrowserTest(null)
    try {
      const url = new URL('https://db.grimoirecodex.org/api/v1/search')
      url.searchParams.set('q', query.trim() || 'Pathfinder')
      url.searchParams.set('type', 'book')
      url.searchParams.set('limit', '5')
      const response = await fetch(url.toString(), {
        headers: { Accept: 'application/json' },
        cache: 'no-store',
      })
      const contentType = response.headers.get('content-type') || 'content-type puuttuu'
      if (!response.ok) {
        setBrowserTest(`HTTP ${response.status}; ${contentType}`)
      } else if (!contentType.includes('application/json')) {
        setBrowserTest(`Vastaus ei ole JSON: ${contentType}`)
      } else {
        const data = await response.json()
        setBrowserTest(`Selainyhteys toimii: ${data.items?.length ?? 0} tulosta. CORS sallii suoran API-kutsun.`)
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err)
      setBrowserTest(`Selainkutsu estyi: ${message}. Tämä voi tarkoittaa CORS-estettä tai Cloudflare-haastetta.`)
    } finally {
      setBrowserTesting(false)
    }
  }

  async function loadDetails(id: string) {
    setDetailsLoading(true)
    setError(null)
    try {
      const response = await fetch(`/api/rpg-catalog-test/details?id=${encodeURIComponent(id)}`)
      const data = await response.json()
      if (!response.ok) throw new Error(data.error || 'Tietojen haku epäonnistui')
      setSelected(data)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Tietojen haku epäonnistui')
    } finally {
      setDetailsLoading(false)
    }
  }

  const getTitle = (item: Record<string, unknown>) => {
    const doc = item.doc && typeof item.doc === 'object' ? item.doc as Record<string, unknown> : item
    return String(doc.title || doc.name || item.title || item.name || item.id || 'Nimetön tietue')
  }

  const getId = (item: Record<string, unknown>) => String(item.id || item.codex_id || '')

  return (
    <main className="mx-auto w-full max-w-4xl space-y-5 p-4 pb-24">
      <ArchiveCard>
        <ArchiveCardHeader>
          <ArchiveCardTitle>GrimoireCodexDB – testihaku</ArchiveCardTitle>
        </ArchiveCardHeader>
        <ArchiveCardContent className="space-y-3">
          <p className="text-sm opacity-75">Erillinen testinäkymä. Nykyinen RPGGeek-haku ei muutu.</p>
          <div className="flex gap-2">
            <Input value={query} onChange={(event) => setQuery(event.target.value)} onKeyDown={(event) => event.key === 'Enter' && search()} placeholder="Kirjan nimi..." />
            <ArchiveButton onClick={search} disabled={loading}>{loading ? 'Haetaan…' : 'Hae'}</ArchiveButton>
          </div>
          <ArchiveButton onClick={testBrowserConnection} disabled={browserTesting}>
            {browserTesting ? 'Testataan selaimen yhteyttä…' : 'Testaa suora selainyhteys'}
          </ArchiveButton>
          {browserTest && <p className="text-sm break-words">{browserTest}</p>}
          {error && <p className="text-sm text-red-600">{error}</p>}
          {results && (
            <div className="space-y-2">
              <p className="text-sm opacity-75">Tuloksia: {results.total ?? results.items?.length ?? 0}</p>
              {(results.items ?? []).map((item, index) => (
                <button key={getId(item) || index} type="button" onClick={() => getId(item) && loadDetails(getId(item))} className="w-full rounded-lg border p-3 text-left hover:bg-black/5">
                  <span className="block font-medium">{getTitle(item)}</span>
                  <span className="block text-xs opacity-60">{String(item.type || 'book')} · {getId(item)}</span>
                </button>
              ))}
              {results.items?.length === 0 && <p className="text-sm">Ei hakutuloksia.</p>}
            </div>
          )}
        </ArchiveCardContent>
      </ArchiveCard>

      {detailsLoading && <p className="text-sm">Haetaan kirjan tietoja…</p>}
      {selected && (
        <ArchiveCard>
          <ArchiveCardHeader><ArchiveCardTitle>Kirjan täydet tiedot</ArchiveCardTitle></ArchiveCardHeader>
          <ArchiveCardContent>
            <pre className="max-h-[65vh] overflow-auto whitespace-pre-wrap break-words text-xs">{JSON.stringify(selected, null, 2)}</pre>
          </ArchiveCardContent>
        </ArchiveCard>
      )}
      <p className="text-xs opacity-60">Testisivu: /rpg-catalog-test · Lähde: db.grimoirecodex.org</p>
    </main>
  )
}
