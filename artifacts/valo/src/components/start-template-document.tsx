import { ClipboardList } from "lucide-react";
import { GUIDED_TEMPLATE_IDS, type GuidedTemplateId } from "@workspace/valo-core/guided";
import { GUIDED_SPECS_V1 } from "@workspace/valo-core/guided-specs";
import { describeError } from "@/lib/describe-error";
import { basePath } from "@/lib/env";
import { useStartGuided } from "@/hooks/use-start-guided";

/**
 * The document a template's page can start with its questions, if any: by the template's own ID for a
 * reviewed release, or by its registered title for a staff-library edition, which is filed under it.
 */
export function guidedTemplateFor(templateId: string, title: string): GuidedTemplateId | null {
  const byId = GUIDED_TEMPLATE_IDS.find((id) => id === templateId);
  if (byId) return byId;
  const named = title.trim().toLowerCase();
  return GUIDED_TEMPLATE_IDS.find((id) => GUIDED_SPECS_V1[id].title.toLowerCase() === named) ?? null;
}

/**
 * On a template's page, for a signed-in reader who may use it, the button that starts its document as
 * the New document page would: as its form when its wording is released for one, else with its
 * questions, and a line that says which. The document opens in the workspace, which is the browser
 * app: a full load (decision 0011).
 */
export function StartTemplateDocument({
  templateId,
  title,
  ownedEdition,
  matchesEdition,
  checkingWording = false,
}: {
  templateId: string;
  title: string;
  ownedEdition?: string;
  matchesEdition?: boolean | undefined;
  checkingWording?: boolean;
}) {
  const id = guidedTemplateFor(templateId, title);
  const { start, starting, pending, formTemplates, error } = useStartGuided(
    (doc) => window.location.assign(`${basePath}/workspace/documents/${encodeURIComponent(doc.id)}`),
    ownedEdition,
  );
  if (!id) return null;
  const ownWording = formTemplates.data?.templates.some((t) => t.templateId === id) ?? false;
  return (
    <div className="grid gap-2">
      <button
        type="button"
        className="btn btn-primary w-full"
        disabled={pending || checkingWording}
        onClick={() => start(id)}
        aria-label={ownedEdition ? `Start a document with ${title}` : undefined}
        data-testid={ownedEdition ? "start-owned-document" : "button-answer-questions"}
      >
        <ClipboardList className="h-4 w-4" aria-hidden />
        {starting === id && pending
          ? "Starting your document…"
          : ownedEdition
            ? "Start a document"
            : "Answer its questions"}
      </button>
      {ownedEdition ? (
        <p className="text-sm text-muted-foreground">
          {checkingWording ? (
            "Checking which wording the draft can use…"
          ) : (
            <>
              Answer questions to create a new private draft.{" "}
              {matchesEdition === true
                ? "The form matches this edition and fills its wording from your answers."
                : matchesEdition === false
                  ? "This edition has no matching form. Valo creates a separate draft from your answers. Download the file for the exact wording."
                  : "If this edition cannot be filled directly, Valo builds a separate draft from your answers. Download the file for the exact wording."}
            </>
          )}
        </p>
      ) : (
        <p className="text-sm text-muted-foreground" data-testid="text-start-hint">
          {ownWording
            ? "The document uses this template's own wording, filled in from your answers."
            : "Valo sets the document out from your answers."}
        </p>
      )}
      {error && (
        <p role="alert" className="text-sm text-destructive" data-testid="text-start-error">
          {describeError(error).message}
        </p>
      )}
    </div>
  );
}
