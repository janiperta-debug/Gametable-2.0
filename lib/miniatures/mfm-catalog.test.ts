import { describe, expect, it } from "vitest"
import { buildMfmCatalogCandidate, buildMfmCatalogImportCandidate } from "./mfm-catalog"

const fixture = {
  name: "Necrons",
  slug: "necrons",
  version: "1.6",
  firstSeen: "2026-10-14",
  detachments: [
    {
      name: "Awakened Dynasty",
      dp: 3,
      objectives: ["TAKE AND HOLD", "PRIORITY ASSETS"],
      unique: "Dynasty",
      enhancements: [
        { name: "Enaegic Dermal Bond", points: 30 },
        { name: "Enlivened Sentinels (Upgrade)", points: 20, supportTo: ["Necron Warriors"] },
      ],
    },
  ],
  units: [
    { name: "Anrakyr The Traveller", legends: true, leaderTo: ["Immortals"] },
    { name: "Chronomancer", supportTo: ["Immortals", "Necron Warriors"] },
  ],
}

describe("buildMfmCatalogCandidate", () => {
  it("creates an edition-specific catalogue without inventing datasheet fields", () => {
    const result = buildMfmCatalogCandidate(fixture, "11th Edition")
    expect(result).toMatchObject({
      slug: "necrons",
      name: "Necrons",
      edition: "11th Edition",
      sourceVersion: "1.6",
      units: [
        {
          name: "Anrakyr The Traveller",
          identityKey: "necrons:anrakyr the traveller",
          unitType: null,
          datasheet: null,
          keywords: null,
          legends: true,
          leaderTo: ["Immortals"],
        },
        {
          name: "Chronomancer",
          unitType: null,
          datasheet: null,
          keywords: null,
          supportTo: ["Immortals", "Necron Warriors"],
        },
      ],
    })
  })

  it("keeps detachments, detachment points and enhancements separate", () => {
    const result = buildMfmCatalogCandidate(fixture, "11th Edition")
    expect(result.detachments).toEqual([{
      factionSlug: "necrons",
      factionName: "Necrons",
      name: "Awakened Dynasty",
      detachmentPoints: 3,
      objectives: ["TAKE AND HOLD", "PRIORITY ASSETS"],
      uniqueTag: "Dynasty",
    }])
    expect(result.enhancements).toEqual([
      {
        factionSlug: "necrons",
        detachmentName: "Awakened Dynasty",
        name: "Enaegic Dermal Bond",
        points: 30,
        supportTo: [],
        isUpgrade: false,
      },
      {
        factionSlug: "necrons",
        detachmentName: "Awakened Dynasty",
        name: "Enlivened Sentinels (Upgrade)",
        points: 20,
        supportTo: ["Necron Warriors"],
        isUpgrade: true,
      },
    ])
  })

  it("rejects duplicate faction-unit identities instead of silently merging", () => {
    const duplicate = structuredClone(fixture)
    duplicate.units.push({ name: "Chronomancer" })
    expect(() => buildMfmCatalogCandidate(duplicate, "11th Edition")).toThrow("Duplicate MFM unit identity")
  })

  it("rejects mixed versions, dates and duplicate factions in a combined import", () => {
    expect(() => buildMfmCatalogImportCandidate([
      fixture,
      { ...fixture, slug: "aeldari", name: "Aeldari", version: "1.7" },
    ], "11th Edition")).toThrow("cannot mix source versions")

    expect(() => buildMfmCatalogImportCandidate([
      fixture,
      { ...fixture, slug: "aeldari", name: "Aeldari", firstSeen: "2026-10-15" },
    ], "11th Edition")).toThrow("cannot mix snapshot dates")

    expect(() => buildMfmCatalogImportCandidate([fixture, fixture], "11th Edition"))
      .toThrow("Duplicate MFM faction slug")
  })
})
