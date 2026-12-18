import { useMemo, useState } from "react";
import { Loader2 } from "lucide-react";
import { useQueryClient } from "@tanstack/react-query";
import {
  getGetSalesBookQueryKey,
  getGetWorkspaceQueryKey,
  useChangeSalesBook,
  type DocumentStationery,
  type SalesBook,
} from "@workspace/api-client-react";
import { STATIONERY_COLOURS } from "@workspace/valo-core/sales";
import { describeError } from "@/lib/describe-error";
import { useUnsavedNavigation } from "@/lib/use-unsaved-navigation";
import { useAccountEpoch } from "./account-epoch-context";
import { ConfirmDialog } from "./confirm-dialog";
import { BusinessLogoPicker } from "./document-tools";
import { Letterhead, STATIONERY_COLOUR_LABELS, STATIONERY_LAYOUT_LABELS } from "./letterhead";
import { UnsavedNavigationDialog } from "./unsaved-navigation-dialog";

export { STATIONERY_COLOUR_LABELS, STATIONERY_LAYOUT_LABELS };

const COLOURS = Object.keys(STATIONERY_COLOURS) as DocumentStationery["colour"][];
const LAYOUTS: DocumentStationery["layout"][] = ["classic", "band", "letterhead"];

function toDraft(
  stationery: DocumentStationery | null | undefined,
  defaultHeading: string,
): DocumentStationery {
  return {
    layout: stationery?.layout ?? "classic",
    colour: stationery?.colour ?? "forest",
    heading: stationery?.heading ?? defaultHeading,
    address: stationery?.address ?? "",
    phone: stationery?.phone ?? "",
    email: stationery?.email ?? "",
    registrationNumber: stationery?.registrationNumber ?? "",
    taxId: stationery?.taxId ?? "",
    bankInstructions: stationery?.bankInstructions ?? "",
    signatory: stationery?.signatory ?? "",
    logoRgb: stationery?.logoRgb ?? "",
  };
}

/**
 * Standalone workspace-level Letterhead & Business Identity editor.
 * Saves directly to the workspace's reusable stationery defaults without touching compliance profile answers.
 */
export function StationeryEditor({ book, defaultHeading }: { book: SalesBook; defaultHeading: string }) {
  const qc = useQueryClient();
  const current = useAccountEpoch();
  const save = useChangeSalesBook();
  const [draft, setDraft] = useState<DocumentStationery>(() => toDraft(book.stationery, defaultHeading));
  const [reading, setReading] = useState(false);
  const [confirmClear, setConfirmClear] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const savedBaseline = useMemo(
    () => JSON.stringify(toDraft(book.stationery, defaultHeading)),
    [book.stationery, defaultHeading],
  );
  const dirty = JSON.stringify(draft) !== savedBaseline;
  const navigation = useUnsavedNavigation(() => dirty && !save.isPending);

  function patch(changes: Partial<DocumentStationery>) {
    setDraft((prev) => ({ ...prev, ...changes }));
    setMessage("");
    setError("");
  }

  const emptyStationery: DocumentStationery = {
    layout: "classic",
    colour: "forest",
    heading: "",
    address: "",
    phone: "",
    email: "",
    registrationNumber: "",
    taxId: "",
    bankInstructions: "",
    signatory: "",
    logoRgb: "",
  };

  async function persist(stationery: DocumentStationery, confirmation: string) {
    setError("");
    setMessage("");
    try {
      const next = await save.mutateAsync({
        data: {
          operation: "stationery",
          expectedRevision: book.revision,
          stationery,
        },
      });
      if (!current()) return;
      qc.setQueryData(getGetSalesBookQueryKey(), next);
      void qc.invalidateQueries({ queryKey: getGetWorkspaceQueryKey() });
      setDraft(toDraft(next.stationery, defaultHeading));
      setMessage(confirmation);
    } catch (err) {
      if (current()) setError(describeError(err).message);
    }
  }

  const hasSavedDetails = Boolean(
    book.stationery &&
    (book.stationery.heading.trim() ||
      book.stationery.address.trim() ||
      book.stationery.phone?.trim() ||
      book.stationery.email?.trim() ||
      book.stationery.registrationNumber?.trim() ||
      book.stationery.taxId?.trim() ||
      book.stationery.bankInstructions?.trim() ||
      book.stationery.logoRgb),
  );

  return (
    <section
      className="mt-5 grid max-w-2xl gap-5 rounded-md border border-border bg-card p-5 sm:p-6"
      aria-labelledby="workspace-letterhead-heading"
      data-testid="section-workspace-letterhead"
    >
      <div>
        <p className="eyebrow">Business identity &amp; branding</p>
        <h2 id="workspace-letterhead-heading" className="font-display mt-1 text-2xl">
          Letterhead and default bank details
        </h2>
        <p className="mt-2 text-sm text-muted-foreground">
          Saved details prefill new invoices, quotations, receipts, and customer statements automatically.
          Editing your letterhead stays separate from your regulatory profile answers.
        </p>
      </div>

      <div className="rounded-md border border-border bg-background p-4">
        <p className="mb-2 text-xs font-medium text-muted-foreground">Live letterhead preview</p>
        <Letterhead style={draft} />
      </div>

      <div className="grid min-w-0 gap-4 sm:grid-cols-2">
        <label className="min-w-0">
          <span className="label">Layout</span>
          <select
            className="field"
            value={draft.layout}
            onChange={(e) => {
              const layout = LAYOUTS.find((l) => l === e.target.value);
              if (layout) patch({ layout });
            }}
            data-testid="select-letterhead-layout"
          >
            {LAYOUTS.map((l) => (
              <option key={l} value={l}>
                {STATIONERY_LAYOUT_LABELS[l]}
              </option>
            ))}
          </select>
        </label>
        <label className="min-w-0">
          <span className="label">Brand colour</span>
          <select
            className="field"
            value={draft.colour}
            onChange={(e) => {
              const colour = COLOURS.find((c) => c === e.target.value);
              if (colour) patch({ colour });
            }}
            data-testid="select-letterhead-colour"
          >
            {COLOURS.map((c) => (
              <option key={c} value={c}>
                {STATIONERY_COLOUR_LABELS[c]}
              </option>
            ))}
          </select>
        </label>
      </div>

      <label className="min-w-0">
        <span className="label">Business heading</span>
        <input
          className="field"
          value={draft.heading}
          maxLength={160}
          placeholder="Your registered or trading name"
          onChange={(e) => patch({ heading: e.target.value })}
          data-testid="input-letterhead-heading"
        />
      </label>

      <label className="min-w-0">
        <span className="label">Contact line or address</span>
        <input
          className="field"
          value={draft.address}
          maxLength={300}
          placeholder="Street address, city, state"
          onChange={(e) => patch({ address: e.target.value })}
          data-testid="input-letterhead-address"
        />
      </label>

      <div className="grid min-w-0 gap-4 sm:grid-cols-2">
        <label className="min-w-0">
          <span className="label">Phone (optional)</span>
          <input
            className="field"
            value={draft.phone ?? ""}
            maxLength={60}
            placeholder="0803 000 0000"
            onChange={(e) => patch({ phone: e.target.value })}
          />
        </label>
        <label className="min-w-0">
          <span className="label">Email (optional)</span>
          <input
            className="field"
            value={draft.email ?? ""}
            maxLength={160}
            placeholder="billing@yourbusiness.ng"
            onChange={(e) => patch({ email: e.target.value })}
          />
        </label>
        <label className="min-w-0">
          <span className="label">Registration number (RC / BN, optional)</span>
          <input
            className="field"
            value={draft.registrationNumber ?? ""}
            maxLength={80}
            placeholder="RC-000000"
            onChange={(e) => patch({ registrationNumber: e.target.value })}
          />
        </label>
        <label className="min-w-0">
          <span className="label">Tax ID (TIN, optional)</span>
          <input
            className="field"
            value={draft.taxId ?? ""}
            maxLength={80}
            placeholder="00000000-0001"
            onChange={(e) => patch({ taxId: e.target.value })}
          />
        </label>
      </div>

      <label className="min-w-0">
        <span className="label">Default bank payment details (optional)</span>
        <textarea
          className="field min-h-24"
          value={draft.bankInstructions ?? ""}
          maxLength={500}
          placeholder="Bank name, account number and account name for invoices and statements"
          onChange={(e) => patch({ bankInstructions: e.target.value })}
          data-testid="input-letterhead-bank"
        />
      </label>

      <div className="grid gap-2">
        <BusinessLogoPicker
          logoRgb={draft.logoRgb}
          testId="upload-workspace-logo"
          helperText="PNG, JPEG or WebP up to 2 MB. Saved as a compact image for your future documents."
          onReadingChange={setReading}
          onSelect={(logoRgb) => {
            patch({ logoRgb });
            setMessage("Logo prepared. Save your letterhead to apply it to new documents.");
          }}
          onRemove={() => {
            patch({ logoRgb: "" });
            setMessage("Logo removed. Save your letterhead to update future documents.");
          }}
          onError={setError}
        />
      </div>

      <label className="min-w-0">
        <span className="label">Saved sign-off (optional)</span>
        <input
          className="field"
          value={draft.signatory}
          maxLength={160}
          placeholder="Name and role (only added when you choose to include it on a document)"
          onChange={(e) => patch({ signatory: e.target.value })}
        />
      </label>

      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
      {message && (
        <p role="status" className="text-sm text-primary" data-testid="status-letterhead-saved">
          {message}
        </p>
      )}

      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          className="btn btn-primary"
          disabled={reading || save.isPending}
          onClick={() =>
            void persist(draft, "Saved your letterhead and default bank details for future documents.")
          }
          data-testid="button-save-workspace-letterhead"
        >
          {save.isPending && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}
          {save.isPending ? "Saving…" : "Save letterhead"}
        </button>
        {hasSavedDetails && (
          <button
            type="button"
            className="btn btn-ghost"
            disabled={reading || save.isPending}
            onClick={() => setConfirmClear(true)}
          >
            Clear saved letterhead
          </button>
        )}
      </div>
      <ConfirmDialog
        open={confirmClear}
        title="Clear your saved letterhead?"
        keep="Keep letterhead"
        confirm="Clear letterhead"
        destructive
        busy={save.isPending}
        onKeep={() => setConfirmClear(false)}
        onConfirm={() => {
          setConfirmClear(false);
          void persist(emptyStationery, "Cleared saved workspace letterhead defaults.");
        }}
      >
        Your business heading, logo, and default bank details will be removed from future documents. Existing
        saved documents are not changed.
      </ConfirmDialog>
      <UnsavedNavigationDialog
        open={navigation.blocked}
        busy={save.isPending}
        title="Leave unsaved letterhead changes?"
        description="Stay to save your letterhead changes, or leave and discard them."
        onStay={() => navigation.stay()}
        onDiscard={() => navigation.proceed()}
      />
    </section>
  );
}
