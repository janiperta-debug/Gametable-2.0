import assert from "node:assert/strict"
import test from "node:test"

import { resolveMiniatureUnitCost } from "./cost-resolver"
import type { MiniUnitCostOption } from "./cost-types"

const option = (
  overrides: Partial<MiniUnitCostOption> = {},
): MiniUnitCostOption => ({
  id: "cost-1",
  unitId: "unit-1",
  edition: "10th",
  costType: "points",
  costValue: 100,
  costUnit: "pts",
  optionKey: "1-5-models",
  modelCountMin: 1,
  modelCountMax: 5,
  selectionRules: {},
  sourceName: "Munitorum Field Manual",
  sourceUrl: "https://mfm.warhammer-community.com/en",
  sourceVersion: "current",
  sourceUpdatedAt: null,
  isCurrent: true,
  ...overrides,
})

const context = {
  unitId: "unit-1",
  edition: "10th",
  costType: "points" as const,
  modelCount: 5,
}

test("resolves an inclusive model-count range", () => {
  const result = resolveMiniatureUnitCost([option()], context)
  assert.equal(result.status, "resolved")
  if (result.status === "resolved") assert.equal(result.option.costValue, 100)
})

test("resolves the matching larger model-count tier", () => {
  const result = resolveMiniatureUnitCost([
    option(),
    option({ id: "cost-2", optionKey: "6-10-models", costValue: 200, modelCountMin: 6, modelCountMax: 10 }),
  ], { ...context, modelCount: 8 })
  assert.equal(result.status, "resolved")
  if (result.status === "resolved") assert.equal(result.option.costValue, 200)
})

test("does not resolve a cost outside all model-count tiers", () => {
  assert.deepEqual(resolveMiniatureUnitCost([option()], { ...context, modelCount: 6 }), {
    status: "unavailable",
    reason: "no_matching_cost",
  })
})

test("does not use historical or other-edition costs", () => {
  const result = resolveMiniatureUnitCost([
    option({ isCurrent: false }),
    option({ id: "cost-2", edition: "9th" }),
  ], context)
  assert.equal(result.status, "unavailable")
})

test("requires army copy count for roster-tiered costs", () => {
  const tiered = option({ selectionRules: { armyUnitCountMin: 3 } })
  assert.equal(resolveMiniatureUnitCost([tiered], context).status, "unavailable")
  const result = resolveMiniatureUnitCost([tiered], { ...context, armyUnitCount: 3 })
  assert.equal(result.status, "resolved")
})

test("refuses ambiguous overlapping cost options", () => {
  const result = resolveMiniatureUnitCost([
    option(),
    option({ id: "cost-2", optionKey: "overlap", modelCountMin: 3, modelCountMax: 7 }),
  ], { ...context, modelCount: 4 })
  assert.equal(result.status, "ambiguous")
})

test("rejects invalid model counts without treating them as zero-cost", () => {
  assert.deepEqual(resolveMiniatureUnitCost([option()], { ...context, modelCount: 0 }), {
    status: "unavailable",
    reason: "invalid_model_count",
  })
})
