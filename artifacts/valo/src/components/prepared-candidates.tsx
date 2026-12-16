import { useState } from "react";
import type { StaffPreparedCandidate } from "@workspace/api-client-react";
import { formatDay } from "@/lib/format";

const STATES: Record<Exclude<StaffPreparedCandidate["state"], "saved">, string> = {
  awaiting_reviews: "Awaiting its two reviews",
  expired: "Review date passed; prepare it again",
  version_taken: "Another candidate was saved under this version number; prepare it again",
};

/**
 * Templates, guides and requirements-check rules prepared for their two AI reviews (decisions 0014
 * and 0017; docs/architecture/reviewed-route.md, part 3). Until the reviews are checked, a candidate
 * is a private file, not a released version, so it has no publication record to open or version to
 * hold. The reference is what an operator passes to the review planning command.
 */
export function PreparedCandidates({ candidates }: { candidates: StaffPreparedCandidate[] }) {
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [copyStatus, setCopyStatus] = useState("");
  async function copyFlag(artifactId: string, flag: string) {
    try {
      await navigator.clipboard.writeText(flag);
      setCopiedId(artifactId);
      setCopyStatus(`Copied candidate flag for ${artifactId}.`);
    } catch {
      setCopiedId(null);
      setCopyStatus("Could not copy automatically. Select and copy the flag text instead.");
    }
  }
  return (
    <section className="mt-8" aria-labelledby="prepared-candidates-title" data-testid="prepared-candidates">
      <h2 id="prepared-candidates-title" className="font-display text-2xl">
        Templates, guides and rules awaiting their reviews
      </h2>
      <p className="mt-1 max-w-2xl text-sm text-muted-foreground">
        A prepared template, guide or requirements-check rule stays a private file until its two AI reviews
        are checked, and is released as a version only then. Most recent 100.
      </p>
      <p className="sr-only" role="status" aria-live="polite">
        {copyStatus}
      </p>
      {candidates.length === 0 ? (
        <p className="mt-3 text-sm">No prepared templates, guides or rules.</p>
      ) : (
        <ul className="mt-3 divide-y">
          {candidates.map((c) => {
            const flag = `--candidate=${c.artifactId}:${c.artifactHash}`;
            return (
              <li key={c.artifactId} className="py-3">
                <p className="font-medium">
                  {c.templateId} · version {c.version}
                </p>
                <p className="text-sm text-muted-foreground">
                  {c.state === "saved" ? `Saved as a ${c.savedStatus ?? "content"} version` : STATES[c.state]}
                  {` · Prepared ${formatDay(c.preparedAt)} · Review by ${formatDay(c.reviewBy)}`}
                </p>
                <div className="mt-1.5 flex flex-wrap items-center gap-2">
                  <p className="break-all font-mono text-xs">{flag}</p>
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm"
                    onClick={() => void copyFlag(c.artifactId, flag)}
                    aria-label={`Copy candidate flag for ${c.templateId} version ${c.version}`}
                  >
                    {copiedId === c.artifactId ? "Copied flag" : "Copy flag"}
                  </button>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
