import { NextRequest, NextResponse } from 'next/server'

const API_BASE = 'https://db.grimoirecodex.org/api/v1'

export async function GET(request: NextRequest) {
  const query = request.nextUrl.searchParams.get('query')?.trim()

  if (!query || query.length < 2) {
    return NextResponse.json({ error: 'Query must be at least 2 characters' }, { status: 400 })
  }

  try {
    const url = new URL('/search', API_BASE)
    url.searchParams.set('q', query)
    url.searchParams.set('type', 'book')
    url.searchParams.set('limit', '20')

    const response = await fetch(url, {
      headers: { Accept: 'application/json' },
      cache: 'no-store',
      signal: AbortSignal.timeout(12000),
    })

    const data = await response.json()

    if (!response.ok) {
      return NextResponse.json(
        { error: data?.error || 'GrimoireCodexDB search failed', details: data?.details },
        { status: response.status },
      )
    }

    return NextResponse.json(data)
  } catch (error) {
    console.error('GrimoireCodexDB test search failed:', error)
    return NextResponse.json(
      { error: 'GrimoireCodexDB is temporarily unavailable' },
      { status: 502 },
    )
  }
}
