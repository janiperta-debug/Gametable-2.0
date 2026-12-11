import { describe, expect, it } from "vitest"
import { decodeMfmYamlSnapshot } from "./mfm-yaml-decode"

describe("decodeMfmYamlSnapshot", () => {
  it("decodes a faction document including nested flow mappings", () => {
    const result = decodeMfmYamlSnapshot(`name: Necrons
slug: necrons
version: "1.6"
firstSeen: 2026-10-14
units:
  - name: Canoptek Wraiths
    pricing:
      - range: "[1,)"
        label: Your Unit Costs
        costs:
          - { models: 3, points: 95 }
`)
    expect(result).toMatchObject({
      name: "Necrons",
      units: [{ name: "Canoptek Wraiths", pricing: [{ costs: [{ models: 3, points: 95 }] }] }],
    })
  })

  it("rejects malformed YAML and duplicate keys", () => {
    expect(() => decodeMfmYamlSnapshot("name: Necrons\nname: Orks\n")).toThrow("Invalid MFM YAML document")
    expect(() => decodeMfmYamlSnapshot("name: [")).toThrow("Invalid MFM YAML document")
  })

  it("rejects non-mapping top-level values", () => {
    expect(() => decodeMfmYamlSnapshot("- just a list")).toThrow("expected a top-level mapping")
  })
})
