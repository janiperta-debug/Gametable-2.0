import { NextResponse } from "next/server"

export const dynamic = "force-dynamic"
export const runtime = "nodejs"

const TEST_GAMES = ["Kimble", "Yatzy", "Wingspan", "Catan"] as const
const REQUEST_TIMEOUT_MS = 12000

type SourceResult = {
  source: "bgdb" | "tablearchive"
  status: number | null
  durationMs: number
  total: number | null
  results: unknown[]
  error: string | null
}

async function searchSource(source: "bgdb" | "tablearchive", query: string): Promise<SourceResult> {
  const startedAt = Date.now()
  try {
    const url = source === "bgdb"
      ? `https://api.theboardgamedb.com/v1/search?q=${encodeURIComponent(query)}&limit=8`
      : `https://tablearchive.dev/v1/items?q=${encodeURIComponent(query)}&kind=board_game&limit=8`

    const response = await fetch(url, {
      method: "GET",
      headers: { Accept: "application/json" },
      cache: "no-store",
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    })

    const payload = await response.json().catch(() => null)
    if (!response.ok) {
      return {
        source,
        status: response.status,
        durationMs: Date.now() - startedAt,
        total: null,
        results: [],
        error: typeof payload?.error === "string" ? payload.error : `HTTP ${response.status}`,
      }
    }

    const results = source === "bgdb"
      ? (Array.isArray(payload?.data) ? payload.data : [])
      : (Array.isArray(payload?.items) ? payload.items : [])

    return {
      source,
      status: response.status,
      durationMs: Date.now() - startedAt,
      total: Number.isFinite(payload?.total) ? payload.total : results.length,
      results: results.slice(0, 8),
      error: null,
    }
  } catch (error) {
    return {
      source,
      status: null,
      durationMs: Date.now() - startedAt,
      total: null,
      results: [],
      error: error instanceof Error ? error.message : "Request failed",
    }
  }
}

// Temporary, read-only diagnostic endpoint. It runs only four fixed queries
// and does not access or modify GameTable user data.
export async function GET() {
  const startedAt = Date.now()
  const games = await Promise.all(TEST_GAMES.map(async (name) => {
    const [bgdb, tablearchive] = await Promise.all([
      searchSource("bgdb", name),
      searchSource("tablearchive", name),
    ])
    return { query: name, sources: { bgdb, tablearchive } }
  }))

  return NextResponse.json({
    test: "catalog-enrichment-prototype",
    generatedAt: new Date().toISOString(),
    durationMs: Date.now() - startedAt,
    note: "Temporary read-only proof of concept. No results are stored in GameTable.",
    games,
  }, {
    headers: {
      "Cache-Control": "no-store, max-age=0",
    },
  })
}
