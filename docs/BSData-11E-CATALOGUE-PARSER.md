# BSData 11th Edition catalogue format — implementation notes

## Correct source format

BSData's Warhammer 40,000 11th Edition repository uses JSON catalogue files, not the XML `.cat` format used by some earlier BSData editions. The repository's file listing includes faction catalogue files such as `Necrons.json`, `Imperium - Space Marines.json` and separate successor-faction JSON files.

An independent importer implementation documents this edition distinction and includes a JSON parser path specifically for `BSData/wh40k-11e`:
- https://github.com/ogdowski/bsdata-importer
- https://github.com/ogdowski/bsdata-importer/blob/main/bsdata_importer.py

The initial XML-only conclusion was incorrect. The earlier XML parser draft was removed; the current GameTable implementation is a separate JSON candidate parser.

## Observed / independently documented structure

The source has a `catalogue` root with a catalogue name and ID. Nested selection-entry data includes:
- Selection entries and selection-entry groups.
- Entry types such as `unit`, `model` and `upgrade`.
- Profiles with `typeName`, including `Unit` profiles.
- Category links.
- Costs and constraints.
- Shared entry/profile/rule references through IDs and `targetId` links.

The repository itself is community-maintained. It is not the authoritative source for current points. Warhammer Community's Munitorum Field Manual remains the points authority.

## GameTable parser

`lib/miniatures/bsdata-11e-catalogue.ts` is a conservative first-pass candidate parser:
- Parses JSON and requires a `catalogue` root.
- Retains catalogue ID/name, source file, entry ID/type/name and source path.
- Requires a `unit` or `model` selection entry with an explicit profile whose `typeName` is `Unit`.
- Retains profile names, category names and hidden flag.
- Avoids promoting nested selection entries under an already recognized candidate.
- Does not treat weapon/ability profiles as units.
- Does not publish or write any data.

This is not yet a full BattleScribe semantic interpreter. In particular it does not yet resolve `targetId` references to shared library objects, merge catalogue duplicates, determine legal faction availability, or fully interpret constraints and roster selections. Candidate output must not be used as a final catalogue without these steps.

## Crosswalk boundary

`lib/miniatures/bsdata-mfm-crosswalk.ts` is a separate exact-name matching layer. It requires an explicit reviewed catalogue-faction-to-MFM-slug map. It reports matched, unmatched, ambiguous and unmapped-faction cases. It never silently fuzzy-matches or merges uncertain entries.

## Source access and reproducibility

The GitHub connector could not retrieve the BSData/wh40k-11e repository in this session, despite public indexed pages describing its contents. Therefore:
- No current upstream commit SHA has been pinned here.
- No full repository snapshot has been parsed.
- No actual cross-source match counts are claimed.
- The parser's test fixtures are synthetic schema examples, not copied production source files.

Before producing a real inventory, acquire a legally accessible source snapshot, record its commit/hash and file manifest, then run the parser and validate representative entries against the original catalogue files.

## MFM version

The existing MFM v1.6 inventory is historical/interim. Games Workshop announced an updated Munitorum Field Manual on 9 December 2026. A verified structured v1.7 snapshot is still required before current points can be imported.
