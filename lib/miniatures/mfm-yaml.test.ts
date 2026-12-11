import { describe, expect, it } from "vitest"
import { parseMfmYamlFaction } from "./mfm-yaml"

const necronsFixture = {
  name: "Necrons",
  slug: "necrons",
  version: "1.6",
  firstSeen: "2026-10-14",
  units: [
    {
      name: "Canoptek Wraiths",
      pricing: [
        {
          range: "[1,1]",
          label: "Your 1st Unit Costs",
          costs: [
            { models: 3, points: 95 },
            { models: 6, points: 220 },
          ],
        },
        {
          range: "[2,)",
          label: "Your 2nd + Unit Costs",
          costs: [
            { models: 3, points: 115 },
            { models: 6, points: 240 },
          ],
        },
      ],
    },
    {
      name: "Triarch Praetorians",
      pricing: [{
        range: "[1,)",
        label: "Your Unit Costs",
        costs: [
          { models: 5, points: 100, desc: "Rod configuration" },
          { models: 5, points: 105, desc: "Blade configuration" },
          { models: 10, points: 200 },
        ],
      }],
    },
    {
      name: "Chronomancer",
      pricing: [
        { range: "[1,1]", label: "Your 1st Unit Costs", costs: [{ models: 1, points: 70 }] },
        { range: "[2,)", label: "Your 2nd + Unit Costs", costs: [{ models: 1, points: 80 }] },
      ],
      wargear: [{ item: "Chronotendrils", points: 5 }],
    },
  ],
}

describe("parseMfmYamlFaction", () => {
  it("preserves model-size options and repeated-unit pricing tiers", () => {
    const result = parseMfmYamlFaction(necronsFixture)
    const wraiths = result.rows.filter((row) => row.unitName === "Canoptek Wraiths")

    expect(result).toMatchObject({
      factionName: "Necrons",
      factionSlug: "necrons",
      sourceVersion: "1.6",
      sourceUpdatedAt: "2026-10-14",
    })
    expect(wraiths.map((row) => [
      row.modelCountMin,
      row.costValue,
      row.selectionRules?.armyUnitCountMin,
      row.selectionRules?.armyUnitCountMax,
    ])).toEqual([
      [3, 95, 1, 1],
      [4, 220, 1, 1],
      [3, 115, 2, null],
      [4, 240, 2, null],
    ])
  })

  it("uses the next listed MFM size cost for intermediate model counts and preserves alternate options", () => {
    const result = parseMfmYamlFaction(necronsFixture)
    const praetorians = result.rows.filter((row) => row.unitName === "Triarch Praetorians")

    expect(praetorians.map((row) => [row.modelCountMin, row.modelCountMax, row.costValue, row.sourceDescription])).toEqual([
      [5, 5, 100, "Rod configuration"],
      [5, 5, 105, "Blade configuration"],
      [6, 10, 200, undefined],
    ])
  })

  it("keeps wargear separate from unit base costs", () => {
    const result = parseMfmYamlFaction(necronsFixture)
    const wargear = result.rows.find((row) => row.selectionRules?.costCategory === "wargear")

    expect(wargear).toMatchObject({
      unitName: "Chronomancer",
      costValue: 5,
      modelCountMin: undefined,
      selectionRules: { costCategory: "wargear", item: "Chronotendrils" },
    })
  })

  it("rejects malformed or inverted army-copy ranges", () => {
    const invalid = structuredClone(necronsFixture)
    invalid.units[0].pricing[0].range = "[3,2]"
    expect(() => parseMfmYamlFaction(invalid)).toThrow("Invalid MFM pricing range")
  })

  it("rejects missing points instead of treating them as zero", () => {
    const invalid = structuredClone(necronsFixture)
    delete (invalid.units[0].pricing[0].costs[0] as { points?: number }).points
    expect(() => parseMfmYamlFaction(invalid)).toThrow("points must be a non-negative integer")
  })
})
