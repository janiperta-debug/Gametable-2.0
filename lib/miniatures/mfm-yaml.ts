import type { MiniatureCostSourceRow } from "./cost-import"

/**
 * Adapter for the versioned faction YAML published by the community MFM scraper.
 * The YAML decoder is deliberately kept outside this module; callers pass the
 * decoded document so this adapter has no runtime dependency on a YAML package.
 */

export interface MfmYamlCostRow extends MiniatureCostSourceRow {
  sourceFaction: string
  sourceGroupTitle?: string
  sourceDescription?: string
  sourceRowKey: string
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

function requiredString(record: Record<string, unknown>, key: string): string {
  const value = record[key]
  if (typeof value !== "string" || value.trim() === "") {
    throw new Error(`Invalid MFM YAML snapshot: ${key} must be a non-empty string`)
  }
  return value
}

function parseArmyCopyRange(range: string): { min: number; max: number | null } {
  const match = range.match(/^\[(\d+),(\d*)(\]|\))$/)
  if (!match) throw new Error(`Unsupported MFM pricing range: ${range}`)
  const min = Number(match[1])
  const max = match[2] === "" ? null : Number(match[2])
  if ((max === null && match[3] !== ")") || (max !== null && match[3] !== "]")) {
    throw new Error(`Invalid MFM pricing range: ${range}`)
  }
  if (!Number.isSafeInteger(min) || min < 1 || (max !== null && (!Number.isSafeInteger(max) || max < min))) {
    throw new Error(`Invalid MFM pricing range: ${range}`)
  }
  return { min, max }
}

function assertNonNegativeInteger(value: unknown, field: string): asserts value is number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0) {
    throw new Error(`Invalid MFM YAML snapshot: ${field} must be a non-negative integer`)
  }
}

/**
 * Converts one decoded faction snapshot to normalized candidate cost rows.
 * Every model-size option and every army-copy pricing tier remains separate.
 * Wargear is tagged as an add-on and never folded into the unit's base cost.
 */
export function parseMfmYamlFaction(input: unknown): {
  factionName: string
  factionSlug: string
  sourceVersion: string
  sourceUpdatedAt: string
  rows: MfmYamlCostRow[]
} {
  if (!isRecord(input)) throw new Error("Invalid MFM YAML snapshot: expected an object")

  const factionName = requiredString(input, "name")
  const factionSlug = requiredString(input, "slug")
  const sourceVersion = requiredString(input, "version")
  const sourceUpdatedAt = requiredString(input, "firstSeen")
  if (!Array.isArray(input.units) || input.units.length === 0) {
    throw new Error("Invalid MFM YAML snapshot: units must be a non-empty array")
  }

  const rows: MfmYamlCostRow[] = []
  for (const [unitIndex, rawUnit] of input.units.entries()) {
    if (!isRecord(rawUnit)) throw new Error(`Invalid MFM unit at index ${unitIndex}`)
    const unitName = requiredString(rawUnit, "name")
    if (!Array.isArray(rawUnit.pricing) || rawUnit.pricing.length === 0) {
      throw new Error(`MFM unit has no pricing tiers: ${unitName}`)
    }

    for (const [tierIndex, rawTier] of rawUnit.pricing.entries()) {
      if (!isRecord(rawTier)) throw new Error(`Invalid pricing tier for ${unitName}`)
      const range = requiredString(rawTier, "range")
      const label = requiredString(rawTier, "label")
      const copies = parseArmyCopyRange(range)
      if (!Array.isArray(rawTier.costs) || rawTier.costs.length === 0) {
        throw new Error(`MFM pricing tier has no cost options: ${unitName} / ${label}`)
      }

      const modelBands = [...new Set(rawTier.costs.flatMap((cost) =>
        isRecord(cost) && typeof cost.models === "number" && Number.isSafeInteger(cost.models) && cost.models >= 0
          ? [cost.models]
          : [],
      ))].sort((a, b) => a - b)
      for (const [costIndex, rawCost] of rawTier.costs.entries()) {
        if (!isRecord(rawCost)) throw new Error(`Invalid cost option for ${unitName}`)
        assertNonNegativeInteger(rawCost.models, `${unitName}.models`)
        if (rawCost.models < 1) throw new Error(`Invalid MFM model count for ${unitName}: expected at least 1`)
        assertNonNegativeInteger(rawCost.points, `${unitName}.points`)
        // MFM rules require paying the next listed size tier for any starting
        // strength between the previous and current listed model counts. Several
        // named/composite options may share one model count, so they share a band.
        const bandIndex = modelBands.indexOf(rawCost.models)
        if (bandIndex < 0) throw new Error(`Invalid MFM model-count band: ${unitName} / ${label}`)
        const modelCountMin = bandIndex === 0 ? rawCost.models : modelBands[bandIndex - 1] + 1
        const modelCountMax = rawCost.models
        const desc = typeof rawCost.desc === "string" ? rawCost.desc : undefined
        const addon = rawCost.addon === true
        const optionKey = [
          "unit",
          unitName,
          "tier",
          range,
          "models",
          rawCost.models,
          "option",
          costIndex,
          desc ?? "standard",
          addon ? "addon" : "base",
        ].join(":")
        rows.push({
          factionName,
          unitName,
          optionKey,
          costType: "points",
          costValue: rawCost.points,
          costUnit: "pts",
          modelCountMin,
          modelCountMax,
          selectionRules: {
            armyUnitCountMin: copies.min,
            armyUnitCountMax: copies.max,
            sourceTierLabel: label,
            ...(desc ? { sourceDescription: desc } : {}),
            ...(addon ? { costCategory: "wargear_addon" } : { costCategory: "unit" }),
            ...(typeof rawUnit.groupTitle === "string" ? { sourceGroupTitle: rawUnit.groupTitle } : {}),
          },
          sourceFaction: factionName,
          ...(typeof rawUnit.groupTitle === "string" ? { sourceGroupTitle: rawUnit.groupTitle } : {}),
          ...(desc ? { sourceDescription: desc } : {}),
          sourceRowKey: optionKey,
        })
      }
    }

    if (Array.isArray(rawUnit.wargear)) {
      for (const [wargearIndex, rawWargear] of rawUnit.wargear.entries()) {
        if (!isRecord(rawWargear)) throw new Error(`Invalid wargear option for ${unitName}`)
        const item = requiredString(rawWargear, "item")
        assertNonNegativeInteger(rawWargear.points, `${unitName}.wargear.points`)
        const optionKey = `wargear:${unitIndex}:${wargearIndex}:${item}`
        rows.push({
          factionName,
          unitName,
          optionKey,
          costType: "points",
          costValue: rawWargear.points,
          costUnit: "pts",
          selectionRules: { costCategory: "wargear", item },
          sourceFaction: factionName,
          ...(typeof rawUnit.groupTitle === "string" ? { sourceGroupTitle: rawUnit.groupTitle } : {}),
          sourceDescription: item,
          sourceRowKey: optionKey,
        })
      }
    }
  }

  return { factionName, factionSlug, sourceVersion, sourceUpdatedAt, rows }
}
