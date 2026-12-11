import { parseDocument } from "yaml"

/**
 * Decode one source-controlled MFM faction YAML document.
 * YAML syntax errors and duplicate mapping keys fail closed; schema validation
 * is performed by parseMfmYamlFaction / buildMfmCatalogCandidate afterwards.
 */
export function decodeMfmYamlSnapshot(source: string): unknown {
  if (typeof source !== "string" || source.trim() === "") {
    throw new Error("MFM YAML source must be a non-empty string")
  }

  const document = parseDocument(source, {
    prettyErrors: true,
    uniqueKeys: true,
    version: "1.2",
  })
  if (document.errors.length > 0) {
    throw new Error(`Invalid MFM YAML document: ${document.errors.map((error) => error.message).join("; ")}`)
  }

  const value = document.toJS()
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new Error("Invalid MFM YAML document: expected a top-level mapping")
  }
  return value
}
