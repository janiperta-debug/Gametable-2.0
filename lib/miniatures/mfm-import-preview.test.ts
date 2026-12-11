import { describe, expect, it } from "vitest"
import { buildMfmImportPreview } from "./mfm-import-preview"

const sourceFaction = {
  name: "Necrons",
  slug: "necrons",
  version: "1.6",
  firstSeen: "2026-10-14",
  units: [{
    name: "Canoptek Wraiths",
    pricing: [{
      range: "[1,)",
      label: "Your Unit Costs",
      costs: [{ models: 3, points: 95 }, { models: 6, points: 170 }],
    }],
  }],
}

describe("buildMfmImportPreview", () => {
  it("blocks publication when source and catalogue editions differ", () => {
    const preview = buildMfmImportPreview({
      sourceEdition: "11th Edition",
      catalogEdition: "10th Edition",
      sourceName: "Community MFM scraper",
      sourceUrl: "https://github.com/richardsolomou/wh40k-11e-mfm",
      sourceVersion: "1.6",
      sourceUpdatedAt: "2026-10-14",
      factionSnapshots: [sourceFaction],
      catalogUnits: [{
        id: "unit-1",
        name: "Canoptek Wraiths",
        factionName: "Necrons",
      }],
    })

    expect(preview.editionCompatible).toBe(false)
    expect(preview.publicationBlockedReason).toBe("edition_mismatch")
    expect(preview.matchedCount).toBe(2)
  })

  it("reports exact name matching without fuzzy substitutions", () => {
    const preview = buildMfmImportPreview({
      sourceEdition: "11th Edition",
      catalogEdition: "11th Edition",
      sourceName: "Community MFM scraper",
      sourceUrl: "https://github.com/richardsolomou/wh40k-11e-mfm",
      factionSnapshots: [sourceFaction],
      catalogUnits: [{
        id: "unit-1",
        name: "Canoptek Wraiths Updated",
        factionName: "Necrons",
      }],
    })

    expect(preview.editionCompatible).toBe(true)
    expect(preview.unmatchedCount).toBe(2)
    expect(preview.matchedCount).toBe(0)
  })
})
