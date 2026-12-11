# WP-005 — Miniature points and cost foundation

## Status

Design baseline. No production database changes are included in this work item.

## Verified current state

- The live GameTable Supabase project is active.
- `mini_units` contains 1,710 Warhammer 40,000 records under system `wh40k-10e` (10th Edition); the catalogue does not currently have an 11th Edition system.
- All 1,710 of those records currently have `base_points = 0`.
- The four current owned miniature rows also have `points_total = 0`; they represent 14 models across three displayed collection entries.
- The collection code reads both `mini_army_units.points_total` and `mini_units.base_points`, but the current values are zeros.
- Other systems' catalog records mostly have no points value, by design. Examples include Blood Bowl and Marvel: Crisis Protocol, where their roster cost semantics differ from Warhammer 40,000.
- The existing schema allows `mini_units.base_points` to be null. It is not a suitable universal source of truth for games where a unit has multiple legal sizes or costs.

## Source policy: source-specific authority and update tracking

Do not assume that unit catalog data and points data share one source.

For Warhammer 40,000:
- **Points authority:** the current official Games Workshop Munitorum Field Manual (MFM), https://mfm.warhammer-community.com/en.
- **Unit/rules reference:** Wahapedia may be used for datasheet context and cross-checking, but it is not the authority for current points when MFM provides them: https://wahapedia.ru/.
- **Primary import feed for the interim:** the community-maintained `wh40k-11e-mfm` scraper's structured faction YAML, pinned to MFM v1.6: https://github.com/richardsolomou/wh40k-11e-mfm. Its README says it scrapes the official MFM; it is a convenience mirror, not a separate points authority.
- **Version policy:** use the available v1.6 dataset as an explicitly labelled interim baseline. Do not mix in v1.7 values from another source or imply that v1.6 is current official data. When BSData publishes v1.7, import it as a new candidate snapshot, validate the diff, then publish it while retaining v1.6 history.
- The official Warhammer 40,000 downloads page is https://www.warhammer-community.com/en-gb/downloads/warhammer-40000/.

Each game system must define its own primary points/cost source and optional secondary/cross-check sources. Source authority is per system and per data domain (unit identity/rules versus points).

Every imported cost must retain source name, URL, source revision/version, and source update timestamp when available. Every source check should retain a revision and content fingerprint so a new publication can be detected even when the source does not expose a reliable version string.

Do not infer points from model count, box contents, a secondary mirror, or a previous edition. A missing value must remain missing; it must never be silently converted to zero.

A detected source change is only a trigger to fetch and parse a candidate update. It must not automatically publish new costs. The update pipeline is:
1. Check enabled sources on a scheduled cadence.
2. Detect a changed published revision, updated timestamp, or content fingerprint.
3. Fetch the source and parse a candidate snapshot.
4. Validate unit matching, cost values, model-size tiers, roster-copy tiers, and source attribution.
5. Compare candidate costs against the current published version and produce a change report.
6. Publish the new cost version only after validation; retain prior versions for historical army lists.
7. If parsing or validation is incomplete, keep the existing current version and flag the source update for investigation.

The existing AI/PDF/image recognition pipeline may assist with difficult or non-machine-readable sources. AI output is candidate data only; deterministic validation and explicit review are required before publication.

## Proposed common cost model

Keep `mini_units.base_points` temporarily for backwards compatibility, but introduce a normalized cost-options layer as the source of truth for builders.

Proposed `mini_unit_cost_options` fields:
- `id`
- `unit_id` → `mini_units.id`
- `edition`
- `cost_type` (for example `points`, `team_value`, `threat`, `credits`)
- `cost_value` (non-negative integer)
- `cost_unit` (for example `pts`, `k`, or a game-defined label)
- `model_count` (nullable when the cost is not model-count based)
- `option_key` (stable identity for a cost option)
- `selection_rules` (JSONB for system-specific conditions such as first/second unit vs third+ unit)
- `source_name`, `source_url`, `source_version`, `source_updated_at`
- `is_current`, `created_at`, `updated_at`

A unique key should prevent duplicate current options for the same unit, edition, cost type and option key. Preserve old versions or history rather than silently overwriting historical costs.

This supports:
- Warhammer 40,000: points by legal starting strength, and cost tiers based on how many copies of a unit are included in the army.
- Blood Bowl: team-value / player-cost semantics rather than 40K points.
- Marvel: Crisis Protocol: threat values and roster-selection rules.
- Other systems: their own cost type and selection rules without forcing 40K's model-count logic on them.

## Collection ownership versus army cost

Collection ownership remains independent of army lists. A collection row records what the user owns and how many models they own; it does not permanently define the current game cost.

The collection UI should display a current catalog cost only when a clear, applicable default exists. If there is no applicable cost, display an unavailable marker (not `0 pts`).

An army list must resolve the cost option using that game's rules and the chosen unit configuration. Its total is a roster snapshot, not an ownership total.

## Source tracking implementation

- Added `lib/miniatures/cost-source-registry.ts` with source authority/format/revision metadata and a pure snapshot comparison helper.
- Snapshot comparison detects first observation, published revision changes, content fingerprint changes, and item-count changes.
- Inspected the community-maintained MFM scraper output: one versioned YAML file per faction, with `version`, `firstSeen`, detachments, enhancements, unit `pricing` tiers, model-count options, repeated-unit copy ranges, separate wargear costs, leader/support links and optional Legends flags.
- Added `lib/miniatures/mfm-yaml.ts` to convert a decoded faction snapshot into candidate cost rows. It preserves model-count options and army-copy ranges; wargear remains a separate cost category and is never folded into the unit's base cost.
- The adapter validates non-negative integer costs and supported interval notation, and rejects malformed or missing data rather than treating it as zero. It also converts MFM's starting-strength rule into inclusive model-count bands: the first listed size is its own lower bound, and subsequent sizes cover the models after the previous size through the listed size. Multiple named options with the same model count share a band and remain distinct.
- Added focused tests for the Necrons v1.6 pricing shape, model-size tiers, repeated-unit tiers, separate wargear, malformed ranges and missing points.
- The YAML adapters accept decoded YAML documents; a runtime YAML decoder and remote snapshot-fetch job remain separate integration steps. This keeps parsing, validation and source transport independently replaceable. The earlier CSV adapter remains available as a format-specific fallback, but faction YAML is the richer source format.
- The inspected scraper repository's published `DATA-CHANGELOG.md` lists MFM v1.6 as its latest structured dataset (14 October 2026), while the official site announced MFM v1.7 on 9 December 2026. We have chosen v1.6 as a deliberate interim source baseline, clearly labelled as such.
- Added `lib/miniatures/mfm-catalog.ts` to create a separate 11th Edition catalogue candidate from faction YAML. It derives only fields actually supplied by MFM: faction identity, unit names, Legends status, leader/support links, detachments, detachment points, objectives, unique tags and enhancements. Datasheet, unit type and keywords remain null/unknown rather than being inferred.
- Added `lib/miniatures/mfm-catalog-preview.ts` to aggregate a read-only candidate across faction snapshots, count factions/units/detachments/enhancements, enforce a single source version/date and block publication when source and target editions differ. Duplicate faction slugs and duplicate unit identities fail validation.
- Added `yaml` 2.9.1 as a direct, lockfile-pinned dependency and `lib/miniatures/mfm-yaml-decode.ts` to decode YAML documents with syntax/duplicate-key checks.
- Added `lib/miniatures/mfm-source-import.ts` to require the complete 30-faction v1.6 file set, validate each filename against the embedded faction slug, decode the files, and produce combined edition-gated catalogue and cost previews. It does not write to Supabase.
- **Edition compatibility gate:** the available GameTable catalogue is explicitly `wh40k-10e` / 10th Edition, while the selected source repository is named `wh40k-11e-mfm`. Do not attach these MFM costs to the 10th Edition catalogue. The new candidate builder targets an explicit 11th Edition staging catalogue and never writes to the existing 10th Edition rows.

## Implementation progress

Completed on `feature/miniature-points-foundation`:
- Added `mini_unit_cost_options`, with edition, cost type, unit/model-size bounds, stable option identity, selection rules and source/version attribution.
- Added shared TypeScript cost types.
- Added exact normalized faction + unit matching for source rows. It deliberately does not fuzzy-match; unmatched and ambiguous rows are returned for review.
- Added conversion from a matched source row into a source-attributed cost option.
- Added a pure cost resolver for edition, cost type, inclusive model-count ranges and optional army-copy-count tiers. Overlapping matches are reported as ambiguous; missing context never falls back to a guessed value.
- Changed the miniature collection card mapper so a legacy `0` is treated as unavailable, not as a real `0 pts` cost.
- Added focused tests for matching, ambiguous/unmatched rows, source attribution and model-count tiers.
- Added a source-backed MFM catalogue candidate mapper and edition-gated preview for faction/unit identities, detachments and enhancements. It intentionally leaves datasheet enrichment fields unknown.
- Added the YAML decoder and a complete 30-faction source import coordinator. The source inventory is documented in `docs/WH40K-11E-MFM-V1.6-INVENTORY.md`: 1,797 faction-scoped unit entries, 3,058 model-size pricing options, 334 detachments and 977 enhancements. These are source-entry counts, not deduplicated legal datasheets.

Not yet done:
- The migration has not been applied to Supabase.
- The official December 2026 points have not been imported.
- The app test suite has not been run in this environment.

## Implementation sequence

1. Review and apply the normalized cost-options schema.
2. Define the official MFM as the 40K points authority; treat Wahapedia as unit/rules context and BSData as an optional secondary machine-readable mirror only.
3. Pin the structured MFM v1.6 snapshot at upstream commit `6eed7b100ae508c1faa76a42bf7b55ecabb59107` and record the source fingerprint. The inspected v1.6 faction YAML and its embedded rules notes confirm model-size and repeated-unit tier semantics.
4. Use `mfm-yaml-decode.ts` and `mfm-source-import.ts` to decode the complete pinned v1.6 faction set and build separate 11th Edition catalogue/cost candidates. The current source inventory is in `docs/WH40K-11E-MFM-V1.6-INVENTORY.md`. The candidate includes only source-provided unit identity, Legends, leader/support, detachment and enhancement data; enrich datasheets and unit classifications from the separate 11th Edition BSData catalogue/rules source. Do not map costs into the existing 10th Edition catalogue. Match names exactly with explicit review for unmatched or ambiguous records. Keep the importer version-aware so a later structured snapshot can be added as a new candidate.
5. Add scheduled source checks using revision/content fingerprints. A detected change creates a candidate import; it does not auto-publish.
6. Import current official 40K costs, including model-count tiers and any duplicate-unit/army-selection cost tiers present in the source.
7. Add a cost resolver for army-list configuration; do not flatten model-size or army-instance tiers into `base_points`.
8. Update existing owned records / legacy fields safely; do not overwrite user-entered custom costs or treat collection model count as an army configuration.
9. Add system-specific source/cost adapters as each roster builder is implemented.

The official interactive source is https://mfm.warhammer-community.com/en. The official downloads page is https://www.warhammer-community.com/en-gb/downloads/warhammer-40000/. The official update notice dated 9 December 2026 announces MFM v1.7. The community-maintained MFM scraper repository inspected for the structured snapshot is https://github.com/richardsolomou/wh40k-11e-mfm (its README describes a scraper of the official MFM; do not describe this repository as the BSData organisation's own repository). Its v1.6 faction YAML was inspected directly; the repository changelog lists v1.6 dated 14 October 2026. The baseline is pinned to commit `6eed7b100ae508c1faa76a42bf7b55ecabb59107`. The YAML schema explicitly represents model-size options, repeated-unit pricing intervals, named/composite options and wargear. Use this v1.6 snapshot as the interim baseline with explicit version labelling and history; add v1.7 only when the structured source publishes it and it passes candidate validation. The GameTable catalogue currently contains 10th Edition units only, so 11th Edition costs must not be published against it.

## Acceptance checks

- No unknown cost is displayed as `0 pts`.
- Every imported cost has an edition/version and source reference.
- Every 40K source row is either matched exactly, flagged for review, or explicitly unsupported; no fuzzy match is silently accepted.
- Model-count tiers and duplicate-unit tiers survive import without being flattened into one `base_points` value.
- Other game systems can use different cost types and rules.
- Collection ownership remains independent of saved armies/rosters.
