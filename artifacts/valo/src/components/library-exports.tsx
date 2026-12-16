import { useEffect, useState } from "react";
import { Link } from "wouter";
import { Download, Share2 } from "lucide-react";
import { useListWorkspaceExports, getListWorkspaceExportsQueryKey } from "@workspace/api-client-react";
import { FILE_FORMAT_NAMES } from "@/lib/file-formats";
import { backgroundJobsPaused } from "@/lib/env";
import { formatDateTime } from "@/lib/format";
import { downloadAuthenticatedFile } from "@/lib/download-file";
import { canUseWebShare, exportFileName, shareExportFile } from "@/lib/share-file";
import { ErrorState, Skel } from "./states";

/** The business library's files (DOC-005): each ready file with the saved version it was made from
 * and the template version its document came from. */
export function LibraryExports() {
  const files = useListWorkspaceExports({ query: { queryKey: getListWorkspaceExportsQueryKey() } });
  const [canShare, setCanShare] = useState(false);
  const [sharingId, setSharingId] = useState<string | null>(null);
  const [downloadingId, setDownloadingId] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  useEffect(() => {
    setCanShare(canUseWebShare());
  }, []);
  return (
    <section className="mt-6" aria-labelledby="library-exports-heading" data-testid="library-exports">
      <div className="mb-4 flex items-center justify-between">
        <h2 id="library-exports-heading" className="eyebrow">
          Files ready to download
        </h2>
        {files.data && <span className="text-sm text-muted-foreground">{files.data.length} ready</span>}
      </div>
      {actionError && (
        <p role="alert" className="mb-3 text-sm text-destructive">
          {actionError}
        </p>
      )}
      {files.isLoading ? (
        <Skel className="h-20" />
      ) : files.isError ? (
        <ErrorState
          title="Your files could not be loaded"
          error={files.error}
          onRetry={() => files.refetch()}
        />
      ) : files.data && files.data.length > 0 ? (
        <ul className="grid gap-3">
          {files.data.map((file) => (
            <li
              key={file.id}
              className="surface flex flex-wrap items-center justify-between gap-3 p-4"
              data-testid={"library-export-" + file.id}
            >
              <div className="min-w-0">
                <Link href={"/workspace/documents/" + file.documentId} className="block truncate font-medium">
                  {file.documentTitle}
                </Link>
                <p className="mt-1 text-xs text-muted-foreground">
                  {file.finished ? "Finished" : "Draft"} {FILE_FORMAT_NAMES[file.format]} · version{" "}
                  {file.revision} · ready {formatDateTime(file.readyAt)}
                </p>
                <p className="mt-1 text-xs text-muted-foreground">
                  {file.template
                    ? file.template.title
                      ? file.template.form
                        ? `Made from the template “${file.template.title}”, version ${file.template.version}`
                        : `Copied from the template “${file.template.title}”, version ${file.template.version}`
                      : `Made from template ${file.template.templateId}, version ${file.template.version}`
                    : file.questions
                      ? `Made from Valo's “${file.questions.title}” questions`
                      : "Not made from a template"}
                </p>
              </div>
              <div className="flex flex-wrap gap-2">
                <a
                  href={file.downloadUrl}
                  className="btn btn-ghost btn-sm"
                  aria-disabled={downloadingId === file.id || undefined}
                  onClick={async (event) => {
                    if (
                      event.metaKey ||
                      event.ctrlKey ||
                      event.shiftKey ||
                      event.altKey ||
                      event.button !== 0
                    )
                      return;
                    event.preventDefault();
                    if (downloadingId === file.id) return;
                    setActionError(null);
                    setDownloadingId(file.id);
                    try {
                      const outcome = await downloadAuthenticatedFile(
                        file.downloadUrl,
                        exportFileName(file.documentTitle, file.format),
                      );
                      if (!outcome.ok) setActionError(outcome.message);
                    } finally {
                      setDownloadingId(null);
                    }
                  }}
                >
                  <Download className="h-4 w-4" aria-hidden="true" />
                  {downloadingId === file.id
                    ? "Downloading…"
                    : `Download the ${FILE_FORMAT_NAMES[file.format]} file`}
                </a>
                {canShare && (
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm"
                    disabled={sharingId === file.id}
                    onClick={async () => {
                      setActionError(null);
                      setSharingId(file.id);
                      try {
                        const outcome = await shareExportFile({
                          title: file.documentTitle,
                          format: file.format,
                          downloadUrl: file.downloadUrl,
                        });
                        if (outcome === "error") {
                          setActionError("Could not share this file on this device. Use Download instead.");
                        }
                      } catch {
                        setActionError("Could not share this file on this device. Use Download instead.");
                      } finally {
                        setSharingId(null);
                      }
                    }}
                  >
                    <Share2 className="h-4 w-4" aria-hidden="true" />
                    {sharingId === file.id ? "Sharing…" : "Share"}
                  </button>
                )}
              </div>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-sm text-muted-foreground">
          {backgroundJobsPaused()
            ? "No files yet. Open a saved document to make a Word file or a PDF from it, or print its preview."
            : "No files yet. Open a document to make a Word file or a PDF from it."}
        </p>
      )}
    </section>
  );
}
