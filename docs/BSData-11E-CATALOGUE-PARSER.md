# BSData 11th Edition catalogue format — parser decision

## Correction to the initial implementation

The first parser draft assumed the BSData repository provided JSON catalogues. That assumption is not supported by the BSData format documentation and the parser draft has been removed. No catalogue matching results were generated from it.

BSData catalogue-development documentation describes native catalogues as XML `.cat` files (or zipped `.catz` archives). The repository distribution can also contain `.gst` game-system files, index manifests and packaged archives. A catalogue is a structured tree, not a flat list of unit records.

Reference: https://github-wiki-see.page/m/BSData/catalogue-development/wiki/Data-structure-overview

## What the actual format means

A correct importer must understand at least:
- Catalogue root metadata and catalogue ID.
- Root and nested selection entries.
- Selection entry groups.
- Shared selection entries and shared selection entry groups.
- Profiles and profile types.
- Category links and constraints.
- Entry links and references to shared objects.
- Game-system profile and cost type definitions where relevant.

A selection entry is not automatically a unit. A catalogue contains upgrades, weapons, abilities, options and nested choices as well as unit datasheets. The importer must classify entries from their profiles and structural context, and resolve references without double-counting shared entries.

## Next implementation step

Before writing an XML parser, obtain a pinned, inspectable snapshot of the actual `.cat` files and confirm:
1. Repository commit SHA and file manifest.
2. XML namespace/encoding and schema version.
3. How top-level faction catalogues reference shared entries and groups.
4. Which profile type(s) represent a unit datasheet in this edition.
5. How faction restrictions and hidden entries are represented.
6. How source IDs are reused or referenced across catalogues.

The GitHub connector could not retrieve the public BSData repository in this session (404), so no source files have been parsed. The web-visible BSData format documentation is sufficient to correct the format assumption, but not to implement a reliable parser.

## Current safe boundary

- `bsdata-mfm-crosswalk.ts` remains a pure exact-name matching/reporting layer that accepts already extracted candidate records.
- It does not parse source catalogues.
- Faction aliases must be supplied explicitly and reviewed.
- It does not merge ambiguous matches or infer faction membership.
- No exact match counts are claimed.

## Sources and authority

- BSData catalogue structure: community catalogue format, suitable for unit catalogue candidates.
- Games Workshop Munitorum Field Manual: authoritative points source.
- MFM and BSData remain separate sources and must be versioned independently.

The MFM v1.6 inventory is historical/interim only because Games Workshop announced an updated MFM on 9 December 2026. A verified structured v1.7 snapshot is still required before current points can be imported.
