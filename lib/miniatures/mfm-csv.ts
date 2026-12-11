/**
 * Parser for the community-maintained BSData MFM points.csv export.
 *
 * This module intentionally preserves the source's row semantics instead of
 * guessing whether a row is a unit, wargear option, or another cost category.
 * The current published CSV header is:
 * faction, unit, groupTitle, legends, range, label, models, points, desc, addon
 */
export const MFM_POINTS_CSV_COLUMNS = [
  "faction",
  "unit",
  "groupTitle",
  "legends",
  "range",
  "label",
  "models",
  "points",
  "desc",
  "addon",
] as const

export interface MfmPointsCsvRow {
  faction: string
  unit: string
  groupTitle: string
  legends: string
  range: string
  label: string
  models: string
  points: string
  desc: string
  addon: string
  /** Original source row number, including the header as row 1. */
  sourceRow: number
}

export interface MfmPointsCsvParseResult {
  rows: MfmPointsCsvRow[]
  headers: string[]
  warnings: string[]
}

/** RFC-4180-style CSV record parser supporting quoted commas and newlines. */
function parseCsvRecords(input: string): string[][] {
  const text = input.replace(/^\uFEFF/, "")
  const records: string[][] = []
  let record: string[] = []
  let field = ""
  let quoted = false

  for (let i = 0; i < text.length; i += 1) {
    const char = text[i]
    if (quoted) {
      if (char === '"') {
        if (text[i + 1] === '"') {
          field += '"'
          i += 1
        } else {
          quoted = false
        }
      } else {
        field += char
      }
      continue
    }

    if (char === '"' && field.length === 0) {
      quoted = true
    } else if (char === ",") {
      record.push(field)
      field = ""
    } else if (char === "\n" || char === "\r") {
      if (char === "\r" && text[i + 1] === "\n") i += 1
      record.push(field)
      if (record.some((value) => value.length > 0)) records.push(record)
      record = []
      field = ""
    } else {
      field += char
    }
  }

  if (quoted) throw new Error("Malformed MFM CSV: unterminated quoted field")
  if (field.length > 0 || record.length > 0) {
    record.push(field)
    if (record.some((value) => value.length > 0)) records.push(record)
  }
  return records
}

export function parseMfmPointsCsv(input: string): MfmPointsCsvParseResult {
  const records = parseCsvRecords(input)
  if (records.length === 0) throw new Error("MFM CSV is empty")

  const headers = records[0].map((header) => header.trim())
  const missing = MFM_POINTS_CSV_COLUMNS.filter((column) => !headers.includes(column))
  if (missing.length > 0) {
    throw new Error(`Unsupported MFM CSV schema; missing columns: ${missing.join(", ")}`)
  }

  const indexes = Object.fromEntries(headers.map((header, index) => [header, index]))
  const warnings: string[] = []
  const rows = records.slice(1).map((record, index): MfmPointsCsvRow => {
    if (record.length !== headers.length) {
      warnings.push(`Row ${index + 2}: expected ${headers.length} columns, received ${record.length}`)
    }
    const value = (column: (typeof MFM_POINTS_CSV_COLUMNS)[number]) =>
      (record[indexes[column]] ?? "").trim()

    return {
      faction: value("faction"),
      unit: value("unit"),
      groupTitle: value("groupTitle"),
      legends: value("legends"),
      range: value("range"),
      label: value("label"),
      models: value("models"),
      points: value("points"),
      desc: value("desc"),
      addon: value("addon"),
      sourceRow: index + 2,
    }
  })

  return { rows, headers, warnings }
}

/**
 * Converts a parsed points cell only when it is an unambiguous non-negative
 * integer. Blank, decorated, or malformed values remain unavailable.
 */
export function parseMfmPointsValue(value: string): number | null {
  const normalized = value.trim()
  if (!/^\d+$/.test(normalized)) return null
  const parsed = Number(normalized)
  return Number.isSafeInteger(parsed) ? parsed : null
}
