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

## Implementation sequence

1. Add and test the normalized cost-options schema and types.
2. Build an importer/normalizer for the official 40K Munitorum Field Manual. Match source unit names to canonical `mini_units` records with an explicit review report for unmatched or ambiguous records.
3. Import current official 40K costs, including model-count tiers and duplicate-unit cost tiers.
4. Update the collection read model so missing costs are never rendered as zero.
5. Update existing owned records / legacy fields safely; do not overwrite user-entered custom costs or treat collection model count as an army configuration.
6. Add system-specific cost adapters as each roster builder is implemented.

## Acceptance checks

- No unknown cost is displayed as `0 pts`.
- Every imported cost has an edition/version and source reference.
- Every 40K source row is either matched exactly, flagged for review, or explicitly unsupported; no fuzzy match is silently accepted.
- Model-count tiers and duplicate-unit tiers survive import without being flattened into one `base_points` value.
- Other game systems can use different cost types and rules.
- Collection ownership remains independent of saved armies/rosters.
