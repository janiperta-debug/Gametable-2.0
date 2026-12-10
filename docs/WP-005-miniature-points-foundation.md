# WP-005 — Miniature points and cost foundation

## Status

Design baseline. No production database changes are included in this work item.

## Verified current state

- The live GameTable Supabase project is active.
- `mini_units` contains 1,710 Warhammer 40,000 records under the `wh40k` system code.
- All 1,710 of those records currently have `base_points = 0`.
- The four current owned miniature rows also have `points_total = 0`; they represent 14 models across three displayed collection entries.
- The collection code reads both `mini_army_units.points_total` and `mini_units.base_points`, but the current values are zeros.
- Other systems' catalog records mostly have no points value, by design. Examples include Blood Bowl and Marvel: Crisis Protocol, where their roster cost semantics differ from Warhammer 40,000.
- The existing schema allows `mini_units.base_points` to be null. It is not a suitable universal source of truth for games where a unit has multiple legal sizes or costs.

## Source policy: Warhammer 40,000 first

Use the current official Games Workshop Munitorum Field Manual as the authoritative points source:
- https://mfm.warhammer-community.com/en
- Official Warhammer 40,000 downloads page: https://www.warhammer-community.com/en-gb/downloads/warhammer-40000/

The official downloads page reports an update on 9 December 2026. Point data must retain its edition/version and source URL so future updates can be compared and audited.

Do not infer points from model count, box contents, or a previous edition. A missing value must remain missing; it must never be silently converted to zero.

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

## Implementation progress

Completed on `feature/miniature-points-foundation`:
- Added `mini_unit_cost_options`, with edition, cost type, unit/model-size bounds, stable option identity, selection rules and source/version attribution.
- Added shared TypeScript cost types.
- Added exact normalized faction + unit matching for source rows. It deliberately does not fuzzy-match; unmatched and ambiguous rows are returned for review.
- Added conversion from a matched source row into a source-attributed cost option.
- Added a pure cost resolver for edition, cost type, inclusive model-count ranges and optional army-copy-count tiers. Overlapping matches are reported as ambiguous; missing context never falls back to a guessed value.
- Changed the miniature collection card mapper so a legacy `0` is treated as unavailable, not as a real `0 pts` cost.
- Added focused tests for matching, ambiguous/unmatched rows, source attribution and model-count tiers.

Not yet done:
- The migration has not been applied to Supabase.
- The official December 2026 points have not been imported.
- The app test suite has not been run in this environment.

## Implementation sequence

1. Review and apply the normalized cost-options schema.
2. Obtain/export the current interactive Munitorum Field Manual data and confirm its actual data shape. The official page was updated on 9 December 2026; older indexed PDF copies must not be mistaken for the current points source.
3. Build the source-format parser and an import preview/report. Match source unit names to canonical `mini_units` records with explicit review for unmatched or ambiguous records.
4. Import current official 40K costs, including model-count tiers and any duplicate-unit/army-selection cost tiers present in the source.
5. Add a cost resolver for army-list configuration; do not flatten model-size or army-instance tiers into `base_points`.
6. Update existing owned records / legacy fields safely; do not overwrite user-entered custom costs or treat collection model count as an army configuration.
7. Add system-specific cost adapters as each roster builder is implemented.

The official interactive source is https://mfm.warhammer-community.com/en. The official downloads page is https://www.warhammer-community.com/en-gb/downloads/warhammer-40000/. The current official update notice is dated 9 December 2026. The interactive page is not currently readable through the available page-fetch route, so the exact export format remains unverified. An older PDF remains discoverable in search indexes, so its version/date must be checked before use. The importer must not be written against an assumed page/API shape; first capture a real current export and add a fixture from it.

## Acceptance checks

- No unknown cost is displayed as `0 pts`.
- Every imported cost has an edition/version and source reference.
- Every 40K source row is either matched exactly, flagged for review, or explicitly unsupported; no fuzzy match is silently accepted.
- Model-count tiers and duplicate-unit tiers survive import without being flattened into one `base_points` value.
- Other game systems can use different cost types and rules.
- Collection ownership remains independent of saved armies/rosters.
