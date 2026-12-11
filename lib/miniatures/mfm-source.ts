/**
 * Interim Warhammer 40,000 MFM source pin.
 *
 * The upstream scraper is a community-maintained mirror of the official
 * Munitorum Field Manual. Do not silently advance this pin: a new snapshot
 * must be imported as a candidate and reviewed before becoming current.
 */
export const MFM_INTERIM_SOURCE = {
  authority: "Games Workshop Munitorum Field Manual",
  sourceName: "Community MFM scraper",
  repository: "https://github.com/richardsolomou/wh40k-11e-mfm",
  sourceCommit: "6eed7b100ae508c1faa76a42bf7b55ecabb59107",
  sourceVersion: "1.6",
  sourceUpdatedAt: "2026-10-14",
  edition: "11th Edition",
  format: "yaml",
} as const
