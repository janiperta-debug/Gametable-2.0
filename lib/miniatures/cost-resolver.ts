import type { MiniUnitCostOption, MiniUnitCostType } from "./cost-types"

export interface MiniatureCostResolutionContext {
  unitId: string
  edition: string
  costType: MiniUnitCostType
  modelCount: number
  /** Number of copies of this unit in the army, not the number owned. */
  armyUnitCount?: number
}

export type MiniatureCostResolution =
  | { status: "resolved"; option: MiniUnitCostOption }
  | { status: "unavailable"; reason: "invalid_model_count" | "no_matching_cost" }
  | { status: "ambiguous"; options: MiniUnitCostOption[] }

/**
 * Resolves a cost for one configured army entry.
 *
 * Model-count bounds are inclusive. Importers should convert source thresholds
 * into non-overlapping ranges (for example 1-5 and 6-10) before storing them.
 * Optional armyUnitCountMin/Max rules are inclusive and refer to copies in the
 * roster, never collection ownership.
 *
 * The resolver deliberately refuses to guess when multiple options match.
 */
export function resolveMiniatureUnitCost(
  options: MiniUnitCostOption[],
  context: MiniatureCostResolutionContext,
): MiniatureCostResolution {
  if (!Number.isInteger(context.modelCount) || context.modelCount < 1) {
    return { status: "unavailable", reason: "invalid_model_count" }
  }
  if (
    context.armyUnitCount !== undefined &&
    (!Number.isInteger(context.armyUnitCount) || context.armyUnitCount < 1)
  ) {
    return { status: "unavailable", reason: "no_matching_cost" }
  }

  const matches = options.filter((option) => {
    if (!option.isCurrent) return false
    if (option.unitId !== context.unitId) return false
    if (option.edition !== context.edition || option.costType !== context.costType) return false
    if (option.modelCountMin !== null && context.modelCount < option.modelCountMin) return false
    if (option.modelCountMax !== null && context.modelCount > option.modelCountMax) return false

    const rules = option.selectionRules ?? {}
    const minCopies = rules.armyUnitCountMin
    const maxCopies = rules.armyUnitCountMax
    if (minCopies !== undefined || maxCopies !== undefined) {
      if (context.armyUnitCount === undefined) return false
      if (typeof minCopies === "number" && context.armyUnitCount < minCopies) return false
      if (typeof maxCopies === "number" && context.armyUnitCount > maxCopies) return false
    }
    return true
  })

  if (matches.length === 0) return { status: "unavailable", reason: "no_matching_cost" }
  if (matches.length > 1) return { status: "ambiguous", options: matches }
  return { status: "resolved", option: matches[0] }
}
