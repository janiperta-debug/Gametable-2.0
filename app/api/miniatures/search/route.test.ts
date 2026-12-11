import assert from "node:assert/strict"
import test from "node:test"
import { mapMiniatureCatalogUnit } from "../catalog"

test("maps production catalog identity and relations without collapsing source identity", () => {
  const result = mapMiniatureCatalogUnit({
    id: "catalog-row-1",
    name: "Intercessor Squad",
    unit_type: "unit",
    base_points: 80,
    model_count_min: 5,
    model_count_max: 10,
    datasheet: { wahapedia_id: "wahapedia-123" },
    faction: {
      id: "faction-1",
      name: "Space Marines",
      system: {
        id: "system-1",
        code: "wh40k",
        name: "Warhammer 40,000",
        edition: "10th",
      },
    },
  })

  assert.deepEqual(result, {
    catalogId: "catalog-row-1",
    name: "Intercessor Squad",
    source: "wahapedia",
    sourceId: "wahapedia-123",
    systemId: "system-1",
    systemCode: "wh40k",
    systemName: "Warhammer 40,000",
    edition: "10th",
    factionId: "faction-1",
    factionName: "Space Marines",
    unitType: "unit",
    basePoints: 80,
    modelCountMin: 5,
    modelCountMax: 10,
  })
  assert.notEqual(result?.catalogId, result?.sourceId)
})

test("preserves duplicate names as distinct catalog records", () => {
  const first = mapMiniatureCatalogUnit({
    id: "catalog-row-1",
    name: "Warrior",
    faction: { system: { id: "system-1", code: "a", name: "A" } },
  })
  const second = mapMiniatureCatalogUnit({
    id: "catalog-row-2",
    name: "Warrior",
    faction: { system: { id: "system-2", code: "b", name: "B" } },
  })

  assert.equal(first?.name, second?.name)
  assert.notEqual(first?.catalogId, second?.catalogId)
})


test("maps current versioned points options without treating legacy zero as a price", () => {
  const result = mapMiniatureCatalogUnit({
    id: "catalog-row-points",
    name: "Necron Warriors",
    base_points: 0,
    cost_options: [
      {
        edition: "11th Edition",
        cost_type: "points",
        cost_value: 80,
        option_key: "models-10",
        model_count_min: 10,
        model_count_max: 10,
        source_version: "1.7",
        is_current: true,
      },
      {
        edition: "11th Edition",
        cost_type: "points",
        cost_value: 190,
        option_key: "models-20",
        model_count_min: 11,
        model_count_max: 20,
        source_version: "1.7",
        is_current: true,
      },
      {
        edition: "11th Edition",
        cost_type: "points",
        cost_value: 0,
        option_key: "stale",
        model_count_min: 1,
        model_count_max: 1,
        source_version: "1.6",
        is_current: false,
      },
    ],
    faction: {
      id: "necrons",
      name: "Necrons",
      system: { id: "wh40k-11e", code: "wh40k", name: "Warhammer 40,000", edition: "11th Edition" },
    },
  })

  assert.equal(result?.basePoints, undefined)
  assert.equal(result?.pointsLabel, "80–190 pts")
  assert.equal(result?.costOptions?.length, 2)
  assert.equal(result?.costOptions?.[0].sourceVersion, "1.7")
})
