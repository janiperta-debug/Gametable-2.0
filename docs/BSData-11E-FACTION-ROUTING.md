# BSData catalogue-to-MFM faction routing (candidate)

This file records an explicit routing proposal based on the BSData 11e repository's catalogue file list and the 30 faction-scoped MFM documents. It is not a datasheet crosswalk and does not imply that every entry in a BSData catalogue is legal in every target MFM faction.

## Direct faction catalogue routing

| BSData catalogue file | MFM faction slug | Treatment |
|---|---|---|
| Aeldari - Craftworlds.json | aeldari | Direct faction candidate |
| Aeldari - Drukhari.json | drukhari | Direct faction candidate |
| Chaos - Chaos Daemons.json | chaos-daemons | Direct faction candidate |
| Chaos - Chaos Knights.json | chaos-knights | Direct faction candidate |
| Chaos - Chaos Space Marines.json | chaos-space-marines | Direct faction candidate |
| Chaos - Death Guard.json | death-guard | Direct faction candidate |
| Chaos - Emperor's Children.json | emperors-children | Direct faction candidate |
| Chaos - Thousand Sons.json | thousand-sons | Direct faction candidate |
| Chaos - World Eaters.json | world-eaters | Direct faction candidate |
| Chaos - Titanicus Traitoris.json | chaos-titan-legions | Requires unit-level review |
| Genestealer Cults.json | genestealer-cults | Direct faction candidate |
| Imperium - Adepta Sororitas.json | adepta-sororitas | Direct faction candidate |
| Imperium - Adeptus Custodes.json | adeptus-custodes | Direct faction candidate |
| Imperium - Adeptus Mechanicus.json | adeptus-mechanicus | Direct faction candidate |
| Imperium - Agents of the Imperium.json | imperial-agents | Direct faction candidate |
| Imperium - Astra Militarum.json | astra-militarum | Direct faction candidate |
| Imperium - Black Templars.json | black-templars | Direct faction candidate |
| Imperium - Blood Angels.json | blood-angels | Direct faction candidate |
| Imperium - Dark Angels.json | dark-angels | Direct faction candidate |
| Imperium - Deathwatch.json | deathwatch | Direct faction candidate |
| Imperium - Grey Knights.json | grey-knights | Direct faction candidate |
| Imperium - Imperial Knights.json | imperial-knights | Direct faction candidate |
| Imperium - Space Wolves.json | space-wolves | Direct faction candidate |
| Leagues of Votann.json | leagues-of-votann | Direct faction candidate |
| Necrons.json | necrons | Direct faction candidate |
| Orks.json | orks | Direct faction candidate |
| T'au Empire.json | tau-empire | Direct faction candidate |
| Tyranids.json | tyranids | Direct faction candidate |

## Space Marine catalogue family

The MFM has separate faction-scoped documents for Space Marines, Black Templars, Blood Angels, Dark Angels, Deathwatch and Space Wolves. BSData additionally has catalogues for Imperial Fists, Iron Hands, Raven Guard, Salamanders, Ultramarines and White Scars.

| BSData catalogue file | Candidate MFM routing | Caution |
|---|---|---|
| Imperium - Space Marines.json | space-marines | Parent catalogue; shared units may also appear in successor catalogues |
| Imperium - Imperial Fists.json | space-marines | Successor catalogue; do not create a new MFM faction |
| Imperium - Iron Hands.json | space-marines | Successor catalogue; do not create a new MFM faction |
| Imperium - Raven Guard.json | space-marines | Successor catalogue; do not create a new MFM faction |
| Imperium - Salamanders.json | space-marines | Successor catalogue; do not create a new MFM faction |
| Imperium - Ultramarines.json | space-marines | Successor catalogue; do not create a new MFM faction |
| Imperium - White Scars.json | space-marines | Successor catalogue; do not create a new MFM faction |

These are separate source catalogues, not separate MFM factions. Duplicate entries across the parent and successor catalogues must be retained as source records and reconciled; do not count them as separate global units or silently collapse them.

## Shared libraries and non-faction catalogues

The following are deliberately excluded from direct faction routing:
- Aeldari - Aeldari Library.json
- Chaos - Chaos Daemons Library.json
- Chaos - Chaos Knights Library.json
- Imperium - Astra Militarum - Library.json
- Imperium - Imperial Knights - Library.json
- Imperium - Adeptus Titanicus.json
- Library - Astartes Heresy Legends.json
- Library - Titans.json
- Library - Tyranids.json
- Unaligned Forces.json
- Warhammer 40,000.json

Library entries may be referenced by faction catalogues or contain generic/legacy entries. They must be resolved through explicit IDs/references and legal availability rules, not treated as ordinary faction catalogues.

## Verification state

- File names and repository structure are observed in BSData/wh40k-11e.
- Routing is a candidate mapping for reconciliation, not a verified list of selectable units.
- Some catalogue display names may differ from file names; the parser must retain source file identity for routing rather than relying only on `catalogue.name`.
- Exact entry counts, duplicates, missing units and one-to-many relationships remain to be calculated from a pinned repository snapshot.
- No catalogue or points records are published from this map.
