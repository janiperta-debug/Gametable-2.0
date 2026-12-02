import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { searchBggGames } from '@/lib/bgg/search'

interface CatalogGame {
  bgg_id: number
  name: string
  year: number | null
  thumbnail_url: string | null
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



export async function GET(request: NextRequest) {
  const query = request.nextUrl.searchParams.get('query')
  if (!query?.trim()) {
    return NextResponse.json({ error: 'Query parameter is required' }, { status: 400 })
  }

  let catalogResults: CatalogGame[] = []
  try {
    const supabase = await createClient()
    const { data, error } = await supabase
      .from('games')
      .select('bgg_id, name, year, thumbnail_url')
      .eq('category', 'board_game')
      .not('bgg_id', 'is', null)
      .ilike('name', `%${query.trim()}%`)
      .limit(20)
    if (error) console.error('Catalog board game search failed:', error)
    else catalogResults = (data ?? []) as CatalogGame[]

    const results = await searchBggGames(query.trim(), catalogResults)
    return NextResponse.json({ results })
  } catch (error) {
    console.error('BGG search route error:', error)
    return NextResponse.json({ results: catalogResults.map(game => ({
      id: game.bgg_id, name: game.name, yearPublished: game.year, thumbnail: game.thumbnail_url ?? undefined,
    })) })
  }
}
