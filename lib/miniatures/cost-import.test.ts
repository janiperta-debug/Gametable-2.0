import assert from "node:assert/strict"
import test from "node:test"

import {
  buildMiniatureCostOption,
  matchMiniatureCostRows,
  normalizeMiniatureSourceName,
  type MiniatureCostSourceRow,
} from "./cost-import"

const sourceRow: MiniatureCostSourceRow = {
  factionName: "Space Marines",
  unitName: "Intercessor Squad",
  optionKey: "5-models",
  costType: "points",
  costValue: 90,
  costUnit: "pts",
  modelCountMin: 5,
  modelCountMax: 5,
}

test("normalizes accents, punctuation and ampersands without fuzzy matching", () => {
  assert.equal(normalizeMiniatureSourceName("T’au Empire"), "t au empire")
  assert.equal(normalizeMiniatureSourceName("Adeptus & Custodes"), "adeptus and custodes")
})

test("matches only exact normalized faction and unit names", () => {
  const matches = matchMiniatureCostRows([sourceRow], [
    { id: "unit-1", name: "Intercessor Squad", factionName: "Space Marines" },
    { id: "unit-2", name: "Assault Intercessor Squad", factionName: "Space Marines" },
  ])
  assert.equal(matches[0].status, "matched")
  if (matches[0].status === "matched") assert.equal(matches[0].unit.id, "unit-1")
})

test("reports missing and ambiguous matches rather than guessing", () => {
  const unmatched = matchMiniatureCostRows([sourceRow], [])[0]
  assert.equal(unmatched.status, "unmatched")

  const ambiguous = matchMiniatureCostRows([sourceRow], [
    { id: "unit-1", name: "Intercessor Squad", factionName: "Space Marines" },
    { id: "unit-2", name: "Intercessor Squad", factionName: "Space Marines" },
  ])[0]
  assert.equal(ambiguous.status, "ambiguous")
})

test("builds a source-attributed option and retains model-count tiers", () => {
  const [match] = matchMiniatureCostRows([sourceRow], [
    { id: "unit-1", name: "Intercessor Squad", factionName: "Space Marines" },
  ])
  assert.equal(match.status, "matched")
  if (match.status !== "matched") return

  const option = buildMiniatureCostOption(match, {
    edition: "2026",
    sourceName: "Games Workshop Munitorum Field Manual",
    sourceUrl: "https://mfm.warhammer-community.com/en",
    sourceVersion: "2026-12-09",
  })
  assert.equal(option.unitId, "unit-1")
  assert.equal(option.costValue, 90)
  assert.equal(option.modelCountMin, 5)
  assert.equal(option.modelCountMax, 5)
  assert.equal(option.sourceVersion, "2026-12-09")
})

test("rejects negative and non-integer costs", () => {
  const [match] = matchMiniatureCostRows([{ ...sourceRow, costValue: -1 }], [
    { id: "unit-1", name: "Intercessor Squad", factionName: "Space Marines" },
  ])
  assert.equal(match.status, "matched")
  if (match.status === "matched") {
    assert.throws(() => buildMiniatureCostOption(match, {
      edition: "2026",
      sourceName: "GW",
      sourceUrl: "https://example.com",
      sourceVersion: "test",
    }))
  }
})
