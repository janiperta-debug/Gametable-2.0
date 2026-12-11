import { describe, expect, it } from "vitest"
import { buildBsdataMfmCrosswalkReport } from "./bsdata-mfm-crosswalk"
import type { BsdataUnitCandidate } from "./bsdata-catalogue"

const unit = (factionName: string, entryName: string, sourceEntryId: string): BsdataUnitCandidate => ({
  sourceCatalogueId: "catalogue",
  sourceEntryId,
  factionName,
  entryName,
  profileNames: [entryName],
  profiles: [{ name: entryName, typeName: "Unit", characteristics: {} }],
  hidden: false,
  sourcePath: "catalogue.selectionEntries[0]",
})

describe("buildBsdataMfmCrosswalkReport", () => {
  it("matches exact normalized names only within an explicitly mapped faction", () => {
    const report = buildBsdataMfmCrosswalkReport({
      bsdataUnits: [unit("Necrons", "Necron Warriors", "1"), unit("Necrons", "Warrior Squad", "2")],
      mfmUnits: [{
        factionSlug: "necrons",
        factionName: "Necrons",
        name: "Necron Warriors",
        identityKey: "necrons:necron-warriors",
      }],
      catalogueFactionToMfmSlug: { Necrons: "necrons" },
    })
    expect(report.counts).toEqual({ matched: 1, unmatched: 1, ambiguous: 0, "unmapped-faction": 0 })
    expect(report.rows[0].matchedMfmIdentityKey).toBe("necrons:necron-warriors")
  })

  it("reports missing faction aliases and duplicate target identities as review cases", () => {
    const report = buildBsdataMfmCrosswalkReport({
      bsdataUnits: [unit("Imperium - Space Marines", "Intercessors", "1"), unit("Necrons", "Warriors", "2")],
      mfmUnits: [
        { factionSlug: "necrons", factionName: "Necrons", name: "Warriors", identityKey: "n:1" },
        { factionSlug: "necrons", factionName: "Necrons", name: "Warriors", identityKey: "n:2" },
      ],
      catalogueFactionToMfmSlug: { Necrons: "necrons" },
    })
    expect(report.counts.ambiguous).toBe(1)
    expect(report.counts["unmapped-faction"]).toBe(1)
    expect(report.unmappedCatalogueFactions).toEqual(["Imperium - Space Marines"])
  })
})
