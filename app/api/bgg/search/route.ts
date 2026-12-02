import { NextRequest, NextResponse } from 'next/server'
import { searchBggGames } from '@/lib/bgg/search'

export async function GET(request: NextRequest) {
  const query = request.nextUrl.searchParams.get('query')
  if (!query?.trim()) {
    return NextResponse.json({ error: 'Query parameter is required' }, { status: 400 })
  }

  try {
    const results = await searchBggGames(query.trim())
    return NextResponse.json({ results })
  } catch (error) {
    console.error('BGG search route error:', error)
    return NextResponse.json({ results: [] })
  }
}
