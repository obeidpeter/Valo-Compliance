import { useContext, useRef, useState } from "react";
import { navigate } from "wouter/use-browser-location";
import { QueryClientContext } from "@tanstack/react-query";
import { Download, FilePlus2, Loader2, Search } from "lucide-react";
import {
  createPremiumManualTemplateDraft,
  getGetWorkspaceQueryKey,
  getListDocumentsQueryKey,
  type OwnedCheckoutDownload,
} from "@workspace/api-client-react";
import { describeError } from "@/lib/describe-error";
import { downloadAuthenticatedFile } from "@/lib/download-file";
import { formatCount } from "@/lib/format";
import { safeInternalHref } from "@/lib/safe-href";
import { basePath } from "@/lib/env";
import { StartTemplateDocument } from "./start-template-document";

function OwnedDownloads({ file, checkout = false }: { file: OwnedCheckoutDownload; checkout?: boolean }) {
  const [pending, setPending] = useState<string | null>(null);
  const [error, setError] = useState<{ url: string; message: string } | null>(null);
  const busy = useRef(false);

  async function download(url: string) {
    if (busy.current) return;
    busy.current = true;
    setError(null);
    setPending(url);
    try {
      const outcome = await downloadAuthenticatedFile(
        basePath + url,
        url === file.pdfDownloadPath ? "valo-template.pdf" : "valo-template.docx",
      );
      if (!outcome.ok) setError({ url, message: outcome.message });
    } finally {
      busy.current = false;
      setPending(null);
    }
  }
  const link = (path: string, label: string, pdf = false) => {
    const url = safeInternalHref(path);
    if (!url || !url.startsWith("/"))
      return <span role="alert">This file link is unavailable. Refresh your purchases.</span>;
    const downloadPath = safeInternalHref(basePath + url);
    if (!downloadPath)
      return <span role="alert">This file link is unavailable. Refresh your purchases.</span>;
    return (
      <a
        href={downloadPath}
        aria-label={checkout ? undefined : label + " for " + file.title}
        data-testid={checkout ? (pdf ? "checkout-download-pdf" : "checkout-download") : undefined}
        aria-busy={pending === url || undefined}
        aria-disabled={!!pending || undefined}
        className={checkout && !pdf ? "btn btn-primary" : "btn btn-secondary"}
        onClick={(e) => {
          e.preventDefault();
          void download(url);
        }}
      >
        <Download className="h-4 w-4" aria-hidden /> {label}
      </a>
    );
  };
  return (
    <>
      {link(
        file.downloadPath,
        file.pdfDownloadPath ? "Download Word template" : "Download original template",
      )}
      {file.pdfDownloadPath && link(file.pdfDownloadPath, "Download PDF", true)}
      {pending && (
        <p role="status" className="w-full text-sm">
          Downloading {file.title}…
        </p>
      )}
      {error && (
        <div className="w-full text-sm">
          <p className="text-destructive" role="alert">
            {error.message}
          </p>
          <button
            type="button"
            className="btn btn-secondary btn-sm mt-2"
            onClick={() => void download(error.url)}
          >
            Retry download<span className="sr-only"> for {file.title}</span>
          </button>
        </div>
      )}
    </>
  );
}

export function EditableCopyButton({
  file,
  size = "default",
}: {
  file: OwnedCheckoutDownload;
  size?: "default" | "sm";
}) {
  const qc = useContext(QueryClientContext);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const prefix = "/api/workspace/manual-premium-templates/";
  const suffix = "/draft";
  const targetEdition =
    file.editableCopyPath?.startsWith(prefix) && file.editableCopyPath.endsWith(suffix)
      ? file.editableCopyPath.slice(prefix.length, -suffix.length)
      : file.edition;
  if (!file.editableCopyPath) return null;

  async function makeCopy() {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      const doc = await createPremiumManualTemplateDraft(targetEdition);
      void qc?.invalidateQueries({ queryKey: getListDocumentsQueryKey() });
      void qc?.invalidateQueries({ queryKey: getGetWorkspaceQueryKey() });
      navigate(`${basePath}/workspace/documents/${encodeURIComponent(doc.id)}`);
    } catch (e) {
      setError(describeError(e).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <button
        type="button"
        className={size === "sm" ? "btn btn-secondary btn-sm" : "btn btn-secondary"}
        disabled={busy}
        onClick={() => void makeCopy()}
        data-testid={"button-make-copy-" + file.edition}
      >
        {busy ? (
          <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
        ) : (
          <FilePlus2 className="h-4 w-4" aria-hidden />
        )}
        {busy ? "Making copy…" : "Make editable copy"}
      </button>
      {error && (
        <p role="alert" className="w-full text-sm text-destructive">
          {error}
        </p>
      )}
    </>
  );
}

export function OwnedChoice({ file }: { file: OwnedCheckoutDownload }) {
  return (
    <li className="rounded-md border border-border bg-card p-5">
      <h3 className="font-display text-2xl">{file.title}</h3>
      <p className="my-3 text-sm font-medium text-primary">Your workspace owns this edition.</p>
      <div className="flex flex-wrap gap-2">
        <OwnedDownloads file={file} key={file.downloadPath} checkout />
        <EditableCopyButton file={file} />
      </div>
    </li>
  );
}

export function MyTemplates({
  editions,
  standalone = false,
}: {
  editions: ReadonlyMap<string, OwnedCheckoutDownload>;
  standalone?: boolean;
}) {
  const [search, setSearch] = useState("");
  const searchInput = useRef<HTMLInputElement>(null);
  const [guidedOnly, setGuidedOnly] = useState(false);
  const query = search.trim().toLowerCase();
  const files = [...editions.values()]
    .filter((file) => (!guidedOnly || !!file.guidedStart) && file.title.toLowerCase().includes(query))
    .sort((a, b) => a.title.localeCompare(b.title, "en-NG") || a.edition.localeCompare(b.edition));
  return (
    <section className="mb-8" aria-labelledby="my-templates">
      {!standalone && (
        <h2 id="my-templates" className="font-display mb-2 scroll-mt-24 text-3xl">
          My templates
        </h2>
      )}
      <p className="mb-4 text-sm text-muted-foreground">
        Download the original files your business owns. Saved drafts open in My documents.
      </p>
      <div className="mb-4 max-w-xl">
        <label className="label" htmlFor="owned-template-search">
          Search by title
        </label>
        <div className="flex items-center gap-2">
          <div className="relative min-w-0 flex-1">
            <Search
              aria-hidden="true"
              className="pointer-events-none absolute top-1/2 left-3.5 h-4 w-4 -translate-y-1/2 text-muted-foreground"
            />
            <input
              ref={searchInput}
              id="owned-template-search"
              type="search"
              autoComplete="off"
              className="field w-full !pl-10 [&::-webkit-search-cancel-button]:hidden"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
            />
          </div>
          {search && (
            <button
              type="button"
              className="btn btn-secondary shrink-0"
              onClick={() => {
                setSearch("");
                searchInput.current?.focus();
              }}
            >
              Clear search
            </button>
          )}
        </div>
      </div>
      {(guidedOnly || [...editions.values()].some((file) => file.guidedStart)) && (
        <label className="mb-4 inline-flex gap-2 items-center text-sm">
          <input type="checkbox" checked={guidedOnly} onChange={(e) => setGuidedOnly(e.target.checked)} />
          Only show templates I can start in Valo
        </label>
      )}
      <p
        role="status"
        className={
          files.length
            ? "mb-3 font-mono text-xs text-muted-foreground"
            : "rounded-md border border-border bg-card p-5 text-sm text-muted-foreground"
        }
      >
        {!editions.size
          ? "Your workspace has no premium templates available to download."
          : !files.length
            ? "No owned editions match your search."
            : `${formatCount(files.length)} ${files.length === 1 ? "edition" : "editions"} available to download.`}
      </p>
      {files.length > 0 && (
        <ul className="grid gap-3 md:grid-cols-2">
          {files.map((file) => (
            <li
              key={file.edition}
              className="flex min-w-0 flex-col justify-between rounded-md border border-border bg-card"
            >
              <div className="p-4 sm:p-5">
                <h3 className="font-display break-words text-2xl leading-tight">{file.title}</h3>
                <p className="mt-1 text-sm text-muted-foreground">
                  {file.guidedStart
                    ? "Guided draft and original file"
                    : file.editableCopyPath
                      ? "Word, PDF and editable workspace copy"
                      : "File download only"}
                </p>
                {(file.downloadVersion ?? file.carried?.version) && (
                  <p className="mt-1.5 font-mono text-xs text-muted-foreground">
                    Edition {file.downloadVersion ?? file.carried?.version}
                  </p>
                )}
              </div>
              <div className="flex flex-wrap items-start gap-2 border-t border-border p-4">
                <OwnedDownloads file={file} key={file.downloadPath} />
                <EditableCopyButton file={file} />
                {file.guidedStart && (
                  <StartTemplateDocument
                    templateId={file.guidedStart.templateId}
                    title={file.title}
                    ownedEdition={file.guidedStart.edition}
                    matchesEdition={file.guidedStart.matchesEdition}
                  />
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
