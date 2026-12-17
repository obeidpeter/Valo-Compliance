import type { PublicationBundle } from "@workspace/valo-core";
import { guideSourceDecision, type AmendmentRecord } from "./guidance-amendments";
import type { GuidePassage } from "./guidance-passages";

/**
 * The checks a guide's and a template's claim scope share when a stored candidate is built again
 * (decision 0017, point 4; docs/architecture/reviewed-route.md, part 4): that the passages its scope
 * records describe its own sources, and that each source carries the decision its amendment record
 * supports now. A source is marked current only by `guideSourceDecision`.
 */

/** A passage as a candidate's claim scope records it: where it was read from, without its words. */
type RecordedPassage = Omit<GuidePassage, "text" | "hash">;

/**
 * The passages a candidate's claim scope records, each with the words and checksum of the candidate's
 * own source for it, and what does not match: a recorded passage that describes no source of the
 * candidate, or a source with no recorded passage.
 */
export function scopePassages(
  bundle: Pick<PublicationBundle, "sources">,
  scope: { passages: readonly RecordedPassage[] },
) {
  const problems: string[] = [];
  const held = new Map<string, GuidePassage>();
  for (const recorded of scope.passages) {
    const source = bundle.sources.find((s) => s.id === recorded.id);
    if (
      !source ||
      source.url !== recorded.instrument.url ||
      source.title !== recorded.instrument.title ||
      source.retrievedAt !== recorded.instrument.retrievedAt ||
      source.effectiveFrom !== recorded.instrument.effectiveFrom
    ) {
      problems.push(`the recorded passage ${recorded.id} does not describe a source of the candidate`);
      continue;
    }
    held.set(recorded.id, { ...recorded, text: source.text, hash: source.hash });
  }
  if (held.size !== bundle.sources.length) problems.push("a source has no recorded passage");
  return { held, problems };
}

/**
 * Each source's decision worked out again from its held passage, the quotations the candidate binds
 * to it and the amendment records, and what differs: a source whose recorded decision is not the one
 * its record supports, and a source that is not marked current, with why. A caller adds them to its
 * own problems one at a time: nothing bounds a candidate's sources, and spreading a long list into a
 * single call throws.
 */
export function sourceDecisionProblems(
  bundle: Pick<PublicationBundle, "candidate" | "sources">,
  held: ReadonlyMap<string, GuidePassage>,
  now: Date,
  records?: readonly AmendmentRecord[],
) {
  const c = bundle.candidate,
    problems: string[] = [];
  for (const source of bundle.sources) {
    const quotes = c.claims.filter((claim) => claim.sourceId === source.id).map((claim) => claim.quote);
    const decision = guideSourceDecision(held.get(source.id)!, now, records, quotes);
    if (
      decision.status !== source.status ||
      decision.operativeTextConfirmed !== source.operativeTextConfirmed ||
      decision.amendmentsResolved !== source.amendmentsResolved
    )
      problems.push(`the decision recorded for ${source.id} is not the one its amendment record supports`);
    if (decision.status !== "approved")
      problems.push(`${source.id} is not marked current: ${decision.reasons.join("; ")}`);
  }
  return problems;
}
