import { useEffect, useId, useRef, useState } from "react";
import { Check, Circle, Download, Loader2, Printer, RotateCcw, Share2 } from "lucide-react";
import { useQueryClient } from "@tanstack/react-query";
import {
  getListWorkspaceExportsQueryKey,
  useListDocumentExports,
  useCreateDocumentExport,
  useRetryDocumentExport,
} from "@workspace/api-client-react";
import { describeError } from "@/lib/describe-error";
import { downloadAuthenticatedFile } from "@/lib/download-file";
import { backgroundJobsPaused } from "@/lib/env";
import { FILE_FORMAT_NAMES } from "@/lib/file-formats";
import { formatDateTime, formatFileSize } from "@/lib/format";
import { canUseWebShare, exportFileName, shareExportFile } from "@/lib/share-file";
import { ErrorState } from "./states";
import { cn } from "@/lib/utils";

/** Where a file has got to, in the customer's words. */
const STATUS_WORDS = {
  queued: "waiting to be made",
  running: "being made",
  retrying: "being tried again",
  ready: "ready",
  failed: "not made",
} as const;
/** Why a file was not made, where that can be said plainly. Any other reason is given by its reference. */
const FAILURES: Record<string, string> = {
  EXPORT_EXPIRED: "This file has expired. You can make it again from the same saved version.",
  EXPORT_SIZE_LIMIT: "The document is too large to make into a file.",
  WORD_FILE_CHECK_FAILED:
    "This Word file did not pass Valo's check that Word can open it, so it was not kept. You can still make the PDF of the same version.",
  RENDER_OR_STORAGE_UNAVAILABLE: "The file could not be made just now. Try again in a moment.",
  EXPORT_WORKER_INTERRUPTED:
    "File generation was interrupted before it finished. Try again to make this file.",
  EXPORT_VERSION_OR_RETRY_LIMIT:
    "This file reached the automatic retry limit or an older renderer version. Create a fresh file from your current saved version above.",
  DOCUMENT_INCOMPLETE:
    "This saved version is not complete, so its file can only be a marked draft. Give what Still needed lists and save, or make a marked draft.",
};
const TERMINAL_EXPORT_ERRORS = new Set([
  "EXPORT_SIZE_LIMIT",
  "DOCUMENT_INCOMPLETE",
  "WORD_FILE_CHECK_FAILED",
  "EXPORT_VERSION_OR_RETRY_LIMIT",
]);

function ExportButton({
  documentId,
  revisionId,
  format,
  finished = false,
  inProgress = false,
  disabled,
  onCreated,
}: {
  documentId: string;
  revisionId: string;
  format: "docx" | "pdf";
  /** A finished file, without the draft notice, rather than a marked draft. */
  finished?: boolean;
  /** True when a matching file for this saved version is already queued or being made. */
  inProgress?: boolean;
  disabled: boolean;
  onCreated: () => void;
}) {
  const [key, setKey] = useState(() => crypto.randomUUID());
  const create = useCreateDocumentExport({
    request: { headers: { "Idempotency-Key": key } },
    mutation: {
      onSuccess: () => {
        setKey(crypto.randomUUID());
        onCreated();
      },
    },
  });
  const busy = create.isPending || inProgress;
  return (
    <div>
      <button
        className={finished ? "btn btn-primary btn-sm" : "btn btn-ghost btn-sm"}
        disabled={disabled || busy}
        onClick={() =>
          create.mutate({ id: documentId, data: { revisionId, format, acknowledgeDraft: !finished } })
        }
        data-testid={(finished ? "button-finished-" : "button-draft-") + format}
      >
        {busy ? (
          <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
        ) : (
          <Download className="h-4 w-4" aria-hidden="true" />
        )}
        {create.isPending
          ? "Preparing file…"
          : inProgress
            ? `Making ${FILE_FORMAT_NAMES[format]}…`
            : finished
              ? `Make the finished ${FILE_FORMAT_NAMES[format]} file`
              : `Make a ${FILE_FORMAT_NAMES[format]} file`}
      </button>
      {create.isError && (
        <p role="alert" className="mt-2 text-sm text-destructive">
          {describeError(create.error).message}
        </p>
      )}
    </div>
  );
}
export function DocumentExports({
  documentId,
  documentTitle = "Document",
  revisionId,
  revisionNumber,
  disabled,
  missingCount = 0,
  finishedFile = "incomplete",
  finDirty = false,
  onSaveNow,
  onApplyFinancial,
  onPrintPreview,
  onJumpToFinancial,
  onJumpToMissing,
}: {
  documentId: string;
  documentTitle?: string;
  revisionId: string;
  revisionNumber: number;
  disabled: boolean;
  missingCount?: number;
  /** Whether the saved version can be made as a finished file, without the draft notice: complete,
   * still lacking something, or typed by hand, which is always made as a marked draft. */
  finishedFile?: "complete" | "incomplete" | "typed";
  finDirty?: boolean;
  onSaveNow?: () => void;
  onApplyFinancial?: () => void;
  onPrintPreview?: () => void;
  onJumpToFinancial?: () => void;
  onJumpToMissing?: () => void;
}) {
  const checkbox = useId();
  const queryClient = useQueryClient();
  const paused = backgroundJobsPaused();
  const formats = ["docx", "pdf"] as const;
  const [acknowledged, setAcknowledged] = useState(false);
  const [canShare, setCanShare] = useState(false);
  const [sharingId, setSharingId] = useState<string | null>(null);
  const [downloadingId, setDownloadingId] = useState<string | null>(null);
  const [shareNote, setShareNote] = useState("");
  const [downloadError, setDownloadError] = useState<string | null>(null);
  useEffect(() => {
    setCanShare(canUseWebShare());
  }, []);
  const jobs = useListDocumentExports(documentId, {
    query: {
      refetchInterval: (query) =>
        !paused && query.state.data?.some((job) => ["queued", "running", "retrying"].includes(job.status))
          ? 2000
          : false,
      refetchOnWindowFocus: true,
    },
  });
  const readyExportKey = (jobs.data ?? [])
    .filter((job) => job.status === "ready")
    .map((job) => job.id)
    .join(",");
  const prevReadyExportKey = useRef(readyExportKey);
  useEffect(() => {
    if (readyExportKey && readyExportKey !== prevReadyExportKey.current) {
      void queryClient.invalidateQueries({ queryKey: getListWorkspaceExportsQueryKey() });
    }
    prevReadyExportKey.current = readyExportKey;
  }, [queryClient, readyExportKey]);
  const refreshExports = () => {
    void jobs.refetch();
    void queryClient.invalidateQueries({ queryKey: getListWorkspaceExportsQueryKey() });
  };
  const retry = useRetryDocumentExport({
    mutation: {
      onSuccess: () => {
        refreshExports();
      },
    },
  });

  async function shareJob(job: { id: string; format: "docx" | "pdf"; downloadUrl: string }) {
    setSharingId(job.id);
    setShareNote("");
    try {
      const outcome = await shareExportFile({
        title: documentTitle,
        format: job.format,
        downloadUrl: job.downloadUrl,
      });
      if (outcome === "error") {
        setShareNote("Could not open share options on this device. Use Download instead.");
      }
    } catch {
      setShareNote("Could not open share options on this device. Use Download instead.");
    } finally {
      setSharingId(null);
    }
  }

  const printPreview = onPrintPreview && (
    <button
      type="button"
      className={paused ? "btn btn-secondary btn-sm" : "btn btn-ghost btn-sm"}
      disabled={disabled}
      title={disabled ? "Apply and save changes before printing" : undefined}
      onClick={onPrintPreview}
      data-testid="button-print-preview"
    >
      <Printer className="h-4 w-4" aria-hidden="true" /> Print / Save as PDF
    </button>
  );
  const hasRunningJob = (format: "docx" | "pdf", finished: boolean) =>
    !paused &&
    Boolean(
      jobs.data?.some(
        (job) =>
          job.revision === revisionNumber &&
          job.format === format &&
          Boolean(job.finished) === finished &&
          ["queued", "running", "retrying"].includes(job.status),
      ),
    );
  const draftControls = (
    <>
      <label htmlFor={checkbox} className="my-4 flex min-h-11 items-start gap-3 text-sm">
        <input
          id={checkbox}
          type="checkbox"
          checked={acknowledged}
          onChange={(e) => setAcknowledged(e.target.checked)}
          className="mt-1 h-4 w-4 shrink-0"
        />
        I want a draft copy: marked as a draft on every page, with any missing details left as they are.
      </label>
      <p className="mb-3 text-sm">Saved version {revisionNumber}</p>
      <div className="flex flex-wrap gap-3">
        {formats.map((format) => (
          <ExportButton
            key={`${revisionId}-${format}`}
            documentId={documentId}
            revisionId={revisionId}
            format={format}
            inProgress={hasRunningJob(format, false)}
            disabled={disabled || !acknowledged}
            onCreated={refreshExports}
          />
        ))}
        {finishedFile !== "complete" && printPreview}
      </div>
    </>
  );
  const preparation = (
    <>
      <p className="mt-3 text-sm leading-relaxed text-muted-foreground">
        {paused
          ? "Make a Word file or a PDF from your saved version below, or use Print / Save as PDF. "
          : "A Word file and a PDF are made from the same saved version. "}
        A finished file is made once nothing is missing from the details Valo checks; a draft copy says on
        every page that it is a draft. The file is your own document. It is not a Valo template, proof of
        payment or a government tax invoice, and no professional has reviewed it.
      </p>
      <div
        role="group"
        className="mt-4 grid gap-2 rounded-md border border-border bg-secondary/50 p-3 text-xs"
        aria-label="Download readiness"
        data-testid="export-readiness"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="flex items-center gap-2">
            {!disabled ? (
              <Check className="h-3.5 w-3.5 text-primary" aria-hidden="true" />
            ) : (
              <Circle className="h-3.5 w-3.5 text-muted-foreground" aria-hidden="true" />
            )}
            <span>
              {finDirty
                ? "Financial changes need to be applied"
                : disabled
                  ? "Unsaved edits waiting to save"
                  : `Saved version ${revisionNumber} is up to date`}
            </span>
          </span>
          {finDirty && onApplyFinancial ? (
            <button
              type="button"
              className="font-medium text-primary underline underline-offset-4"
              onClick={onApplyFinancial}
              data-testid="button-export-apply-financial"
            >
              Apply totals
            </button>
          ) : !finDirty && disabled && onSaveNow ? (
            <button
              type="button"
              className="font-medium text-primary underline underline-offset-4"
              onClick={onSaveNow}
              data-testid="button-export-save-now"
            >
              Save now
            </button>
          ) : null}
        </div>
        <div className="flex items-center gap-2">
          {finishedFile === "complete" || acknowledged ? (
            <Check className="h-3.5 w-3.5 text-primary" aria-hidden="true" />
          ) : (
            <Circle className="h-3.5 w-3.5 text-muted-foreground" aria-hidden="true" />
          )}
          <span>
            {finishedFile === "complete"
              ? "Ready for a finished file (no draft notice required)"
              : acknowledged
                ? "Draft copy notice confirmed"
                : "Confirm draft copy notice below"}
          </span>
        </div>
      </div>
      <div className="mt-4 grid gap-2" data-testid="finished-file">
        {finishedFile === "complete" ? (
          <>
            <p className="text-sm">
              Nothing is missing from the details Valo checks, so saved version {revisionNumber} can be made
              as a finished file, without the draft notice. Read the whole document before you use it.
            </p>
            <div className="flex flex-wrap gap-3">
              {formats.map((format) => (
                <ExportButton
                  key={`${revisionId}-finished-${format}`}
                  documentId={documentId}
                  revisionId={revisionId}
                  format={format}
                  finished
                  inProgress={hasRunningJob(format, true)}
                  disabled={disabled}
                  onCreated={refreshExports}
                />
              ))}
              {printPreview}
            </div>
          </>
        ) : (
          <p className="text-sm text-muted-foreground" data-testid="text-finished-unavailable">
            {finishedFile === "typed"
              ? "A document typed by hand is made as a draft copy: no questions say what it must hold."
              : "Once nothing is missing from Still needed, you can make the finished file, without the draft notice."}
          </p>
        )}
      </div>
      {finDirty && (
        <div
          role="status"
          className="mt-3 rounded-xl border border-destructive/30 bg-destructive/5 px-3 py-2.5 text-sm text-destructive"
          data-testid="status-export-financial-pending"
        >
          <p>Apply your financial changes before making a file.</p>
          {onJumpToFinancial && (
            <button
              type="button"
              className="mt-1 font-medium underline underline-offset-4"
              onClick={onJumpToFinancial}
            >
              Go to Financial details
            </button>
          )}
        </div>
      )}
      {!finDirty && disabled && (
        <p role="status" className="mt-3 text-sm">
          Save your changes before you make a file or print.
        </p>
      )}
      {missingCount > 0 && (
        <p
          className="mt-3 rounded-xl border border-[hsl(var(--ochre-border))] bg-[hsl(var(--ochre-soft))] px-3 py-2 text-xs leading-relaxed text-[hsl(var(--ochre-foreground))]"
          data-testid="status-export-missing-cue"
        >
          {missingCount === 1
            ? "1 detail is still blank in Still needed."
            : `${missingCount} details are still blank in Still needed.`}{" "}
          {onJumpToMissing && (
            <button
              type="button"
              className="font-medium underline underline-offset-4"
              onClick={onJumpToMissing}
            >
              Review still needed
            </button>
          )}
        </p>
      )}
      {finishedFile === "complete" ? (
        <div className="mt-4 rounded-md border border-border/70 bg-secondary/20 px-4 py-3">
          <p className="text-xs font-medium uppercase tracking-wider text-muted-foreground">
            Optional marked draft copy
          </p>
          {draftControls}
        </div>
      ) : (
        draftControls
      )}
    </>
  );
  return (
    <section
      id="private-exports"
      className="scroll-mt-24 rounded-md border border-border bg-card p-5"
      aria-labelledby="export-heading"
      data-testid="private-exports"
    >
      <h2 id="export-heading" className="font-display text-2xl">
        {paused ? "Download or print this document" : "Download this document"}
      </h2>
      {preparation}
      {jobs.isLoading && (
        <p className="mt-4 text-sm" role="status">
          Loading your files…
        </p>
      )}
      {jobs.isError && (
        <ErrorState
          title="Your files could not be loaded"
          error={jobs.error}
          onRetry={() => jobs.refetch()}
        />
      )}
      {jobs.data?.length === 0 && (
        <p className="mt-4 text-sm text-muted-foreground">No file has been made from this document yet.</p>
      )}
      <ul className="mt-5 divide-y divide-border" aria-live="polite">
        {jobs.data?.map((job) => (
          <li key={job.id} className="flex flex-wrap items-center justify-between gap-3 py-4">
            <div className="min-w-0">
              <p className="text-sm leading-loose font-medium">
                {job.finished ? "Finished" : "Draft"} {FILE_FORMAT_NAMES[job.format]} · version {job.revision}
                {" · "}
                <span
                  className={cn(
                    "pill",
                    job.downloadUrl ? "pill-forest" : job.status === "failed" ? "pill-ochre" : "pill-ink",
                  )}
                >
                  {!paused && ["queued", "running", "retrying"].includes(job.status) && (
                    <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />
                  )}
                  {paused && ["queued", "running", "retrying"].includes(job.status)
                    ? "preparation paused"
                    : job.errorCode === "EXPORT_EXPIRED"
                      ? "expired"
                      : job.status === "ready" && !job.downloadUrl
                        ? "download unavailable"
                        : STATUS_WORDS[job.status]}
                </span>
                {job.revision < revisionNumber && (
                  <>
                    {" "}
                    <span className="pill pill-ink">Earlier version</span>
                  </>
                )}
              </p>
              {(job.size !== null || job.attempts > 1) && (
                <p className="text-xs text-muted-foreground">
                  {[
                    job.size !== null ? formatFileSize(job.size) : "",
                    job.attempts > 1 ? `tried ${job.attempts} times` : "",
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </p>
              )}
              {job.expiresAt && job.downloadUrl && (
                <p className="text-xs text-muted-foreground">
                  You can download it until {formatDateTime(job.expiresAt)}.
                </p>
              )}
              {job.errorCode && (
                <p className="mt-1 break-words text-sm text-destructive">
                  {FAILURES[job.errorCode] ??
                    `The file could not be made. If you write to us about it, quote ${job.errorCode}.`}{" "}
                  Your saved document has not been changed.
                </p>
              )}
            </div>
            {job.downloadUrl && (
              <div className="flex flex-wrap gap-2">
                <a
                  href={job.downloadUrl}
                  className="btn btn-primary btn-sm"
                  aria-busy={downloadingId === job.id || undefined}
                  onClick={(e) => {
                    e.preventDefault();
                    if (downloadingId) return;
                    setDownloadError(null);
                    setDownloadingId(job.id);
                    void downloadAuthenticatedFile(
                      job.downloadUrl!,
                      exportFileName(`${documentTitle}-v${job.revision}`, job.format),
                    ).then((outcome) => {
                      setDownloadingId(null);
                      if (!outcome.ok) setDownloadError(outcome.message);
                    });
                  }}
                >
                  {downloadingId === job.id ? (
                    <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                  ) : (
                    <Download className="h-4 w-4" aria-hidden="true" />
                  )}
                  {downloadingId === job.id
                    ? "Downloading…"
                    : `Download the ${FILE_FORMAT_NAMES[job.format]} file`}
                </a>
                {canShare && (
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm"
                    disabled={sharingId === job.id}
                    onClick={() =>
                      void shareJob({
                        id: job.id,
                        format: job.format,
                        downloadUrl: job.downloadUrl!,
                      })
                    }
                    data-testid="button-share-export"
                  >
                    <Share2 className="h-4 w-4" aria-hidden="true" />
                    {sharingId === job.id ? "Sharing…" : "Share"}
                  </button>
                )}
              </div>
            )}
            {job.status === "failed" && (!job.errorCode || !TERMINAL_EXPORT_ERRORS.has(job.errorCode)) && (
              <button
                className="btn btn-ghost btn-sm"
                disabled={retry.isPending}
                onClick={() => retry.mutate({ id: job.id, data: {} })}
              >
                {retry.isPending && retry.variables?.id === job.id ? (
                  <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                ) : (
                  <RotateCcw className="h-4 w-4" aria-hidden="true" />
                )}
                {retry.isPending && retry.variables?.id === job.id
                  ? "Trying again…"
                  : job.errorCode === "EXPORT_EXPIRED"
                    ? "Make it again"
                    : "Try again"}
              </button>
            )}
          </li>
        ))}
      </ul>
      {downloadError && (
        <p role="alert" className="mt-2 text-sm text-destructive">
          {downloadError}
        </p>
      )}
      {shareNote && (
        <p role="status" className="mt-2 text-xs text-muted-foreground">
          {shareNote}
        </p>
      )}
      {retry.isError && (
        <p role="alert" className="text-sm text-destructive">
          {describeError(retry.error).message}
        </p>
      )}
    </section>
  );
}
