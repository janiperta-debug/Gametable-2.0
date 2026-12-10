import { describe, expect, it } from "vitest"
import { parseMfmPointsCsv, parseMfmPointsValue } from "./mfm-csv"

const header = "faction,unit,groupTitle,legends,range,label,models,points,desc,addon"

describe("parseMfmPointsCsv", () => {
  it("parses the published MFM points table shape", () => {
    const result = parseMfmPointsCsv([
      header,
      'Imperium,"Example, Unit",,false,1st-2nd,Unit,5,100,,',
    ].join("\n"))

    expect(result.rows).toHaveLength(1)
    expect(result.rows[0]).toMatchObject({
      faction: "Imperium",
      unit: "Example, Unit",
      range: "1st-2nd",
      models: "5",
      points: "100",
      sourceRow: 2,
    })
    expect(result.warnings).toEqual([])
  })

  it("preserves quoted commas and newlines", () => {
    const result = parseMfmPointsCsv([
      header,
      'Imperium,"Example Unit",,false,,Unit,1,50,"First line,',
      'second line",',
    ].join("\n"))

    expect(result.rows[0].desc).toBe("First line,\nsecond line")
  })

  it("rejects unknown schemas rather than guessing column meanings", () => {
    expect(() => parseMfmPointsCsv("faction,unit,points\nImperium,Unit,100"))
      .toThrow("Unsupported MFM CSV schema")
  })

  it("keeps malformed point values unavailable", () => {
    expect(parseMfmPointsValue("100")).toBe(100)
    expect(parseMfmPointsValue("")).toBeNull()
    expect(parseMfmPointsValue("100 pts")).toBeNull()
    expect(parseMfmPointsValue("-5")).toBeNull()
  })
})
