import { describe, expect, it } from "vitest"
import { parseBsdataCatalogueJson } from "./bsdata-catalogue"

describe("parseBsdataCatalogueJson", () => {
  it("extracts only entries with explicit Unit profiles", () => {
    const source = JSON.stringify({
      catalogue: {
        id: "catalogue-1",
        name: "Necrons",
        selectionEntries: [
          {
            id: "unit-1",
            name: "Warriors",
            profiles: [{
              name: "Necron Warriors",
              typeName: "Unit",
              characteristics: [
                { name: "M", $text: '5"' },
                { name: "T", $text: "4" },
              ],
            }],
            selectionEntries: [
              {
                id: "weapon-1",
                name: "Gauss Flayer",
                profiles: [{ name: "Gauss Flayer", typeName: "Weapon" }],
              },
            ],
          },
          {
            id: "upgrade-1",
            name: "Dynastic Option",
            profiles: [{ name: "Dynastic Option", typeName: "Abilities" }],
          },
        ],
      },
    })

    const result = parseBsdataCatalogueJson(source)
    expect(result).toHaveLength(1)
    expect(result[0]).toMatchObject({
      sourceEntryId: "unit-1",
      factionName: "Necrons",
      entryName: "Warriors",
      profileNames: ["Necron Warriors"],
      profiles: [{ characteristics: { M: '5"', T: "4" } }],
    })
  })

  it("walks nested selection groups and shared entries without duplicating IDs", () => {
    const source = JSON.stringify({
      catalogue: {
        name: "Necrons",
        selectionEntryGroups: [{
          name: "Units",
          selectionEntries: [{
            id: "unit-1",
            name: "Immortals",
            profiles: [{ name: "Immortals", typeName: "Unit" }],
          }],
        }],
        sharedSelectionEntries: [{
          id: "unit-1",
          name: "Immortals",
          profiles: [{ name: "Immortals", typeName: "Unit" }],
        }],
      },
    })

    expect(parseBsdataCatalogueJson(source)).toHaveLength(1)
  })

  it("rejects malformed or non-catalogue input", () => {
    expect(() => parseBsdataCatalogueJson("{")).toThrow("Invalid BSData catalogue JSON")
    expect(() => parseBsdataCatalogueJson('{"gameSystem":{}}')).toThrow("catalogue object")
  })

  it("does not mistake weapon profiles for unit profiles", () => {
    const source = JSON.stringify({
      catalogue: {
        name: "Necrons",
        selectionEntries: [{
          id: "weapon",
          name: "Staff of Light",
          profiles: [{ name: "Staff of Light", typeName: "Ranged Weapons" }],
        }],
      },
    })
    expect(() => parseBsdataCatalogueJson(source)).toThrow("No explicit Unit profiles")
  })
})
