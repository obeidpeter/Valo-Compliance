import { useRef, useState } from "react";
import { Download, Search } from "lucide-react";
import type { OwnedCheckoutDownload } from "@workspace/api-client-react";
import { downloadAuthenticatedFile } from "@/lib/download-file";
import { formatCount } from "@/lib/format";
import { basePath } from "@/lib/env";
import { StartTemplateDocument } from "./start-template-document";

export function OwnedChoice({ file }: { file: OwnedCheckoutDownload }) {
  const [downloadError, setDownloadError] = useState<string | null>(null);
  function triggerDownload(url: string, fallback: string) {
    setDownloadError(null);
    void downloadAuthenticatedFile(url, fallback).then((outcome) => {
      if (!outcome.ok) setDownloadError(outcome.message);
    });
  }
  return (
    <li className="rounded-md border border-border bg-card p-5">
      <h3 className="font-display text-2xl">{file.title}</h3>
      <p className="my-3 text-sm font-medium text-primary">Your workspace owns this edition.</p>
      <div className="flex flex-wrap gap-2">
        <a
          href={basePath + file.downloadPath}
          className="btn btn-primary"
          data-testid="checkout-download"
          onClick={(e) => {
            e.preventDefault();
            triggerDownload(basePath + file.downloadPath, "valo-template.docx");
          }}
        >
          <Download className="h-4 w-4" aria-hidden />{" "}
          {file.pdfDownloadPath ? "Download Word template" : "Download original template"}
        </a>
        {file.pdfDownloadPath && (
          <a
            href={basePath + file.pdfDownloadPath}
            className="btn btn-secondary"
            data-testid="checkout-download-pdf"
            onClick={(e) => {
              e.preventDefault();
              triggerDownload(basePath + file.pdfDownloadPath!, "valo-template.pdf");
            }}
          >
            <Download className="h-4 w-4" aria-hidden /> Download PDF
          </a>
        )}
      </div>
      {downloadError && (
        <p role="alert" className="mt-3 text-sm text-destructive">
          {downloadError}
        </p>
      )}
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
  const [downloadError, setDownloadError] = useState<string | null>(null);
  const searchInput = useRef<HTMLInputElement>(null);
  function triggerTemplateDownload(url: string, fallback: string) {
    setDownloadError(null);
    void downloadAuthenticatedFile(url, fallback).then((outcome) => {
      if (!outcome.ok) setDownloadError(outcome.message);
    });
  }
  const query = search.trim().toLowerCase();
  const files = [...editions.values()]
    .filter((file) => file.title.toLowerCase().includes(query))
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
      {downloadError && (
        <p role="alert" className="mb-3 text-sm text-destructive">
          {downloadError}
        </p>
      )}
      {files.length > 0 && (
        <ul className="grid gap-3 md:grid-cols-2">
          {files.map((file) => (
            <li
              key={file.edition}
              className="flex min-w-0 flex-col justify-between rounded-md border border-border bg-card"
            >
              <div className="p-4 sm:p-5">
                <h3 className="font-display break-words text-2xl leading-tight">{file.title}</h3>
                {(file.downloadVersion ?? file.carried?.version) && (
                  <p className="mt-1.5 font-mono text-xs text-muted-foreground">
                    Edition {file.downloadVersion ?? file.carried?.version}
                  </p>
                )}
              </div>
              <div className="flex flex-wrap items-start gap-2 border-t border-border p-4">
                <a
                  href={basePath + file.downloadPath}
                  aria-label={`Download ${file.pdfDownloadPath ? "Word template" : "original template"} for ${file.title}`}
                  className="btn btn-secondary shrink-0"
                  onClick={(e) => {
                    e.preventDefault();
                    triggerTemplateDownload(basePath + file.downloadPath, "valo-template.docx");
                  }}
                >
                  <Download className="h-4 w-4" aria-hidden />{" "}
                  {file.pdfDownloadPath ? "Download Word template" : "Download original template"}
                </a>
                {file.pdfDownloadPath && (
                  <a
                    href={basePath + file.pdfDownloadPath}
                    aria-label={`Download PDF for ${file.title}`}
                    className="btn btn-secondary shrink-0"
                    onClick={(e) => {
                      e.preventDefault();
                      triggerTemplateDownload(basePath + file.pdfDownloadPath!, "valo-template.pdf");
                    }}
                  >
                    <Download className="h-4 w-4" aria-hidden /> Download PDF
                  </a>
                )}
                {file.guidedStart && (
                  <StartTemplateDocument
                    templateId={file.guidedStart.templateId}
                    title={file.title}
                    ownedEdition={file.guidedStart.edition}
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
