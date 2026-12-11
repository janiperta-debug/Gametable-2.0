import { describe, expect, it } from "vitest"
import { buildMfmCatalogImportPreview } from "./mfm-catalog-preview"

const faction = {
  name: "Necrons",
  slug: "necrons",
  version: "1.6",
  firstSeen: "2026-10-14",
  detachments: [{ name: "Awakened Dynasty", dp: 3, enhancements: [{ name: "Enaegic Dermal Bond", points: 30 }] }],
  units: [{ name: "Chronomancer" }, { name: "Immortals" }],
}

describe("buildMfmCatalogImportPreview", () => {
  it("creates an edition-compatible staging report with source and row counts", () => {
    const preview = buildMfmCatalogImportPreview({
      sourceEdition: "11th Edition",
      targetEdition: "11th Edition",
      sourceName: "Community MFM scraper",
      sourceUrl: "https://github.com/richardsolomou/wh40k-11e-mfm",
      factionSnapshots: [faction],
    })
    expect(preview).toMatchObject({
      editionCompatible: true,
      publicationBlockedReason: null,
      sourceVersion: "1.6",
      factionCount: 1,
      unitCount: 2,
      detachmentCount: 1,
      enhancementCount: 1,
    })
  })

  it("blocks publishing an 11th Edition candidate into a 10th Edition target", () => {
    const preview = buildMfmCatalogImportPreview({
      sourceEdition: "11th Edition",
      targetEdition: "10th Edition",
      sourceName: "Community MFM scraper",
      sourceUrl: "https://github.com/richardsolomou/wh40k-11e-mfm",
      factionSnapshots: [faction],
    })
    expect(preview.editionCompatible).toBe(false)
    expect(preview.publicationBlockedReason).toBe("edition_mismatch")
  })
})
