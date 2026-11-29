import { NextRequest, NextResponse } from 'next/server'

const API_BASE = 'https://db.grimoirecodex.org/api/v1'
const API_HEADERS = {
  Accept: 'application/json',
  'User-Agent': 'GameTable/0.1 (+https://www.gametable.fi)',
}

export async function GET(request: NextRequest) {
  const query = request.nextUrl.searchParams.get('query')?.trim()

  if (!query || query.length < 2) {
    return NextResponse.json({ error: 'Query must be at least 2 characters' }, { status: 400 })
  }

  try {
    const url = new URL(`${API_BASE}/search`)
    url.searchParams.set('q', query)
    url.searchParams.set('type', 'book')
    url.searchParams.set('limit', '20')

    const response = await fetch(url, {
      headers: API_HEADERS,
      cache: 'no-store',
      signal: AbortSignal.timeout(12000),
    })

    const contentType = response.headers.get('content-type') || ''
    const cfRay = response.headers.get('cf-ray')
    const cfMitigated = response.headers.get('cf-mitigated')
    const server = response.headers.get('server')

    if (!contentType.includes('application/json')) {
      const bodyPreview = (await response.text()).slice(0, 600).replace(/\s+/g, ' ')
      console.error('GrimoireCodexDB non-JSON diagnostic:', {
        status: response.status,
        url: response.url,
        contentType,
        server,
        cfRay,
        cfMitigated,
        bodyPreview,
      })
      return NextResponse.json(
        { error: 'GrimoireCodexDB returned an unexpected response', details: `HTTP ${response.status}; expected JSON` },
        { status: 502 },
      )
    }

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
