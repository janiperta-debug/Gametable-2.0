import { describe, expect, it } from "vitest"
import {
  buildMfm11eSourceImportPreview,
  MFM_11E_EXPECTED_FACTION_SLUGS,
} from "./mfm-source-import"

function faction(slug: string, name: string) {
  return `name: ${name}
slug: ${slug}
version: "1.6"
firstSeen: 2026-10-14
detachments: []
units:
  - name: Example Unit
    pricing:
      - range: "[1,)"
        label: Your Unit Costs
        costs:
          - { models: 1, points: 100 }
`
}

describe("buildMfm11eSourceImportPreview", () => {
  it("requires the complete 30-faction snapshot and creates edition-scoped catalog/cost previews", () => {
    const files = MFM_11E_EXPECTED_FACTION_SLUGS.map((slug) => ({
      fileName: `${slug}.yaml`,
      content: faction(slug, slug),
    }))
    const result = buildMfm11eSourceImportPreview(files, "11th Edition", "6eed7b100ae508c1faa76a42bf7b55ecabb59107", "1.6", "2026-10-14")
    expect(result.catalog).toMatchObject({
      editionCompatible: true,
      factionCount: 30,
      unitCount: 30,
    })
    expect(result.costs).toMatchObject({
      editionCompatible: true,
      factionCount: 30,
      matchedCount: 30,
      unmatchedCount: 0,
    })
  })

  it("blocks an 11th Edition snapshot from a 10th Edition catalogue", () => {
    const files = MFM_11E_EXPECTED_FACTION_SLUGS.map((slug) => ({
      fileName: `${slug}.yaml`,
      content: faction(slug, slug),
    }))
    const result = buildMfm11eSourceImportPreview(files, "10th Edition", "6eed7b100ae508c1faa76a42bf7b55ecabb59107", "1.6", "2026-10-14")
    expect(result.catalog.publicationBlockedReason).toBe("edition_mismatch")
    expect(result.costs.publicationBlockedReason).toBe("edition_mismatch")
  })

  it("rejects incomplete or duplicated faction file sets", () => {
    expect(() => buildMfm11eSourceImportPreview([], "11th Edition", "commit", "1.6", "2026-10-14"))
      .toThrow("Missing MFM faction files")
    const duplicate = MFM_11E_EXPECTED_FACTION_SLUGS.map((slug) => ({
      fileName: `${slug}.yaml`,
      content: faction(slug, slug),
    }))
    duplicate[1].fileName = duplicate[0].fileName
    expect(() => buildMfm11eSourceImportPreview(duplicate, "11th Edition", "commit", "1.6", "2026-10-14"))
      .toThrow("Duplicate MFM faction file names")
  })
})
