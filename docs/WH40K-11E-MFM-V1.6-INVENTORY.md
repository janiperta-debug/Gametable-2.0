# Warhammer 40,000 11th Edition — MFM v1.6 source inventory

## Snapshot identity

- Points authority: Games Workshop Munitorum Field Manual.
- Structured mirror: [richardsolomou/wh40k-11e-mfm](https://github.com/richardsolomou/wh40k-11e-mfm).
- Pinned source commit: `6eed7b100ae508c1faa76a42bf7b55ecabb59107`.
- Source version: `1.6`.
- Snapshot date: `2026-10-14`.
- Edition: 11th Edition.
- Source folder: `data/`, one YAML document per faction plus `meta.yaml`.

This is a source inventory of the pinned community mirror, not a claim that v1.6 is the latest official MFM. The official Warhammer Community announced MFM v1.7 on 9 December 2026. Do not silently substitute v1.7 values or label this snapshot current.

## Aggregate inventory

The 30 faction YAML documents were inspected at the pinned commit. The counts below are syntactic inventory counts from the YAML source, not a claim that every row is a separately selectable legal datasheet.

| Source content | Count |
|---|---:|
| Faction documents | 30 |
| Unit entries across faction documents | 1,797 |
| Model-size pricing options | 3,058 |
| Detachment entries | 334 |
| Enhancement entries | 977 |

A unit may appear in more than one faction document (for example, shared Space Marine units in parent and successor factions). Therefore 1,797 is the sum of faction-scoped entries, not a deduplicated global unit count.

## Faction-level inventory

| Faction slug | Unit entries | Detachments | Enhancements | Model-size pricing options |
|---|---:|---:|---:|---:|
| adepta-sororitas | 38 | 8 | 25 | 61 |
| adeptus-custodes | 36 | 13 | 29 | 74 |
| adeptus-mechanicus | 38 | 10 | 34 | 74 |
| aeldari | 99 | 15 | 52 | 151 |
| astra-militarum | 134 | 11 | 38 | 191 |
| black-templars | 103 | 18 | 37 | 192 |
| blood-angels | 121 | 19 | 41 | 215 |
| chaos-daemons | 63 | 9 | 29 | 86 |
| chaos-knights | 20 | 8 | 28 | 35 |
| chaos-space-marines | 85 | 17 | 62 | 126 |
| chaos-titan-legions | 4 | 0 | 0 | 4 |
| dark-angels | 116 | 19 | 41 | 210 |
| death-guard | 41 | 9 | 30 | 67 |
| deathwatch | 104 | 16 | 36 | 187 |
| drukhari | 30 | 9 | 30 | 53 |
| emperors-children | 23 | 10 | 34 | 37 |
| genestealer-cults | 25 | 9 | 30 | 49 |
| grey-knights | 31 | 9 | 30 | 62 |
| imperial-agents | 75 | 5 | 20 | 95 |
| imperial-knights | 22 | 8 | 26 | 41 |
| leagues-of-votann | 22 | 10 | 34 | 44 |
| necrons | 64 | 12 | 42 | 111 |
| orks | 67 | 15 | 38 | 130 |
| space-marines | 115 | 22 | 57 | 199 |
| space-wolves | 134 | 19 | 41 | 248 |
| tau-empire | 62 | 7 | 23 | 98 |
| thousand-sons | 34 | 9 | 30 | 61 |
| titan-legions | 4 | 0 | 0 | 4 |
| tyranids | 57 | 10 | 34 | 99 |
| world-eaters | 30 | 8 | 26 | 54 |
| **Total** | **1,797** | **334** | **977** | **3,058** |

## What the MFM mirror contains

The inspected schema includes:
- Faction identity and parent faction references for several Space Marine successor documents.
- Unit names and optional Legends markers.
- Unit points split by model-size option and army requisition/copy tier.
- Wargear costs as separate per-item add-ons.
- Leader and support attachment targets.
- Detachments with Detachment Points (DP), objectives and optional unique tags.
- Detachment enhancements with points, optional support targets and Upgrade markers.
- A top-level `meta.yaml` with MFM version/date plus explanatory rules notes and muster constraints.

## Import implications

1. **Keep faction-scoped identities.** Do not deduplicate by unit name alone. A shared datasheet may be intentionally available in several factions. Any cross-faction canonical identity must be a separate reviewed mapping.
2. **Do not flatten price options.** 3,058 pricing options represent multiple model-size and army-copy combinations. Preserve every combination as its own cost option.
3. **Keep wargear separate.** Wargear is an extra per-item cost and must not be added into unit base points during import.
4. **Keep army construction entities separate.** Detachment DP, enhancement points and unit points are different cost domains.
5. **Do not infer datasheet fields.** This MFM source does not provide complete unit type, keywords, weapon profiles or datasheet rules. Those must be sourced from a matching 11th Edition catalogue/rules source and reconciled independently.
6. **Edition gate remains mandatory.** GameTable's existing Warhammer 40,000 catalogue is 10th Edition (`wh40k-10e`). This inventory is 11th Edition and is staging-only.
7. **Version gate remains mandatory.** v1.6 is an interim pinned mirror snapshot. A newer official MFM announcement exists; import v1.7 only when a structured, independently checked snapshot is available.

## Independent catalogue cross-check

The separate BSData `wh40k-11e` repository is the candidate source for datasheet/catalogue metadata, while the MFM mirror remains the points source. A third-party index reports 2,695 11th Edition unit datasheets in that repository; this count is not directly comparable with the 1,797 faction-scoped MFM entries because catalogue data may contain multiple datasheet records/variants and shared units. The next reconciliation must compare faction + datasheet identity, record one-to-many cases, and leave all uncertain matches for review. No exact cross-source match counts are claimed in this inventory.

## Status

- Read-only source inspection only.
- No Supabase catalogue or cost rows created.
- No migration applied.
- No tests or builds run, in accordance with the agreed rule that testing waits until changes reach `main`.
