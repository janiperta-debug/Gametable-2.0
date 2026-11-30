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


async function fetchBggXml(url: string, headers: Record<string, string>): Promise<Response> {
  let response: Response | null = null
  for (let attempt = 0; attempt < 4; attempt++) {
    response = await fetch(url, { headers, cache: 'no-store', signal: AbortSignal.timeout(15000) })
    if (response.status !== 202) return response
    if (attempt < 3) {
      const retryAfter = Number(response.headers.get('Retry-After'))
      await new Promise(resolve => setTimeout(resolve, Number.isFinite(retryAfter) && retryAfter > 0 ? Math.min(retryAfter * 1000, 4000) : 1200 * (attempt + 1)))
    }
  }
  return response!
}

function parseXMLSearchResults(xmlText: string): SearchResult[] {
  if (!xmlText || xmlText.length < 50) return []

  const parser = new XMLParser({ ignoreAttributes: false, attributeNamePrefix: '@_' })
  const result = parser.parse(xmlText)
  if (!result.items || !result.items.item) return []

  const items = Array.isArray(result.items.item) ? result.items.item : [result.items.item]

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

function addThumbnailsFromXml(xmlText: string, thumbnailMap: Map<number, string>) {
  if (!xmlText) return

  const parser = new XMLParser({ ignoreAttributes: false, attributeNamePrefix: '@_' })
  const result = parser.parse(xmlText)
  if (!result.items || !result.items.item) return

  const items = Array.isArray(result.items.item) ? result.items.item : [result.items.item]
  for (const item of items) {
    const id = parseInt(String(item['@_id']), 10)
    const thumbnail = typeof item.thumbnail === 'string' ? item.thumbnail : null
    if (Number.isFinite(id) && thumbnail) thumbnailMap.set(id, thumbnail)
  }
}

async function fetchThumbnails(ids: number[], headers: Record<string, string>): Promise<Map<number, string>> {
  const thumbnailMap = new Map<number, string>()
  if (ids.length === 0) return thumbnailMap

  // Use the same source fallback as /api/rpgg/details:
  // RPGGeek first, then BoardGameGeek if RPGGeek blocks or omits the image.
  const hosts = ['https://rpggeek.com', 'https://boardgamegeek.com']

  // Batch requests are preferred to avoid one request per result.
  for (const host of hosts) {
    const missingIds = ids.filter(id => !thumbnailMap.has(id))
    if (missingIds.length === 0) break

    try {
      const response = await fetch(
        `${host}/xmlapi2/thing?id=${missingIds.join(',')}`,
        { headers, cache: 'no-store' },
      )
      if (response.ok) {
        addThumbnailsFromXml(await response.text(), thumbnailMap)
      } else {
        console.warn(`RPG thumbnail batch fetch from ${host} failed:`, response.status)
      }
    } catch (error) {
      console.error(`RPG thumbnail batch fetch from ${host} error:`, error)
    }
  }

  // If a batch response omitted particular items, retry only those IDs
  // individually against both hosts, matching the details endpoint behavior.
  for (const id of ids.filter(id => !thumbnailMap.has(id))) {
    for (const host of hosts) {
      try {
        const response = await fetch(
          `${host}/xmlapi2/thing?id=${id}`,
          { headers, cache: 'no-store' },
        )
        if (!response.ok) {
          console.warn(`RPG thumbnail fetch from ${host} failed for ${id}:`, response.status)
          continue
        }

        addThumbnailsFromXml(await response.text(), thumbnailMap)
        if (thumbnailMap.has(id)) break
      } catch (error) {
        console.error(`RPG thumbnail fetch from ${host} error for ${id}:`, error)
      }
    }
  }

  return thumbnailMap
}

async function searchCatalog(query: string): Promise<CatalogGame[]> {
  try {
    const supabase = await createClient()
    const normalizedQuery = query.trim()
    const matches = new Map<number, CatalogGame>()

    const addGames = (games: CatalogGame[] | null) => {
      for (const game of games ?? []) {
        if (Number.isFinite(game.bgg_id)) matches.set(game.bgg_id, game)
      }
    }

    // Name search in the shared catalog.
    const { data: nameMatches, error: nameError } = await supabase
      .from('games')
      .select('bgg_id, name, year, thumbnail_url')
      .eq('category', 'rpg')
      .not('bgg_id', 'is', null)
      .ilike('name', `%${normalizedQuery}%`)
      .limit(20)

    if (nameError) console.error('RPG catalog name search failed:', nameError)
    addGames((nameMatches ?? []) as CatalogGame[])

    // ISBN and subtitle search in the RPG-specific product metadata.
    const compactQuery = normalizedQuery.replace(/[\s-]/g, '')
    const looksLikeIsbn = /^(?:\d{9}[\dXx]|\d{13})$/.test(compactQuery)
    const metadataFilter = looksLikeIsbn
      ? `isbn_10.eq.${compactQuery},isbn_13.eq.${compactQuery}`
      : `subtitle.ilike.%${normalizedQuery}%`

    const { data: metadataMatches, error: metadataError } = await supabase
      .from('rpg_product_details')
      .select('game:games!inner(bgg_id, name, year, thumbnail_url)')
      .or(metadataFilter)
      .eq('game.category', 'rpg')
      .not('game.bgg_id', 'is', null)
      .limit(20)

    if (metadataError) {
      console.error('RPG catalog metadata search failed:', metadataError)
    } else {
      for (const row of (metadataMatches ?? []) as unknown as Array<{ game: CatalogGame | CatalogGame[] | null }>) {
        const game = Array.isArray(row.game) ? row.game[0] : row.game
        if (game && Number.isFinite(game.bgg_id)) matches.set(game.bgg_id, game)
      }
    }

    // External source IDs are searchable when they are RPGGeek IDs, which
    // are the identifiers understood by the existing RPG details endpoint.
    const { data: externalMatches, error: externalError } = await supabase
      .from('game_external_ids')
      .select('external_id, game:games!inner(bgg_id, name, year, thumbnail_url)')
      .eq('source', 'rpggeek')
      .ilike('external_id', `%${compactQuery}%`)
      .eq('game.category', 'rpg')
      .limit(20)

    if (externalError) {
      console.error('RPG catalog external ID search failed:', externalError)
    } else {
      for (const row of (externalMatches ?? []) as unknown as Array<{ external_id: string; game: Omit<CatalogGame, 'bgg_id'> & { bgg_id: number | null } | Array<Omit<CatalogGame, 'bgg_id'> & { bgg_id: number | null }> | null }>) {
        const game = Array.isArray(row.game) ? row.game[0] : row.game
        const externalId = Number(row.external_id)
        const id = Number.isFinite(game?.bgg_id) ? game!.bgg_id : externalId
        if (game && Number.isSafeInteger(id) && id > 0) {
          matches.set(id, { bgg_id: id, name: game.name, year: game.year, thumbnail_url: game.thumbnail_url })
        }
      }
    }

    return Array.from(matches.values()).slice(0, 20)
  } catch (error) {
    console.error('Catalog RPG search error:', error)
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

function mergeSearchResults(catalogResults: SearchResult[], externalResults: SearchResult[]): SearchResult[] {
  const merged = new Map<number, SearchResult>()
  for (const result of catalogResults) merged.set(result.id, result)
  for (const result of externalResults) {
    if (!merged.has(result.id)) merged.set(result.id, result)
  }
  return Array.from(merged.values()).slice(0, 20)
}

export async function GET(request: NextRequest) {
  const searchParams = request.nextUrl.searchParams
  const query = searchParams.get('query')

  if (!query || query.trim().length < 2) {
    return NextResponse.json({ error: 'Query must be at least 2 characters' }, { status: 400 })
  }

  const headers: Record<string, string> = { 'Accept': 'application/xml, text/xml, */*' }
  if (BGG_API_TOKEN) headers['Authorization'] = `Bearer ${BGG_API_TOKEN}`

  let catalogResults: CatalogGame[] = []

  try {
    catalogResults = await searchCatalog(query)

    // Catalog-first means local Catalog data is preferred, not that RPGGeek is skipped.
    // RPGGeek remains the complementary source so broader matches stay discoverable.
    const normalizedQuery = query.trim()
    const externalResults: SearchResult[] = []
    for (const host of ['https://rpggeek.com', 'https://boardgamegeek.com']) {
      const baseUrl = `${host}/xmlapi2/search?query=${encodeURIComponent(normalizedQuery)}&type=rpgitem`
      const [exactResponse, broadResponse] = await Promise.all([
        fetchBggXml(`${baseUrl}&exact=1`, headers),
        fetchBggXml(baseUrl, headers),
      ])
      if (exactResponse.ok) externalResults.push(...parseXMLSearchResults(await exactResponse.text()))
      if (broadResponse.ok) externalResults.push(...parseXMLSearchResults(await broadResponse.text()))
    }

    const merged = mergeSearchResults(mapCatalogResults(catalogResults), externalResults)
    if (merged.length === 0) return NextResponse.json({ results: [] })

    const limited = merged.slice(0, 20)
    const thumbnails = await fetchThumbnails(limited.map(result => result.id), headers)
    const resultsWithThumbnails = limited.map(result => ({
      ...result,
      thumbnail: thumbnails.get(result.id) || result.thumbnail || null,
    }))

    return NextResponse.json({ results: resultsWithThumbnails })
  } catch (error) {
    console.error('RPG search error:', error)
    return NextResponse.json({
      results: mapCatalogResults(catalogResults),
      error: 'RPG search temporarily unavailable',
    })
  }
}
