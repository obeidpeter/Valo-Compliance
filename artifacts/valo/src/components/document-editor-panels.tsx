import { Check, Download, Save } from "lucide-react";
import { Notice } from "@/components/states";
import type { SaveState } from "@/components/document-editor-blocks";
import type { MissingFieldItem } from "@/lib/api";
import type { ReusableCustomerChoice, ReusableIssuerSource } from "@/lib/guided-reuse";

/**
 * The document editor's card of the details a document still needs. Each one the editor can take
 * the customer to is a button that asks the editor to go there; with nothing missing, the card says
 * so and asks for the whole document to be read before it is used.
 */
export function StillNeededCard({
  missing,
  onJump,
}: {
  missing: readonly MissingFieldItem[];
  onJump: (selector: string) => void;
}) {
  return (
    <div
      className="scroll-mt-24 rounded-md border border-border bg-card p-5"
      id="still-needed-card"
      data-testid="card-missing"
    >
      <p className="eyebrow">Still needed</p>
      {missing.length ? (
        <ul className="mt-3 grid gap-1.5 text-sm">
          {missing.map((m) => (
            <li key={m.label}>
              {m.selector ? (
                <button
                  type="button"
                  className="flex min-h-10 w-full items-start gap-2 rounded-md py-1.5 text-left transition-colors hover:text-primary hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring sm:min-h-8 sm:py-0.5"
                  onClick={() => onJump(m.selector!)}
                >
                  <span
                    className="mt-[0.45rem] h-1.5 w-1.5 shrink-0 rounded-full bg-[hsl(var(--ochre))]"
                    aria-hidden="true"
                  />
                  {m.label}
                </button>
              ) : (
                <span className="flex items-start gap-2">
                  <span
                    className="mt-[0.45rem] h-1.5 w-1.5 shrink-0 rounded-full bg-[hsl(var(--ochre))]"
                    aria-hidden="true"
                  />
                  {m.label}
                </span>
              )}
            </li>
          ))}
        </ul>
      ) : (
        <p className="mt-3 flex items-center gap-2 text-sm">
          <Check className="h-4 w-4 shrink-0 text-primary" aria-hidden="true" /> Nothing is missing from the
          details Valo checks. Read the whole document before you use it.
        </p>
      )}
      <p className="hint mt-3">
        {missing.length
          ? "Select any item above to jump straight to it. A document saves with details missing; Valo fills nothing in for you."
          : "A document saves with details missing. Valo fills nothing in for you."}
      </p>
    </div>
  );
}

/**
 * What the document editor says when the document was saved in another tab or on another device
 * after it was opened here: the version it is now at, why the customer's last choice did not go
 * through when it did not, and the two ways on. The editor does the saving and the loading, and
 * asks before it discards what was typed here.
 */
export function ConflictNotice({
  conflictRev,
  conflictMessage,
  resolving,
  onKeepMine,
  onLoadTheirs,
}: {
  conflictRev: number | null;
  conflictMessage: string;
  resolving: boolean;
  onKeepMine: () => void;
  onLoadTheirs: () => void;
}) {
  return (
    <Notice
      className="no-print mt-5"
      title={"Changed somewhere else" + (conflictRev ? " — now at version " + conflictRev : "")}
    >
      This document was saved in another tab or on another device after you opened it here. What you typed
      here is still on the screen and has not been lost.
      {conflictMessage && (
        <p role="alert" className="mt-2">
          {conflictMessage}
        </p>
      )}
      <div className="mt-3 flex flex-wrap gap-2">
        <button
          className="btn btn-primary btn-sm"
          disabled={resolving}
          onClick={onKeepMine}
          data-testid="button-keep-mine"
        >
          Save mine as the newest version
        </button>
        <button
          className="btn btn-ghost btn-sm"
          onClick={onLoadTheirs}
          disabled={resolving}
          data-testid="button-load-theirs"
        >
          Discard mine and load the newest
        </button>
      </div>
    </Notice>
  );
}

/**
 * The bar a phone or a narrow window keeps at the foot of the document editor: a switch between
 * editing and the preview that names the side it goes to, the button that applies amounts typed and
 * not applied or, when there are none, saves a change not saved, and the link to the downloads.
 */
export function MobileEditorBar({
  tab,
  onToggleTab,
  finDirty,
  state,
  onApplyFinancial,
  onSave,
  onRetrySave,
  onResolveConflict,
  onFocusTitle,
}: {
  tab: "edit" | "preview";
  onToggleTab: () => void;
  finDirty: boolean;
  state: SaveState;
  onApplyFinancial: () => void;
  onSave: () => void;
  onRetrySave?: () => void;
  onResolveConflict?: () => void;
  onFocusTitle?: () => void;
}) {
  return (
    <div
      className="held-actions sticky bottom-[calc(env(safe-area-inset-bottom)+4.25rem)] z-20 mt-6 flex flex-wrap items-center justify-between gap-2 rounded-md border border-border bg-card px-3 py-2.5 shadow-[var(--shadow-md)] lg:hidden"
      aria-label="Quick document actions"
      data-testid="bar-mobile-editor"
    >
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          className="btn btn-ghost btn-sm"
          onClick={onToggleTab}
          data-testid="button-mobile-toggle-preview"
        >
          {tab === "edit" ? "Preview" : "Back to edit"}
        </button>
        {finDirty ? (
          <button
            type="button"
            className="btn btn-primary btn-sm"
            onClick={onApplyFinancial}
            data-testid="button-mobile-apply-financial"
          >
            Apply totals
          </button>
        ) : state === "error" && onRetrySave ? (
          <button
            type="button"
            className="btn btn-primary btn-sm"
            onClick={onRetrySave}
            data-testid="button-mobile-retry-save"
          >
            Retry save
          </button>
        ) : state === "conflict" && onResolveConflict ? (
          <button
            type="button"
            className="btn btn-primary btn-sm"
            onClick={onResolveConflict}
            data-testid="button-mobile-resolve-conflict"
          >
            Resolve conflict
          </button>
        ) : state === "blocked" && onFocusTitle ? (
          <button
            type="button"
            className="btn btn-primary btn-sm"
            onClick={onFocusTitle}
            data-testid="button-mobile-add-title"
          >
            Add title
          </button>
        ) : state === "dirty" ? (
          <button
            type="button"
            className="btn btn-primary btn-sm"
            onClick={onSave}
            data-testid="button-mobile-save"
          >
            <Save className="h-4 w-4" aria-hidden="true" /> Save
          </button>
        ) : null}
      </div>
      <a href="#private-exports" className="btn btn-ink btn-sm" data-testid="link-mobile-export">
        <Download className="h-4 w-4" aria-hidden="true" /> Download
      </a>
    </div>
  );
}

/** An earlier document whose sender details the reuse bar offers; the bar needs only its id and title. */
type ReuseSource = ReusableIssuerSource<{ id: string; title: string }>;

/**
 * The document editor's bar for filling a form's sender details, or a repeat customer, from earlier
 * documents: a choice of each that the form can take, a button that fills each, and what the last
 * fill did. The editor works out the choices, keeps what is chosen and fills the answers.
 */
export function ReuseDetailsBar({
  sources,
  customers,
  selectedSource,
  selectedCustomer,
  onSelectSource,
  onSelectCustomer,
  onApplyIssuer,
  onApplyCustomer,
  notice,
}: {
  sources: readonly ReuseSource[];
  customers: readonly ReusableCustomerChoice[];
  selectedSource: ReuseSource | null;
  selectedCustomer: ReusableCustomerChoice | null;
  onSelectSource: (documentId: string) => void;
  onSelectCustomer: (key: string) => void;
  onApplyIssuer: () => void;
  onApplyCustomer: () => void;
  notice: string;
}) {
  return (
    <div
      className="mb-6 grid gap-4 rounded-md border border-border bg-secondary/50 p-4"
      data-testid="bar-reuse-issuer"
    >
      <div>
        <p className="text-sm font-medium">Reuse saved details</p>
        <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
          Fill your sender details or a repeat customer from earlier documents without retyping. References,
          dates, and amounts stay untouched.
        </p>
      </div>
      {sources.length > 0 && (
        <div className="flex flex-wrap items-center gap-2">
          <label className="sr-only" htmlFor="select-reuse-issuer">
            Choose a previous document for sender details
          </label>
          <select
            id="select-reuse-issuer"
            className="field min-h-11 min-w-[12rem] flex-1 !py-1.5 text-base sm:!min-h-9 sm:text-sm"
            value={selectedSource?.doc.id ?? ""}
            onChange={(e) => onSelectSource(e.target.value)}
            data-testid="select-reuse-issuer"
          >
            {sources.map((entry) => (
              <option key={entry.doc.id} value={entry.doc.id}>
                {entry.doc.title}
              </option>
            ))}
          </select>
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            onClick={onApplyIssuer}
            data-testid="button-apply-reuse-issuer"
          >
            Fill sender details
          </button>
        </div>
      )}
      {customers.length > 0 && (
        <div className="flex flex-wrap items-center gap-2" data-testid="bar-reuse-customer">
          <label className="sr-only" htmlFor="select-reuse-customer">
            Choose a repeat customer
          </label>
          <select
            id="select-reuse-customer"
            className="field min-h-11 min-w-[12rem] flex-1 !py-1.5 text-base sm:!min-h-9 sm:text-sm"
            value={selectedCustomer?.key ?? ""}
            onChange={(e) => onSelectCustomer(e.target.value)}
            data-testid="select-reuse-customer"
          >
            {customers.map((entry) => (
              <option key={entry.key} value={entry.key}>
                {entry.label}
              </option>
            ))}
          </select>
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            onClick={onApplyCustomer}
            data-testid="button-apply-reuse-customer"
          >
            Fill customer details
          </button>
        </div>
      )}
      {notice && (
        <p role="status" className="text-xs text-primary" data-testid="status-reuse-issuer">
          {notice}
        </p>
      )}
    </div>
  );
}
