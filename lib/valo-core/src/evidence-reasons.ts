/**
 * The checks both release gates make of a bundle's sources and claims: the reviewed route's
 * (`evaluatePublication`) and the owner's sign-off (`evaluateOwnerRuleBundle`), whose evidence checks
 * are the reviewed route's, unchanged. Each returns the reasons it finds, in the order it checks, and
 * the gate adds them to its own, one at a time, where it makes these checks: nothing bounds a bundle's
 * sources or claims, and spreading a long list into a single call throws.
 *
 * It imports neither gate, not even for its types: a source and a claim are described by the fields
 * both bundles give them, and a source's text is hashed by the function the gate passes in.
 */

/** A source, as both bundles give it. */
type EvidenceSource = {
  id: string;
  url: string;
  text: string;
  hash: string;
  jurisdiction: string;
  retrievedAt: string;
  freshUntil: string;
  effectiveFrom: string;
  effectiveTo: string | null;
  status: string;
  operativeTextConfirmed: boolean;
  amendmentsResolved: boolean;
};
/** A claim, as both bundles give it. */
type EvidenceClaim = { sourceId: string; quote: string; locator: string; numbers: readonly string[] };

/**
 * Why a bundle's sources hold it: two sources with one id, and for each source an address that is
 * not https at one of the policy's official hosts, a text that does not match its hash, a decision
 * that leaves it unresolved, a jurisdiction that is not the candidate's, or dates that make it not
 * current at `timestamp`.
 */
export function sourceReasons(
  bundle: {
    candidate: { jurisdiction: string };
    sources: readonly EvidenceSource[];
    policy: { officialHosts: readonly string[] };
  },
  timestamp: number,
  hashOf: (text: string) => string,
) {
  const reasons: string[] = [];
  const fail = (condition: boolean, reason: string) => {
    if (condition) reasons.push(reason);
  };
  const sourceIds = bundle.sources.map((s) => s.id);
  fail(new Set(sourceIds).size !== sourceIds.length, "duplicate_source_id");
  for (const s of bundle.sources) {
    const url = new URL(s.url);
    fail(
      url.protocol !== "https:" ||
        url.username !== "" ||
        url.password !== "" ||
        (url.port !== "" && url.port !== "443") ||
        !bundle.policy.officialHosts.includes(url.hostname),
      `source_not_allowlisted:${s.id}`,
    );
    fail(s.hash !== hashOf(s.text), `source_hash_mismatch:${s.id}`);
    fail(
      s.status !== "approved" || !s.operativeTextConfirmed || !s.amendmentsResolved,
      `source_unresolved:${s.id}`,
    );
    fail(s.jurisdiction !== bundle.candidate.jurisdiction, `source_jurisdiction_mismatch:${s.id}`);
    fail(
      Date.parse(s.retrievedAt) > timestamp ||
        Date.parse(s.freshUntil) <= timestamp ||
        Date.parse(s.effectiveFrom) > timestamp ||
        (s.effectiveTo !== null && Date.parse(s.effectiveTo) <= timestamp),
      `source_not_current:${s.id}`,
    );
  }
  return reasons;
}

/**
 * Why a candidate's claims hold it: a claim whose quotation is not in the text of the source it
 * names, or that gives a number its quotation does not hold.
 */
export function claimReasons(bundle: {
  candidate: { claims: readonly EvidenceClaim[] };
  sources: readonly Pick<EvidenceSource, "id" | "text">[];
}) {
  const reasons: string[] = [];
  const fail = (condition: boolean, reason: string) => {
    if (condition) reasons.push(reason);
  };
  for (const claim of bundle.candidate.claims) {
    const source = bundle.sources.find((s) => s.id === claim.sourceId);
    fail(!source || !source.text.includes(claim.quote), `unsupported_claim:${claim.locator}`);
    fail(
      claim.numbers.some((n) => !claim.quote.includes(n)),
      `unsupported_number:${claim.locator}`,
    );
  }
  return reasons;
}
