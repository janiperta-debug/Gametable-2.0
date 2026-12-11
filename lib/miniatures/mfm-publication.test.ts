import { describe, expect, it } from "vitest"
import { buildMfm11eCostPublicationBatch } from "./mfm-publication"
import type { Mfm11eSourceImportPreview } from "./mfm-source-import"

const basePreview = (): Mfm11eSourceImportPreview => ({
  sourceCommit: "abc123",
  factionSlugs: ["necrons"],
  catalog: {} as Mfm11eSourceImportPreview["catalog"],
  costs: {
    sourceEdition: "11th Edition",
    catalogEdition: "11th Edition",
    editionCompatible: true,
    publicationBlockedReason: null,
    sourceVersion: "1.7",
    sourceUpdatedAt: "2026-12-09",
    factionCount: 1,
    sourceCostRowCount: 1,
    matchedCount: 1,
    unmatchedCount: 0,
    ambiguousCount: 0,
    unitCostCount: 1,
    wargearCostCount: 0,
    matches: [{
      status: "matched",
      source: {
        factionName: "Necrons",
        unitName: "Necron Warriors",
        optionKey: "necron-warriors-10",
        costType: "points",
        costValue: 80,
        costUnit: "pts",
        modelCountMin: 10,
        modelCountMax: 10,
        selectionRules: { costCategory: "unit" },
      },
      unit: { id: "necrons:necron warriors", name: "Necron Warriors", factionName: "Necrons" },
    }],
    unmatchedRows: [],
    ambiguousRows: [],
  },
})

describe("buildMfm11eCostPublicationBatch", () => {
  it("builds source-attributed options from reviewed unit IDs", () => {
    const batch = buildMfm11eCostPublicationBatch({
      preview: basePreview(),
      unitIdByIdentityKey: { "necrons:necron warriors": "unit-uuid" },
      sourceName: "Games Workshop Munitorum Field Manual",
      sourceUrl: "https://mfm.warhammer-community.com/en",
      sourceUpdatedAt: "2026-12-09",
    })
    expect(batch.costOptions).toHaveLength(1)
    expect(batch.costOptions[0]).toMatchObject({
      unitId: "unit-uuid",
      edition: "11th Edition",
      costValue: 80,
      sourceVersion: "1.7",
    })
  })

  it("blocks edition mismatches and incomplete reconciliation", () => {
    const editionMismatch = basePreview()
    editionMismatch.costs.editionCompatible = false
    editionMismatch.costs.publicationBlockedReason = "edition_mismatch"
    expect(() => buildMfm11eCostPublicationBatch({
      preview: editionMismatch,
      unitIdByIdentityKey: {},
      sourceName: "MFM",
      sourceUrl: "https://mfm.warhammer-community.com/en",
      sourceUpdatedAt: "2026-12-09",
    })).toThrow("editions differ")

    const unmatched = basePreview()
    unmatched.costs.unmatchedCount = 1
    expect(() => buildMfm11eCostPublicationBatch({
      preview: unmatched,
      unitIdByIdentityKey: {},
      sourceName: "MFM",
      sourceUrl: "https://mfm.warhammer-community.com/en",
      sourceUpdatedAt: "2026-12-09",
    })).toThrow("incomplete MFM reconciliation")
  })

  it("requires a reviewed ID for every matched identity", () => {
    expect(() => buildMfm11eCostPublicationBatch({
      preview: basePreview(),
      unitIdByIdentityKey: {},
      sourceName: "MFM",
      sourceUrl: "https://mfm.warhammer-community.com/en",
      sourceUpdatedAt: "2026-12-09",
    })).toThrow("Missing reviewed catalogue unit ID")
  })
})
