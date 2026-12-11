import { describe, expect, it } from "vitest"
import { parseBsdata11eCatalogueJson } from "./bsdata-11e-catalogue"

describe("parseBsdata11eCatalogueJson", () => {
  it("extracts entries with unit type and Unit profile", () => {
    const source = JSON.stringify({
      catalogue: {
        id: "cat-1",
        name: "Necrons",
        selectionEntries: [{
          id: "unit-1",
          name: "Necron Warriors",
          type: "unit",
          profiles: [{ id: "profile-1", name: "Necron Warriors", typeName: "Unit" }],
          categoryLinks: [{ name: "Battleline" }],
        }],
      },
    })
    expect(parseBsdata11eCatalogueJson(source, "Necrons.json")[0]).toMatchObject({
      sourceCatalogueId: "cat-1",
      sourceEntryId: "unit-1",
      sourceCatalogueName: "Necrons",
      entryName: "Necron Warriors",
      unitProfileNames: ["Necron Warriors"],
      categoryNames: ["Battleline"],
    })
  })

  it("does not promote nested model options or weapon profiles to units", () => {
    const source = JSON.stringify({
      catalogue: {
        name: "Necrons",
        selectionEntries: [{
          id: "parent",
          name: "Warrior Squad",
          type: "unit",
          profiles: [{ name: "Warrior Squad", typeName: "Unit" }],
          selectionEntries: [
            {
              id: "nested",
              name: "Warrior model",
              type: "model",
              profiles: [{ name: "Warrior model", typeName: "Unit" }],
            },
            {
              id: "weapon",
              name: "Gauss Flayer",
              type: "upgrade",
              profiles: [{ name: "Gauss Flayer", typeName: "Ranged Weapons" }],
            },
          ],
        }],
      },
    })
    const result = parseBsdata11eCatalogueJson(source, "Necrons.json")
    expect(result.map((entry) => entry.sourceEntryId)).toEqual(["parent"])
  })

  it("rejects malformed or wrong-root documents", () => {
    expect(() => parseBsdata11eCatalogueJson("{", "bad.json")).toThrow("Invalid BSData")
    expect(() => parseBsdata11eCatalogueJson('{"gameSystem":{}}', "bad.json")).toThrow("catalogue object")
  })

  it("rejects catalogues without unit profiles", () => {
    const source = JSON.stringify({
      catalogue: {
        name: "Necrons",
        selectionEntries: [{
          id: "weapon",
          name: "Gauss Flayer",
          type: "upgrade",
          profiles: [{ name: "Gauss Flayer", typeName: "Ranged Weapons" }],
        }],
      },
    })
    expect(() => parseBsdata11eCatalogueJson(source, "Necrons.json")).toThrow("No explicit Unit-profile")
  })
})
