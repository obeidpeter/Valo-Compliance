"use client";

import { createContext, useContext, useState, type ReactNode } from "react";
import { Minus, Plus } from "lucide-react";
import { formatCount, formatNaira } from "@/lib/format";
import { PublicLink } from "@/components/public-link";
import { useIdentity } from "./identity-store";
import { sampleDepositKobo, type SamplePayment } from "@/lib/sample-payment";

// The example has no free text, persistence or provider calls. The detailed Word-style
// preview loads only on demand, and uses the same quantity as the first screen.
type Stage = "invoice" | "quotation" | "receipt";
const Example = createContext<{
  cartons: number;
  setCartons: (count: number) => void;
  preview: Stage;
  show: (which: Stage) => void;
  payment: SamplePayment;
  pay: (payment: SamplePayment) => void;
  linked: boolean;
  connect: (linked: boolean) => void;
  previewRequest: number;
  requestPreview: (which: Stage) => void;
} | null>(null);
export function SampleSaleProvider({
  children,
  initial = "invoice",
}: {
  children: ReactNode;
  initial?: Stage;
}) {
  const [cartons, setCartons] = useState(3);
  const [preview, show] = useState<Stage>(initial);
  const [payment, pay] = useState<SamplePayment>("none");
  const [linked, connect] = useState(false);
  const [previewRequest, setPreviewRequest] = useState(0);
  const requestPreview = (which: Stage) => {
    show(which);
    connect(true);
    setPreviewRequest((n) => n + 1);
  };
  return (
    <Example.Provider
      value={{
        cartons,
        setCartons,
        preview,
        show,
        payment,
        pay,
        linked,
        connect,
        previewRequest,
        requestPreview,
      }}
    >
      {children}
    </Example.Provider>
  );
}
export function useSampleSale() {
  const value = useContext(Example);
  if (!value) throw new Error("Sample sale context missing");
  return value;
}
export function useSampleSaleOptional() {
  return useContext(Example);
}

export function InvoiceExampleLink({ className }: { className: string }) {
  const { requestPreview } = useSampleSale();
  return (
    <a
      href="#sample-preview"
      className={className}
      onClick={() => {
        requestPreview("invoice");
      }}
    >
      Try an invoice
    </a>
  );
}

export function SampleSale({
  issuer,
  recipient,
  product,
  unit,
  delivery,
  children,
  initial = "invoice",
}: {
  issuer: string;
  recipient: string;
  product: string;
  unit: number;
  delivery: number;
  children?: ReactNode;
  initial?: "quotation" | "invoice";
}) {
  const { cartons, setCartons, payment, pay: setPayment, show, connect, requestPreview } = useSampleSale();
  const signedIn = useIdentity().status === "signed-in";
  const [stage, setStage] = useState<"invoice" | "quotation" | "receipt">(initial);
  const updateStage = (next: Stage) => {
    setStage(next);
    show(next);
    connect(true);
  };
  const updateCartons = (next: number) => {
    setCartons(next);
    connect(true);
  };
  const updatePayment = (next: SamplePayment) => {
    setPayment(next);
    connect(true);
  };
  const total = cartons * unit + delivery;
  const paid = payment === "deposit" ? sampleDepositKobo : payment === "all" ? total : 0;
  const receipt = stage === "receipt";
  const control = "btn btn-ghost min-h-11 min-w-11 border border-border px-2";
  return (
    <figure
      id="sample-sale"
      className="mx-auto w-full min-w-0 max-w-xl lg:max-w-none"
      data-testid="figure-examples"
    >
      <div className="overflow-hidden rounded-lg border border-border bg-card shadow-[var(--shadow-lg)]">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-4 py-3">
          <span className="eyebrow">Try a sample sale</span>
          <div className="flex flex-wrap gap-1" role="group" aria-label="Example sale">
            {(["quotation", "invoice"] as const).map((id) => (
              <button
                key={id}
                type="button"
                className={"btn btn-sm min-h-11 " + (stage === id ? "btn-primary" : "btn-secondary")}
                aria-pressed={stage === id}
                onClick={() => updateStage(id)}
              >
                {id === "quotation" ? "Quotation" : "Invoice"}
              </button>
            ))}
          </div>
        </div>
        <div className="p-4 sm:p-6">
          <p className="font-display text-3xl">
            {receipt ? "Payment receipt" : stage === "quotation" ? "Quotation" : "Invoice"}
          </p>
          <p className="mt-1 text-sm text-muted-foreground">
            {issuer} <span aria-hidden>→</span>
            <span className="sr-only"> to </span> {recipient}
          </p>
          {!receipt && (
            <>
              <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-y border-border py-3">
                <div className="text-sm">
                  {product}
                  <p className="text-muted-foreground">{formatNaira(unit)} each</p>
                </div>
                <div className="flex items-center gap-3">
                  <button
                    type="button"
                    className={control}
                    disabled={cartons <= 1}
                    aria-label="Remove a carton"
                    onClick={() => updateCartons(cartons - 1)}
                  >
                    <Minus aria-hidden className="size-4" />
                  </button>
                  <span className="tabular-nums">{formatCount(cartons)}</span>
                  <button
                    type="button"
                    className={control}
                    disabled={cartons >= 10}
                    aria-label="Add a carton"
                    onClick={() => updateCartons(cartons + 1)}
                  >
                    <Plus aria-hidden className="size-4" />
                  </button>
                </div>
              </div>
              <p className="flex flex-wrap justify-between gap-2 py-3 text-sm">
                Delivery <span>{formatNaira(delivery)}</span>
              </p>
            </>
          )}
          <div aria-live="polite" aria-atomic="true" className="divide-y divide-border tabular-nums">
            <p className="flex flex-wrap justify-between gap-2 py-3 font-semibold">
              <span>
                <span className="sr-only">
                  {formatCount(cartons)} {cartons === 1 ? "carton" : "cartons"},{" "}
                </span>
                {stage === "quotation" ? "Quoted total" : "Invoice total"}
              </span>{" "}
              <span>{formatNaira(total)}</span>
            </p>
            {stage !== "quotation" && paid > 0 && (
              <>
                <p className="flex flex-wrap justify-between gap-2 py-2 text-sm">
                  Amount received <span>{formatNaira(paid)}</span>
                </p>
                <p className="flex flex-wrap justify-between gap-2 py-2 font-semibold text-primary">
                  Balance due <span>{formatNaira(total - paid)}</span>
                </p>
              </>
            )}
          </div>
          {stage === "invoice" && (
            <label className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-3 text-sm">
              Sample payment
              <select
                className="min-h-11 max-w-full rounded-md border border-input bg-card px-2 text-base"
                value={payment}
                onChange={(e) => {
                  const choice = e.currentTarget.value;
                  if (choice === "none" || choice === "deposit" || choice === "all") updatePayment(choice);
                }}
              >
                <option value="none">Unpaid</option>
                <option value="deposit">{formatNaira(sampleDepositKobo)} deposit</option>
                <option value="all">Paid in full</option>
              </select>
            </label>
          )}
          {(stage !== "invoice" || paid > 0) && (
            <button
              type="button"
              className="btn btn-primary mt-3 w-full"
              onClick={() => {
                if (stage === "quotation") updatePayment("none");
                updateStage(stage === "invoice" ? "receipt" : "invoice");
              }}
            >
              {stage === "quotation"
                ? "Turn into a sample invoice"
                : receipt
                  ? "Back to sample invoice"
                  : "Preview sample receipt"}
            </button>
          )}
        </div>
      </div>
      <figcaption className="mt-3 text-sm leading-relaxed text-muted-foreground">
        Examples with made-up details. No payment is taken.{" "}
        <a
          href="#sample-preview"
          className="font-medium text-primary underline underline-offset-4"
          onClick={() => {
            requestPreview(stage);
          }}
          data-testid="link-hero-sample-preview"
        >
          See the full {stage}
        </a>
      </figcaption>
      <p className="mt-2 text-sm">
        <PublicLink
          className="font-medium text-primary underline underline-offset-4"
          data-testid="link-sales-signin"
          href={signedIn ? "/workspace/sales" : "/sign-in?returnTo=%2Fworkspace%2Fsales"}
        >
          {signedIn ? "Open Sales and contacts" : "Sign in to track your own sales"}
        </PublicLink>
      </p>
      {children}
    </figure>
  );
}
