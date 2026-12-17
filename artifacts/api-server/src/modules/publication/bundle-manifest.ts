import { digest, type PublicationBundle } from "@workspace/valo-core";

/** What the inspection of one rendered file found, as a bundle's export record reads it. */
export type ExportFormat = {
  parsed: boolean;
  disclosureIncluded: boolean;
  scopeIncluded: boolean;
  limitationsIncluded: boolean;
  sourceDateIncluded: boolean;
};

/**
 * A bundle's export records: the Word file and then the PDF rendered from the candidate, each with
 * its file's hash and what its inspection found.
 */
export function exportRecords(
  candidateHash: string,
  fileHashes: { docx: string; pdf: string },
  formats: { docx: ExportFormat; pdf: ExportFormat },
): PublicationBundle["exports"] {
  return (["docx", "pdf"] as const).map((format) => ({
    format,
    candidateHash,
    fileHash: fileHashes[format],
    rendered: formats[format].parsed,
    disclosureIncluded: formats[format].disclosureIncluded,
    scopeIncluded: formats[format].scopeIncluded,
    limitationsIncluded: formats[format].limitationsIncluded,
    sourceDateIncluded: formats[format].sourceDateIncluded,
  }));
}

/**
 * The hashes that bind a bundle's manifest to the rest of it, made as the gate makes them again
 * (`evaluatePublication`): of the rights entry, of the draft run with the reviews, of the mechanical
 * and enhanced checks, and of the export records.
 */
export function manifestBindings(
  bundle: Pick<
    PublicationBundle,
    "rights" | "draftRun" | "reviews" | "mechanicalChecks" | "enhancedChecks" | "exports"
  >,
) {
  return {
    rightsHash: digest(bundle.rights),
    reviewHash: digest({ draft: bundle.draftRun, reviews: bundle.reviews }),
    checksHash: digest({ mechanical: bundle.mechanicalChecks, enhanced: bundle.enhancedChecks }),
    exportsHash: digest(bundle.exports),
  };
}
