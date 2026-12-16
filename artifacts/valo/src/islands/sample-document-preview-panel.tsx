"use client";

import { useMemo } from "react";
import { ArrowRight } from "lucide-react";
import { DocPreview } from "@/components/document-preview";
import { PublicLink as Link } from "@/components/public-link";
import { formatCount, formatNaira } from "@/lib/format";
import { buildPublicSampleDocuments, publicSampleInvoiceData } from "@/lib/sample-documents";
import { signUpFor } from "@/lib/start";
import { useSampleSale } from "./sample-sale";
import { cn } from "@/lib/utils";

export default function SampleDocumentPreviewPanel() {
  const { cartons, setCartons, linked, preview, show, payment } = useSampleSale();
  const samples = useMemo(
    () => buildPublicSampleDocuments(cartons, linked ? payment : undefined),
    [cartons, linked, payment],
  );
  const total = (publicSampleInvoiceData(cartons).tables.items ?? []).reduce(
    (sum, item) => sum + Number(item.quantity) * Number(item.unitPriceKobo),
    0,
  );
  const current = samples.find((item) => item.taskId === preview) ?? samples[0]!;

  return (
    <div className="surface mt-4 p-3 sm:p-7">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <p className="eyebrow">Sample output · Made-up details</p>
          <p className="mt-1 text-sm text-muted-foreground">{current.caption}</p>
        </div>
        <div
          className="inline-flex rounded-full border border-border bg-background p-1"
          role="group"
          aria-label="Sample document types"
        >
          {samples.map((sample) => (
            <button
              key={sample.id}
              type="button"
              aria-pressed={sample.id === current.id}
              className={cn(
                "min-h-11 rounded-full px-3 py-1 text-xs font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring",
                sample.id === current.id
                  ? "bg-foreground text-background"
                  : "text-muted-foreground hover:text-foreground",
              )}
              onClick={() => show(sample.taskId)}
              data-testid={"tab-sample-" + sample.taskId}
            >
              {sample.label}
            </button>
          ))}
        </div>
      </div>

      {(current.taskId === "invoice" || (current.taskId === "quotation" && linked)) && (
        <div className="mt-4 grid items-center gap-x-5 text-sm sm:grid-cols-[auto_1fr_auto]">
          <label htmlFor="sample-cartons">Try changing the number of cartons</label>
          <input
            type="range"
            id="sample-cartons"
            className="h-11 w-full min-w-0 accent-primary"
            min={1}
            max={10}
            value={cartons}
            onChange={(event) => setCartons(event.currentTarget.valueAsNumber)}
          />
          <output htmlFor="sample-cartons" className="font-medium tabular-nums" data-testid="sample-total">
            {formatCount(cartons)} {cartons === 1 ? "carton" : "cartons"} · {formatNaira(total)} with delivery
          </output>
        </div>
      )}
      <div className="mt-5 md:max-h-[30rem] md:overflow-y-auto rounded-2xl border border-border bg-sidebar/40 p-2 sm:p-5">
        <DocPreview title={current.title} content={current.content} revision={1} />
      </div>

      <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
        <p className="text-xs text-muted-foreground">
          Made-up sample for illustration only. Your own documents stay private in your workspace.
        </p>
        <Link
          href={signUpFor(current.taskId)}
          className="btn btn-primary btn-sm"
          data-testid="link-start-from-sample"
        >
          Make your own {current.label.toLowerCase()} <ArrowRight className="h-4 w-4" aria-hidden="true" />
        </Link>
      </div>
    </div>
  );
}
