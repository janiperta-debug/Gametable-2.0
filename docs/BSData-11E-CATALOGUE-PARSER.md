# BSData 11th Edition catalogue parsing notes

## Source identity

- Repository: https://github.com/BSData/wh40k-11e
- Branch observed: `main`
- Example catalogue inspected: `Necrons.json`
- Format: JSON serialization of the BattleScribe catalogue tree.
- The catalogue root is `catalogue`; faction name is in `catalogue.name`.

The repository is community-maintained and is used here as an independent catalogue candidate source. It is not the authority for current unit points. Points remain sourced from the official Games Workshop Munitorum Field Manual.

## Observed structure

The inspected Necrons catalogue contains:
- Top-level `selectionEntries` and `selectionEntryGroups`.
- Shared `sharedSelectionEntries` and `sharedSelectionEntryGroups`.
- Nested selection entries/groups.
- Entry-level `profiles`, where unit datasheet profiles are explicitly marked with `typeName: "Unit"`.
- Profile `characteristics` with named values stored in `$text`.
- Other profile types for abilities, weapons and other selectable content.
- Selection entry `type` values such as `upgrade`; the entry type alone is not a reliable unit classifier.

## Parser boundary

`lib/miniatures/bsdata-catalogue.ts` implements a conservative first-pass parser:
- It walks selection entries and groups, including shared variants.
- It extracts an entry only when that entry has an explicit profile with `typeName: "Unit"`.
- It does not infer a unit from its name, points, entry type, category links or a nested weapon/ability profile.
- It retains source catalogue ID, entry ID, faction name, entry name, unit profile names, characteristics, hidden flag and source path.
- Duplicate entry IDs within a single catalogue are emitted once.
- It is read-only candidate extraction; it does not write to the catalogue or cost tables.

## Important limits

This parser is not yet a full BattleScribe semantic interpreter. In particular:
- It does not resolve cross-file shared references or `targetId` references.
- It does not determine legal roster availability or whether a hidden entry is selectable.
- It does not treat the catalogue's `pts` values as authoritative MFM costs.
- It does not flatten composite/multi-profile datasheets into a single canonical GameTable unit.
- It does not establish a faction-to-MFM faction crosswalk.
- It does not claim exact unit match counts.

The next reconciliation step is to compare extracted catalogue candidates with the faction-scoped MFM candidates using reviewed faction aliases and exact normalized unit names. One-to-many, many-to-one, shared datasheet and ambiguous cases must be reported separately rather than silently merged.

## Current points-source version

The official Warhammer Community announced an updated Munitorum Field Manual on 9 December 2026. The existing pinned community MFM snapshot in `docs/WH40K-11E-MFM-V1.6-INVENTORY.md` is therefore an interim v1.6 inventory, not the current points dataset. A structured v1.7 snapshot must be obtained and checked before any current-points import can be proposed.

## Validation policy

- Parser tests are authored but intentionally not run yet.
- No tests, builds, migrations or production writes are performed until the changes are moved into the user's working branch and the user asks to test.
