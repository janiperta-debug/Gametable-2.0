import { NextRequest, NextResponse } from 'next/server'

const API_BASE = 'https://db.grimoirecodex.org/api/v1'

export async function GET(request: NextRequest) {
  const id = request.nextUrl.searchParams.get('id')?.trim()

  if (!id || !/^[a-zA-Z0-9_-]+$/.test(id)) {
    return NextResponse.json({ error: 'A valid GrimoireCodexDB book ID is required' }, { status: 400 })
  }

  try {
    const response = await fetch(`${API_BASE}/books/${encodeURIComponent(id)}`, {
      headers: { Accept: 'application/json' },
      cache: 'no-store',
      signal: AbortSignal.timeout(12000),
    })

    const data = await response.json()

    if (!response.ok) {
      return NextResponse.json(
        { error: data?.error || 'GrimoireCodexDB book lookup failed', details: data?.details },
        { status: response.status },
      )
    }

    return NextResponse.json(data)
  } catch (error) {
    console.error('GrimoireCodexDB test details failed:', error)
    return NextResponse.json(
      { error: 'GrimoireCodexDB is temporarily unavailable' },
      { status: 502 },
    )
  }
}
