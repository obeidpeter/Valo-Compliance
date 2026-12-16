import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useLocation } from "wouter";
import { useQueryClient } from "@tanstack/react-query";
import {
  ArrowRight,
  ArrowRightLeft,
  CopyPlus,
  Download,
  Eye,
  EyeOff,
  FilePlus2,
  FileText,
  Loader2,
  Search,
  X,
} from "lucide-react";
import {
  useCreateDocument,
  useStartFormDocument,
  useListDocuments,
  useListWorkspaceExports,
  getGetWorkspaceQueryKey,
  getListDocumentsQueryKey,
  getListWorkspaceExportsQueryKey,
  type BusinessDocument,
} from "@workspace/api-client-react";
import { EmptyState, ErrorState, Skel } from "@/components/states";
import { editionMark, useDocumentEditions } from "@/components/document-edition";
import { describeError, missingFields } from "@/lib/api";
import { exportFileName } from "@/lib/share-file";
import { downloadAuthenticatedFile } from "@/lib/download-file";
import { anotherFormLike, anotherLike, anotherTitle } from "@/lib/document-copy";
import {
  availableConversions,
  convertGuidedDocument,
  type ConversionTargetId,
} from "@/lib/document-conversions";
import {
  documentContextSubtitle,
  documentKindLabel,
  documentKindOptions,
  filterDocuments,
  listMissingCount,
  readHiddenDocumentIds,
  writeHiddenDocumentIds,
  type DocumentStatusFilter,
} from "@/lib/document-list-helpers";
import { FILE_FORMAT_NAMES } from "@/lib/file-formats";
import { formatDateTime } from "@/lib/format";
import { cn } from "@/lib/utils";

/**
 * The workspace's documents, most recently saved first: each opens its editor. `limit` shows only
 * the first few, as the home screen does; the documents screen shows them all. With none, it leads
 * to the page where a document starts.
 */
export function DocumentList({
  enabled,
  limit,
  searchable = false,
  quickActions = searchable,
}: {
  /** Whether the workspace is known, so the list may be read. */
  enabled: boolean;
  limit?: number;
  /** Show a title search box when the workspace has more than one saved document. */
  searchable?: boolean;
  /** Show quick actions (Download, Make another, conversions) under each document row. */
  quickActions?: boolean;
}) {
  const qc = useQueryClient();
  const [, setLocation] = useLocation();
  const docs = useListDocuments({ query: { enabled, queryKey: getListDocumentsQueryKey() } });
  // Documents whose template edition was replaced or withdrawn (docs/architecture/editions.md).
  const editions = useDocumentEditions(enabled);
  const exportsList = useListWorkspaceExports({
    query: { enabled: enabled && searchable, queryKey: getListWorkspaceExportsQueryKey() },
  });
  const createCopy = useCreateDocument();
  // A form document (forms v2) is made like another through its form, with the copied answers.
  const startFormCopy = useStartFormDocument();
  const copying = createCopy.isPending || startFormCopy.isPending;
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [downloadError, setDownloadError] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [status, setStatus] = useState<DocumentStatusFilter>("all");
  const [kindFilter, setKindFilter] = useState("all");
  const [hiddenIds, setHiddenIds] = useState<Set<string>>(() => new Set());
  const [lastHidden, setLastHidden] = useState<{ id: string; title: string } | null>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (searchable) setHiddenIds(readHiddenDocumentIds());
  }, [searchable]);
  const all = useMemo(() => docs.data ?? [], [docs.data]);
  const docMetaById = useMemo(() => {
    const map = new Map<
      string,
      {
        miss: number;
        kind: string;
        subtitle: string | null;
        canCopy: boolean;
        conversions: ReturnType<typeof availableConversions>;
      }
    >();
    for (const d of all) {
      map.set(d.id, {
        miss: listMissingCount(d.content),
        kind: documentKindLabel(d),
        subtitle: documentContextSubtitle(d),
        canCopy:
          (searchable || quickActions) && Boolean(anotherLike(d.content) ?? anotherFormLike(d.content)),
        conversions: searchable || quickActions ? availableConversions(d.content) : [],
      });
    }
    return map;
  }, [all, quickActions, searchable]);
  const kindOptions = useMemo(() => (searchable ? documentKindOptions(all) : []), [all, searchable]);
  const hiddenCount = useMemo(
    () => (searchable ? all.filter((d) => hiddenIds.has(d.id)).length : 0),
    [all, hiddenIds, searchable],
  );
  const readyExportByDoc = useMemo(() => {
    const revById = new Map(all.map((doc) => [doc.id, doc.revision]));
    const map = new Map<string, NonNullable<typeof exportsList.data>[number]>();
    for (const file of exportsList.data ?? []) {
      const currentRev = revById.get(file.documentId);
      if (currentRev === undefined || file.revision !== currentRev) continue;
      if (!map.has(file.documentId)) map.set(file.documentId, file);
    }
    return map;
  }, [all, exportsList.data]);
  const trimmed = query.trim();
  const shown = useMemo(() => {
    const filtered = searchable ? filterDocuments(all, query, status, hiddenIds, kindFilter) : all;
    return filtered.slice(0, limit);
  }, [all, hiddenIds, kindFilter, limit, query, searchable, status]);
  const showSearch = searchable && (all.length > 1 || hiddenCount > 0);
  useEffect(() => {
    if (!showSearch) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "/" || event.ctrlKey || event.metaKey || event.altKey) return;
      const target = event.target as HTMLElement | null;
      if (target && /INPUT|TEXTAREA|SELECT/.test(target.tagName)) return;
      event.preventDefault();
      searchInputRef.current?.focus();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [showSearch]);
  const hasFilter = Boolean(trimmed || status !== "all" || kindFilter !== "all");
  const STATUS_FILTERS: { id: DocumentStatusFilter; label: string }[] = [
    { id: "all", label: "All" },
    { id: "incomplete", label: "Needs details" },
    { id: "complete", label: "Complete" },
    ...(hiddenCount > 0 || status === "hidden"
      ? [{ id: "hidden" as const, label: `Hidden (${hiddenCount})` }]
      : []),
  ];

  function toggleHidden(docId: string, docTitle?: string) {
    setHiddenIds((prev) => {
      const next = new Set(prev);
      if (next.has(docId)) {
        next.delete(docId);
        setLastHidden((cur) => (cur?.id === docId ? null : cur));
      } else {
        next.add(docId);
        if (docTitle) setLastHidden({ id: docId, title: docTitle });
      }
      writeHiddenDocumentIds(next);
      return next;
    });
  }

  const opened = {
    onSuccess: (made: BusinessDocument) => {
      void qc.invalidateQueries({ queryKey: getListDocumentsQueryKey() });
      void qc.invalidateQueries({ queryKey: getGetWorkspaceQueryKey() });
      setLocation("/workspace/documents/" + made.id);
    },
    onSettled: () => setBusyAction(null),
  };

  function makeAnotherFromList(d: BusinessDocument) {
    if (copying) return;
    const formStart = anotherFormLike(d.content);
    const start = anotherLike(d.content);
    if (formStart) {
      setBusyAction("copy:" + d.id);
      startFormCopy.mutate(
        { data: { templateId: formStart.templateId, title: anotherTitle(d), formAnswers: formStart } },
        opened,
      );
    } else if (start) {
      setBusyAction("copy:" + d.id);
      createCopy.mutate({ data: { title: anotherTitle(d), content: start } }, opened);
    }
  }

  function convertFromList(d: BusinessDocument, targetId: ConversionTargetId) {
    const converted = convertGuidedDocument(d.content, targetId);
    if (!converted || copying) return;
    setBusyAction(`convert:${d.id}:${targetId}`);
    createCopy.mutate({ data: converted }, opened);
  }
  return (
    <>
      {docs.isLoading ? (
        <div className="grid gap-3">
          {[0, 1].map((i) => (
            <Skel key={i} className="h-24" />
          ))}
        </div>
      ) : docs.isError ? (
        <ErrorState error={docs.error} onRetry={() => docs.refetch()} />
      ) : all.length > 0 ? (
        <>
          {showSearch && (
            <div className="mb-4 flex flex-wrap items-center gap-3">
              <div className="relative min-w-0 flex-1 sm:max-w-sm">
                <Search
                  className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground"
                  aria-hidden="true"
                />
                <input
                  ref={searchInputRef}
                  type="search"
                  className="field !pl-10"
                  aria-label="Search your documents by title, recipient, or reference"
                  aria-keyshortcuts="/"
                  placeholder="Search title, recipient, or ref (press /)"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  data-testid="input-document-search"
                />
              </div>
              <div
                role="group"
                aria-label="Filter documents by completeness"
                className="inline-flex flex-wrap gap-1 rounded-2xl border border-input bg-card p-1"
              >
                {STATUS_FILTERS.map((f) => (
                  <button
                    key={f.id}
                    type="button"
                    aria-pressed={status === f.id}
                    onClick={() => setStatus(f.id)}
                    className={cn(
                      "min-h-9 rounded-full px-3 py-1.5 text-xs font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring",
                      status === f.id
                        ? "bg-foreground text-background"
                        : "text-muted-foreground hover:text-foreground",
                    )}
                    data-testid={"filter-documents-" + f.id}
                  >
                    {f.label}
                  </button>
                ))}
              </div>
              {hasFilter && (
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  onClick={() => {
                    setQuery("");
                    setStatus("all");
                    setKindFilter("all");
                  }}
                  data-testid="button-clear-document-search"
                >
                  <X className="h-4 w-4" aria-hidden="true" /> Clear
                </button>
              )}
            </div>
          )}
          {showSearch && kindOptions.length > 1 && (
            <div
              className="mb-4 flex flex-wrap items-center gap-1.5"
              role="group"
              aria-label="Filter documents by type"
              data-testid="bar-document-kinds"
            >
              {["all", ...kindOptions].map((k) => {
                const active = kindFilter === k;
                return (
                  <button
                    key={k}
                    type="button"
                    aria-pressed={active}
                    onClick={() => setKindFilter(k)}
                    className={cn(
                      "rounded-full border px-3 py-1 text-xs font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring",
                      active
                        ? "border-foreground bg-foreground text-background"
                        : "border-border bg-card text-muted-foreground hover:text-foreground",
                    )}
                    data-testid={
                      "filter-doc-kind-" + (k === "all" ? "all" : k.toLowerCase().replace(/\s+/g, "-"))
                    }
                  >
                    {k === "all" ? "All types" : k}
                  </button>
                );
              })}
            </div>
          )}
          {status === "hidden" && (
            <p className="mb-4 text-xs text-muted-foreground" role="status">
              Hidden documents stay saved in your workspace; hiding only declutters this browser view.
            </p>
          )}
          {(createCopy.isError || startFormCopy.isError) && (
            <p role="alert" className="mb-4 text-sm text-destructive" data-testid="alert-copy">
              {describeError(createCopy.error ?? startFormCopy.error).message}
            </p>
          )}
          {downloadError && (
            <p role="alert" className="mb-4 text-sm text-destructive">
              {downloadError}
            </p>
          )}
          {lastHidden && (
            <div
              role="status"
              className="mb-4 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border bg-secondary/50 px-4 py-2.5 text-sm"
              data-testid="status-document-hidden"
            >
              <span>
                Hidden &ldquo;{lastHidden.title}&rdquo; in this browser only. Your saved document was not
                deleted.
              </span>
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={() => toggleHidden(lastHidden.id)}
                data-testid="button-undo-hide"
              >
                Undo
              </button>
            </div>
          )}
          {shown.length > 0 ? (
            <ul className="grid divide-y divide-border rounded-md border border-border bg-card">
              {shown.map((d) => {
                const meta = docMetaById.get(d.id);
                const miss = meta ? meta.miss : missingFields(d.content).length;
                const kind = meta ? meta.kind : documentKindLabel(d);
                const subtitle = meta ? meta.subtitle : documentContextSubtitle(d);
                const readyExport = readyExportByDoc.get(d.id);
                const canCopy = meta
                  ? meta.canCopy
                  : searchable && Boolean(anotherLike(d.content) ?? anotherFormLike(d.content));
                const conversions = meta
                  ? meta.conversions
                  : searchable
                    ? availableConversions(d.content)
                    : [];
                const isHidden = hiddenIds.has(d.id);
                return (
                  <li key={d.id} className="min-w-0 first:rounded-t-md last:rounded-b-md">
                    <Link
                      href={"/workspace/documents/" + d.id}
                      className="group flex items-center gap-3 rounded-md p-4 transition-colors hover:bg-secondary/60 sm:gap-5 sm:p-5"
                      data-testid={"link-doc-" + d.id}
                    >
                      <span className="grid h-10 w-10 shrink-0 place-items-center rounded-md bg-accent text-primary">
                        <FileText className="h-5 w-5" aria-hidden="true" />
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="font-display block truncate text-xl leading-snug">{d.title}</span>
                        {subtitle && (
                          <span
                            className="mt-0.5 block truncate text-xs text-foreground/75"
                            data-testid={"text-doc-subtitle-" + d.id}
                          >
                            {subtitle}
                          </span>
                        )}
                        <span className="mt-1 flex flex-wrap gap-x-3 gap-y-1 text-xs text-muted-foreground">
                          <span>{kind}</span>
                          <span>Draft</span>
                          <span>Version {d.revision}</span>
                          <span>Saved {formatDateTime(d.updatedAt)}</span>
                          {editions.has(d.id) && (
                            <span
                              className="font-medium text-foreground"
                              data-testid={"text-doc-edition-" + d.id}
                            >
                              {editionMark(editions.get(d.id)!)}
                            </span>
                          )}
                        </span>
                        {miss > 0 && (
                          <span className="pill pill-ochre mt-2 inline-flex sm:hidden">
                            {miss === 1 ? "1 detail missing" : `${miss} details missing`}
                          </span>
                        )}
                      </span>
                      {miss > 0 && (
                        <span className="pill pill-ochre hidden shrink-0 sm:inline-flex">
                          {miss === 1 ? "1 detail missing" : `${miss} details missing`}
                        </span>
                      )}
                      <ArrowRight
                        className="h-4 w-4 shrink-0 text-muted-foreground transition-transform group-hover:translate-x-0.5"
                        aria-hidden="true"
                      />
                    </Link>
                    {quickActions && (readyExport || canCopy || conversions.length > 0 || searchable) && (
                      <div className="flex flex-wrap items-center gap-2 border-t border-border/70 bg-sidebar/30 px-5 py-2.5 text-xs">
                        {readyExport && (
                          <a
                            href={readyExport.downloadUrl}
                            className="btn btn-ghost btn-sm !px-3 text-xs"
                            data-testid={"link-quick-download-" + d.id}
                            onClick={(e) => {
                              e.preventDefault();
                              setDownloadError(null);
                              void downloadAuthenticatedFile(
                                readyExport.downloadUrl,
                                exportFileName(d.title, readyExport.format),
                              ).then((outcome) => {
                                if (!outcome.ok) setDownloadError(outcome.message);
                              });
                            }}
                          >
                            <Download className="h-3.5 w-3.5" aria-hidden="true" />
                            Download {FILE_FORMAT_NAMES[readyExport.format]} (v{readyExport.revision})
                          </a>
                        )}
                        {canCopy && (
                          <button
                            type="button"
                            className="btn btn-ghost btn-sm !px-3 text-xs"
                            disabled={copying}
                            onClick={() => makeAnotherFromList(d)}
                            data-testid={"button-quick-copy-" + d.id}
                          >
                            {busyAction === "copy:" + d.id ? (
                              <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                            ) : (
                              <CopyPlus className="h-3.5 w-3.5" aria-hidden="true" />
                            )}
                            Make another
                          </button>
                        )}
                        {conversions.map((opt) => (
                          <button
                            key={opt.targetId}
                            type="button"
                            className="btn btn-ghost btn-sm !px-3 text-xs"
                            disabled={copying}
                            onClick={() => convertFromList(d, opt.targetId)}
                            data-testid={`button-quick-convert-${d.id}-${opt.targetId}`}
                          >
                            {busyAction === `convert:${d.id}:${opt.targetId}` ? (
                              <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                            ) : (
                              <ArrowRightLeft className="h-3.5 w-3.5" aria-hidden="true" />
                            )}
                            {opt.label}
                          </button>
                        ))}
                        {searchable && (
                          <button
                            type="button"
                            className="btn btn-ghost btn-sm ml-auto !px-3 text-xs text-muted-foreground"
                            onClick={() => toggleHidden(d.id, d.title)}
                            data-testid={"button-toggle-hide-" + d.id}
                          >
                            {isHidden ? (
                              <>
                                <Eye className="h-3.5 w-3.5" aria-hidden="true" /> Show in list
                              </>
                            ) : (
                              <>
                                <EyeOff className="h-3.5 w-3.5" aria-hidden="true" /> Hide
                              </>
                            )}
                          </button>
                        )}
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
          ) : (
            <div className="surface p-6 text-sm text-muted-foreground" role="status">
              <p>
                {trimmed
                  ? `No saved documents match "${trimmed}" in this view.`
                  : "No saved documents match this filter."}
              </p>
              <button
                type="button"
                className="btn btn-ghost btn-sm mt-3"
                onClick={() => {
                  setQuery("");
                  setStatus("all");
                  setKindFilter("all");
                }}
              >
                Show all documents
              </button>
            </div>
          )}
        </>
      ) : (
        <EmptyState
          mark={<FilePlus2 className="h-5 w-5 text-muted-foreground" />}
          title="No documents yet"
          action={
            <Link
              href="/workspace/documents/new"
              className="btn btn-primary"
              data-testid="link-first-document"
            >
              New document
            </Link>
          }
        >
          Start with an invoice, a quotation or another everyday document, or with a blank page.
        </EmptyState>
      )}
    </>
  );
}
