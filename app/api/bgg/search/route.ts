import { NextRequest, NextResponse } from 'next/server'
import { XMLParser } from 'fast-xml-parser'
import { createClient } from '@/lib/supabase/server'

const BGG_API_TOKEN = process.env.BGG_API_TOKEN

interface SearchResult {
  id: number
  name: string
  yearPublished: number | null
  thumbnail?: string
}

interface CatalogGame {
  bgg_id: number
  name: string
  year: number | null
  thumbnail_url: string | null
}

const BGG_MIN_REQUEST_INTERVAL_MS = 5000
let lastBggRequestAt = 0

async function waitForBggRateLimit(): Promise<void> {
  const elapsed = Date.now() - lastBggRequestAt
  const waitMs = Math.max(0, BGG_MIN_REQUEST_INTERVAL_MS - elapsed)
  if (waitMs > 0) await new Promise(resolve => setTimeout(resolve, waitMs))
}

async function fetchBggXml(url: string, headers: Record<string, string>, label: string): Promise<Response> {
  let response: Response | null = null

  for (let attempt = 0; attempt < 4; attempt++) {
    await waitForBggRateLimit()
    const startedAt = Date.now()
    response = await fetch(url, { headers, cache: 'no-store', signal: AbortSignal.timeout(15000) })
    lastBggRequestAt = Date.now()

    console.info('[BGG search diagnostic]', {
      request: label,
      attempt: attempt + 1,
      status: response.status,
      contentType: response.headers.get('content-type'),
      durationMs: lastBggRequestAt - startedAt,
      retryAfter: response.headers.get('Retry-After'),
    })

    if (response.status !== 202) return response

    if (attempt < 3) {
      const retryAfter = Number(response.headers.get('Retry-After'))
      const delayMs = Number.isFinite(retryAfter) && retryAfter > 0
        ? retryAfter * 1000
        : 5000 * (attempt + 1)
      await new Promise(resolve => setTimeout(resolve, delayMs))
    }
  }

  return response!
}

function parseXMLSearchResults(xmlText: string): SearchResult[] {
  if (!xmlText || xmlText.length < 50) {
    return []
  }

  const parser = new XMLParser({
    ignoreAttributes: false,
    attributeNamePrefix: '@_',
  })
  const result = parser.parse(xmlText)

  if (!result.items || !result.items.item) {
    return []
  }

  const items = Array.isArray(result.items.item) 
    ? result.items.item 
    : [result.items.item]

  return items.slice(0, 20).map((item: Record<string, unknown>) => {
    const nameData = item.name
    let name = ''
    if (Array.isArray(nameData)) {
      const primary = nameData.find((n: Record<string, unknown>) => n['@_type'] === 'primary')
      name = primary ? String(primary['@_value'] || '') : String(nameData[0]?.['@_value'] || '')
    } else if (nameData && typeof nameData === 'object') {
      name = String((nameData as Record<string, unknown>)['@_value'] || '')
    }

    const yearData = item.yearpublished as Record<string, unknown> | undefined
    const yearPublished = yearData ? parseInt(String(yearData['@_value']), 10) || null : null

    return {
      id: parseInt(String(item['@_id']), 10),
      name,
      yearPublished,
    }
  })
}

type ThingMeta = {
  thumbnail: string | null
  type: string
  primaryName: string | null
  alternateNames: string[]
  baseGame: { bggId: number; name: string } | null
}

async function fetchThingMeta(
  ids: number[],
  headers: Record<string, string>
): Promise<Map<number, ThingMeta>> {
  const metaMap = new Map<number, ThingMeta>()

  if (ids.length === 0) return metaMap

  try {
    const idsParam = ids.join(',')
    const detailsUrl = `https://boardgamegeek.com/xmlapi2/thing?id=${idsParam}`
    
    await waitForBggRateLimit()
    const response = await fetch(detailsUrl, { headers, cache: 'no-store', signal: AbortSignal.timeout(15000) })
    lastBggRequestAt = Date.now()
    console.info('[BGG search diagnostic]', {
      request: 'thing-metadata',
      status: response.status,
      contentType: response.headers.get('content-type'),
      retryAfter: response.headers.get('Retry-After'),
    })
    
    if (!response.ok) {
      console.log("BGG thing batch fetch failed:", response.status)
      return metaMap
    }

    const xmlText = await response.text()
    const parser = new XMLParser({
      ignoreAttributes: false,
      attributeNamePrefix: '@_',
    })
    const result = parser.parse(xmlText)

    if (!result.items || !result.items.item) {
      return metaMap
    }

    const items = Array.isArray(result.items.item) 
      ? result.items.item 
      : [result.items.item]

    for (const item of items) {
      const id = parseInt(String(item['@_id']), 10)
      const thumbnail = (item.thumbnail as string | undefined) || null
      const type = String(item['@_type'] || 'boardgame')
      const nameEntries = Array.isArray(item.name) ? item.name : item.name ? [item.name] : []
      const primaryNameEntry = nameEntries.find((entry: Record<string, unknown>) => entry['@_type'] === 'primary')
      const primaryName = primaryNameEntry ? String(primaryNameEntry['@_value'] || '') : null
      const alternateNames = nameEntries
        .filter((entry: Record<string, unknown>) => entry['@_type'] === 'alternate')
        .map((entry: Record<string, unknown>) => String(entry['@_value'] || ''))
        .filter(Boolean)

      let baseGame: { bggId: number; name: string } | null = null
      if (type === 'boardgameexpansion') {
        const links = Array.isArray(item.link) ? item.link : item.link ? [item.link] : []
        const inbound = links.find(
          (l: Record<string, unknown>) =>
            l['@_type'] === 'boardgameexpansion' && String(l['@_inbound']) === 'true',
        )
        if (inbound) {
          const baseId = parseInt(String(inbound['@_id']), 10)
          if (!Number.isNaN(baseId)) {
            baseGame = { bggId: baseId, name: String(inbound['@_value'] || '') }
          }
        }
      }

      metaMap.set(id, { thumbnail, type, primaryName, alternateNames, baseGame })
    }
  } catch (error) {
    console.error("BGG thing batch fetch error:", error)
  }

  return metaMap
}

async function fetchBggVersionDiagnostics(
  gameId: number,
  headers: Record<string, string>
): Promise<void> {
  const url = `https://boardgamegeek.com/xmlapi2/thing?id=${gameId}&versions=1`
  const response = await fetchBggXml(url, headers, `versions-diagnostic-${gameId}`)
  const xmlText = response.ok ? await response.text() : ''

  if (!response.ok || !xmlText) {
    console.info('[BGG versions diagnostic] request unavailable', {
      gameId,
      status: response.status,
      bodyLength: xmlText.length,
    })
    return
  }

  const parser = new XMLParser({ ignoreAttributes: false, attributeNamePrefix: '@_' })
  const parsed = parser.parse(xmlText)
  const rawItem = parsed.items?.item
  const item = Array.isArray(rawItem) ? rawItem[0] : rawItem
  const rawVersions = item?.versions?.item
  const versions = rawVersions ? (Array.isArray(rawVersions) ? rawVersions : [rawVersions]) : []

  console.info('[BGG versions diagnostic] parsed versions', {
    gameId,
    versionCount: versions.length,
    versions: versions.slice(0, 30).map((version: Record<string, unknown>) => {
      const names = Array.isArray(version.name) ? version.name : version.name ? [version.name] : []
      const links = Array.isArray(version.link) ? version.link : version.link ? [version.link] : []
      return {
        id: version['@_id'],
        names: names.map((name: Record<string, unknown>) => ({ type: name['@_type'], value: name['@_value'] })),
        yearPublished: version.yearpublished,
        publishers: links.filter((link: Record<string, unknown>) => link['@_type'] === 'boardgamepublisher').map((link: Record<string, unknown>) => link['@_value']),
        languages: links.filter((link: Record<string, unknown>) => link['@_type'] === 'language').map((link: Record<string, unknown>) => link['@_value']),
        thumbnail: version.thumbnail ?? null,
        image: version.image ?? null,
      }
    }),
  })
}

async function searchCatalog(query: string): Promise<CatalogGame[]> {
  try {
    const supabase = await createClient()
    const normalizedQuery = query.trim()

    const { data, error } = await supabase
      .from('games')
      .select('bgg_id, name, year, thumbnail_url')
      .eq('category', 'board_game')
      .not('bgg_id', 'is', null)
      .ilike('name', `%${normalizedQuery}%`)
      .limit(20)

    if (error) {
      console.error('Catalog board game search failed:', error)
      return []
    }

    return (data ?? []) as CatalogGame[]
  } catch (error) {
    console.error('Catalog board game search error:', error)
    return []
  }
}

function mapCatalogResults(games: CatalogGame[]): SearchResult[] {
  return games.map(game => ({
    id: game.bgg_id,
    name: game.name,
    yearPublished: game.year,
    thumbnail: game.thumbnail_url ?? undefined,
  }))
}

function mergeSearchResults(catalogResults: SearchResult[], bggResults: SearchResult[]): SearchResult[] {
  const merged = new Map<number, SearchResult>()

  for (const result of catalogResults) {
    merged.set(result.id, result)
  }

  for (const result of bggResults) {
    if (!merged.has(result.id)) {
      merged.set(result.id, result)
    }
  }

  return Array.from(merged.values())
}

function normalizeSearchText(value: string): string {
  return value.normalize('NFD').replace(/[\\u0300-\\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()
}

function getSearchRelevance(result: SearchResult, meta: ThingMeta | undefined, query: string): number {
  const normalizedQuery = normalizeSearchText(query)
  const names = [result.name, meta?.primaryName, ...(meta?.alternateNames ?? [])]
    .filter((name): name is string => Boolean(name))
    .map(normalizeSearchText)
  if (names.some(name => name === normalizedQuery)) return 0
  if (names.some(name => name.startsWith(normalizedQuery))) return 1
  if (names.some(name => name.includes(normalizedQuery))) return 2
  return 3
}

export async function GET(request: NextRequest) {
  const searchParams = request.nextUrl.searchParams
  const query = searchParams.get('query')

  if (!query) {
    return NextResponse.json({ error: 'Query parameter is required' }, { status: 400 })
  }

  const headers: Record<string, string> = {
    'Accept': 'application/xml, text/xml, */*',
  }

  if (BGG_API_TOKEN) {
    headers['Authorization'] = `Bearer ${BGG_API_TOKEN}`
  }

  let catalogResults: CatalogGame[] = []

  try {
    console.info('[BGG search diagnostic] request received', { query: query.trim() })
    catalogResults = await searchCatalog(query)
    console.info('[BGG search diagnostic] catalog response', {
      count: catalogResults.length,
      results: catalogResults.map(game => ({ id: game.bgg_id, name: game.name, year: game.year })),
    })

    // Catalog-first means local Catalog data is preferred, not that BGG is skipped.
    // BGG remains the complementary source so broader matches and expansions stay visible.
    const baseUrl = `https://boardgamegeek.com/xmlapi2/search?query=${encodeURIComponent(query)}&type=boardgame`
    // BGG requests are deliberately sequential and spaced to avoid API throttling.
    const exactResponse = await fetchBggXml(`${baseUrl}&exact=1`, headers, 'exact-search')
    const exactXml = exactResponse.ok ? await exactResponse.text() : ''
    const exactResults = parseXMLSearchResults(exactXml)
    console.info('[BGG search diagnostic] exact response parsed', {
      status: exactResponse.status,
      bodyLength: exactXml.length,
      parsedItems: exactResults.length,
      results: exactResults.map(game => ({ id: game.id, name: game.name, year: game.yearPublished })),
      hasItemsRoot: exactXml.toLowerCase().includes('<items'),
    })

    const broadResponse = await fetchBggXml(baseUrl, headers, 'broad-search')
    const broadXml = broadResponse.ok ? await broadResponse.text() : ''
    const broadResults = parseXMLSearchResults(broadXml)
    console.info('[BGG search diagnostic] broad response parsed', {
      status: broadResponse.status,
      bodyLength: broadXml.length,
      parsedItems: broadResults.length,
      results: broadResults.map(game => ({ id: game.id, name: game.name, year: game.yearPublished })),
      hasItemsRoot: broadXml.toLowerCase().includes('<items'),
    })
    const bggResults = [...exactResults, ...broadResults].filter((result, index, all) =>
      all.findIndex(candidate => candidate.id === result.id) === index
    )
    const merged = mergeSearchResults(mapCatalogResults(catalogResults), bggResults)
    console.info('[BGG search diagnostic] merged results', {
      count: merged.length,
      results: merged.map(game => ({ id: game.id, name: game.name, year: game.yearPublished })),
    })

    if (merged.length === 0) {
      return NextResponse.json({ results: [] })
    }

    // One-off diagnostic for the known Trouble/Kimble family; does not change results or stored data.
    if (normalizeSearchText(query) === 'kimble') {
      await fetchBggVersionDiagnostics(1410, headers)
    }

    // Enrich every unique candidate before ranking so local catalog order cannot
    // crowd out a better BGG match and alternate names participate in relevance.
    const meta = await fetchThingMeta(merged.map(r => r.id), headers)

    const annotated = merged.map(r => {
      const m = meta.get(r.id)
      const isExpansion = m?.type === 'boardgameexpansion'
      return {
        ...r,
        name: m?.primaryName || r.name,
        thumbnail: m?.thumbnail || r.thumbnail || null,
        type: isExpansion ? ('expansion' as const) : ('base' as const),
        baseGame: m?.baseGame || null,
      }
    })
    annotated.sort((a, b) => getSearchRelevance(a, meta.get(a.id), query) - getSearchRelevance(b, meta.get(b.id), query))
    const results = annotated.slice(0, 20)
    console.info('[BGG search diagnostic] ranked results', {
      count: results.length,
      results: results.map(game => ({ id: game.id, name: game.name, relevance: getSearchRelevance(game, meta.get(game.id), query) })),
    })

    return NextResponse.json({ results })
  } catch (error) {
    console.error('BGG search error:', error)
    return NextResponse.json({ 
      results: mapCatalogResults(catalogResults), 
      error: 'BoardGameGeek search temporarily unavailable' 
    })
  }
}
