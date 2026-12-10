export type MiniatureCostSourceAuthority = "primary" | "secondary" | "cross_check"

export interface MiniatureCostSourceDefinition {
  id: string
  systemCode: string
  name: string
  url: string
  authority: MiniatureCostSourceAuthority
  format: "html" | "pdf" | "csv" | "json" | "manual"
  /** How the source exposes a revision that can be compared between checks. */
  revisionStrategy: "published_version" | "updated_at" | "content_fingerprint" | "manual"
  enabled: boolean
}

export interface MiniatureCostSourceSnapshot {
  sourceId: string
  revision: string
  fetchedAt: string
  contentFingerprint: string
  itemCount: number
}

export type MiniatureCostSourceChange =
  | { status: "unchanged"; previous: MiniatureCostSourceSnapshot; current: MiniatureCostSourceSnapshot }
  | { status: "changed"; previous: MiniatureCostSourceSnapshot | null; current: MiniatureCostSourceSnapshot; reasons: string[] }

/**
 * Compares source snapshots only. It never imports costs or marks a source current.
 * A changed source must still pass parsing, validation and review before publication.
 */
export function compareMiniatureCostSourceSnapshots(
  previous: MiniatureCostSourceSnapshot | null,
  current: MiniatureCostSourceSnapshot,
): MiniatureCostSourceChange {
  if (!previous) {
    return { status: "changed", previous: null, current, reasons: ["first_observation"] }
  }

  const reasons: string[] = []
  if (previous.revision !== current.revision) reasons.push("revision_changed")
  if (previous.contentFingerprint !== current.contentFingerprint) reasons.push("content_changed")
  if (previous.itemCount !== current.itemCount) reasons.push("item_count_changed")

  return reasons.length === 0
    ? { status: "unchanged", previous, current }
    : { status: "changed", previous, current, reasons }
}
