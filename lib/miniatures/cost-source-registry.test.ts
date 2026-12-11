import { describe, expect, it } from "vitest"
import { compareMiniatureCostSourceSnapshots } from "./cost-source-registry"

const snapshot = {
  sourceId: "wh40k-mfm",
  revision: "v1.7",
  fetchedAt: "2026-12-10T12:00:00.000Z",
  contentFingerprint: "sha256:abc",
  itemCount: 250,
}

describe("compareMiniatureCostSourceSnapshots", () => {
  it("marks the first observation as a change", () => {
    expect(compareMiniatureCostSourceSnapshots(null, snapshot)).toMatchObject({
      status: "changed",
      reasons: ["first_observation"],
    })
  })

  it("reports unchanged snapshots", () => {
    expect(compareMiniatureCostSourceSnapshots(snapshot, { ...snapshot, fetchedAt: "2026-12-11T12:00:00.000Z" }))
      .toMatchObject({ status: "unchanged" })
  })

  it("detects revision, content and item-count changes", () => {
    expect(compareMiniatureCostSourceSnapshots(snapshot, {
      ...snapshot,
      revision: "v1.8",
      contentFingerprint: "sha256:def",
      itemCount: 251,
    })).toMatchObject({
      status: "changed",
      reasons: ["revision_changed", "content_changed", "item_count_changed"],
    })
  })
})
