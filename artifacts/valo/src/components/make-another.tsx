import { useMemo, useState } from "react";
import { useLocation } from "wouter";
import { useQueryClient } from "@tanstack/react-query";
import { ArrowRight, CopyPlus, Loader2 } from "lucide-react";
import {
  useCreateDocument,
  useListFormTemplates,
  useSaveDocument,
  useStartFormDocument,
  getGetWorkspaceQueryKey,
  getListDocumentsQueryKey,
  getListFormTemplatesQueryKey,
  type BusinessDocument,
} from "@workspace/api-client-react";
import { describeError } from "@/lib/describe-error";
import {
  availableConversions,
  convertGuidedDocument,
  convertGuidedFormAnswers,
  type ConversionTargetId,
} from "@/lib/document-conversions";
import type { GuidedDataV2 } from "@workspace/valo-core/guided-v2";
import { anotherFormLike, anotherLike, anotherTitle, withoutSignatory } from "@/lib/document-copy";

/**
 * Starts a new document from the saved one in view: the same details, with its reference and its
 * dates left blank for the customer to give. It is a document of its own from then on; the saved
 * one is not changed. `unsaved` holds it back while the editor has changes it has not saved, so the
 * copy is of what the customer last saw saved.
 */
export function MakeAnother({
  saved,
  unsaved,
  onSaveNow,
}: {
  saved: BusinessDocument;
  unsaved: boolean;
  onSaveNow?: () => void;
}) {
  const qc = useQueryClient();
  const [, setLocation] = useLocation();
  const create = useCreateDocument();
  const startForm = useStartFormDocument();
  const saveDoc = useSaveDocument();
  const formTemplates = useListFormTemplates({
    query: { queryKey: getListFormTemplatesQueryKey(), staleTime: 60_000 },
  });
  const pending = create.isPending || startForm.isPending || saveDoc.isPending;
  const [pendingAction, setPendingAction] = useState<"copy" | ConversionTargetId | null>(null);
  const start = useMemo(() => anotherLike(saved.content), [saved.content]);
  // A form document (forms v2) is made like another through its form, with the copied answers.
  const formStart = useMemo(() => anotherFormLike(saved.content), [saved.content]);
  const conversions = useMemo(() => availableConversions(saved.content), [saved.content]);
  // A document whose saved questions cannot be read is not copied; the editor already says why.
  if (!start && !formStart) return null;

  const opened = (made: BusinessDocument) => {
    void qc.invalidateQueries({ queryKey: getListDocumentsQueryKey() });
    void qc.invalidateQueries({ queryKey: getGetWorkspaceQueryKey() });
    setLocation("/workspace/documents/" + made.id);
  };
  function launch(action: "copy" | ConversionTargetId, title: string, content: BusinessDocument["content"]) {
    setPendingAction(action);
    create.mutate(
      { data: { title, content } },
      { onSuccess: opened, onSettled: () => setPendingAction(null) },
    );
  }
  function launchForm(
    action: "copy" | ConversionTargetId,
    title: string,
    formAnswers: GuidedDataV2,
    preserveNotes: boolean,
  ) {
    setPendingAction(action);
    const carriedFormatting = withoutSignatory(saved.content).formatting;
    const carriedNotes = preserveNotes ? saved.content.fields.notes : "";
    startForm.mutate(
      {
        data: {
          templateId: formAnswers.templateId,
          title,
          formAnswers,
          ...(carriedFormatting.stationery ? { stationery: carriedFormatting.stationery } : {}),
        },
      },
      {
        onSuccess: (made) => {
          const needsStyleCarry =
            carriedFormatting.font !== made.content.formatting.font ||
            carriedFormatting.accent !== made.content.formatting.accent ||
            Boolean(carriedNotes && carriedNotes !== made.content.fields.notes);
          if (!needsStyleCarry) {
            setPendingAction(null);
            opened(made);
            return;
          }
          saveDoc.mutate(
            {
              id: made.id,
              data: {
                expectedRevision: made.revision,
                title: made.title,
                content: {
                  ...made.content,
                  formatting: carriedFormatting,
                  fields: carriedNotes
                    ? { ...made.content.fields, notes: carriedNotes }
                    : made.content.fields,
                },
              },
            },
            {
              onSuccess: (styled) => opened(styled),
              onError: () => opened(made),
              onSettled: () => setPendingAction(null),
            },
          );
        },
        onError: () => setPendingAction(null),
      },
    );
  }

  return (
    <section
      id="make-another-card"
      className="surface scroll-mt-24 p-5"
      aria-labelledby="make-another-title"
      data-testid="card-make-another"
    >
      <h2 id="make-another-title" className="eyebrow">
        Make another
      </h2>
      <p className="mt-3 text-sm leading-relaxed text-muted-foreground">
        Start a new document with these details. Its reference and its dates are left blank for you to fill
        in. This one is not changed. Choose a typed sign-off separately for each document.
        {(saved.content.formAnswers?.templateId === "TPL-03" ||
          saved.content.blocks.some((b) => b.id === "valo-guided-v1:TPL-03:form")) &&
          " Enter the payment again for a new receipt."}
      </p>
      <div className="mt-4 grid gap-3">
        <div>
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            disabled={unsaved || pending}
            onClick={() => {
              if (formStart) launchForm("copy", anotherTitle(saved), formStart, true);
              else if (start) launch("copy", anotherTitle(saved), start);
            }}
            data-testid="button-make-another"
          >
            {pendingAction === "copy" && pending ? (
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
            ) : (
              <CopyPlus className="h-4 w-4" aria-hidden="true" />
            )}
            Make another like this
          </button>
        </div>
        {conversions.map((conv) => (
          <div key={conv.targetId} className="grid gap-1 border-t border-border/60 pt-3">
            <div>
              <button
                type="button"
                className="btn btn-primary btn-sm"
                disabled={unsaved || pending}
                onClick={() => {
                  const hasTargetV2 = Boolean(
                    formTemplates.data?.templates.some((t) => t.templateId === conv.targetId),
                  );
                  if (hasTargetV2) {
                    const v2 = convertGuidedFormAnswers(saved.content, conv.targetId);
                    if (v2) {
                      launchForm(conv.targetId, v2.title, v2.formAnswers, false);
                      return;
                    }
                  }
                  const converted = convertGuidedDocument(saved.content, conv.targetId);
                  if (converted) launch(conv.targetId, converted.title, converted.content);
                }}
                data-testid={"button-convert-" + conv.targetId}
              >
                {pendingAction === conv.targetId && pending ? (
                  <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                ) : (
                  <ArrowRight className="h-4 w-4" aria-hidden="true" />
                )}
                {conv.label}
              </button>
            </div>
            <p className="hint !mt-0">{conv.description}</p>
          </div>
        ))}
      </div>
      {unsaved && (
        <p role="status" className="hint flex flex-wrap items-center gap-2">
          <span>Save your changes first.</span>
          {onSaveNow && (
            <button
              type="button"
              className="font-medium text-primary underline underline-offset-4"
              onClick={onSaveNow}
              data-testid="button-make-another-save-now"
            >
              Save now
            </button>
          )}
        </p>
      )}
      {(create.isError || startForm.isError) && (
        <p role="alert" className="mt-3 text-sm text-destructive">
          {describeError(create.error ?? startForm.error).message}
        </p>
      )}
    </section>
  );
}
