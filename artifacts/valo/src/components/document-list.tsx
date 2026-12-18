import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useLocation } from "wouter";
import { useQueryClient } from "@tanstack/react-query";
import {
  Archive,
  ArchiveRestore,
  ArrowRight,
  ArrowRightLeft,
  CopyPlus,
  Download,
  FilePlus2,
  FileText,
  Loader2,
  Search,
  X,
} from "lucide-react";
import {
  ApiError,
  searchDocuments,
  useArchiveDocument,
  useCreateDocument,
  useGetWorkspace,
  useListFormTemplates,
  useRestoreDocument,
  useSearchDocuments,
  useStartFormDocument,
  useListDocuments,
  useListWorkspaceExports,
  getGetDocumentQueryKey,
  getGetWorkspaceQueryKey,
  getListDocumentsQueryKey,
  getListFormTemplatesQueryKey,
  getListWorkspaceExportsQueryKey,
  getSearchDocumentsQueryKey,
  type BusinessDocument,
} from "@workspace/api-client-react";
import { EmptyState, ErrorState, Skel } from "@/components/states";
import { editionMark, useDocumentEditions } from "@/components/document-edition";
import { missingFields } from "@/lib/api";
import { describeError } from "@/lib/describe-error";
import { exportFileName } from "@/lib/share-file";
import { downloadAuthenticatedFile } from "@/lib/download-file";
import { anotherFormLike, anotherLike, anotherTitle, withoutSignatory } from "@/lib/document-copy";
import {
  availableConversions,
  convertGuidedDocument,
  convertGuidedFormAnswers,
  type ConversionTargetId,
} from "@/lib/document-conversions";
import {
  documentContextSubtitle,
  documentKindLabel,
  documentKindOptions,
  filterDocuments,
  listMissingCount,
} from "@/lib/document-list-helpers";
import { FILE_FORMAT_NAMES } from "@/lib/file-formats";
import { formatDateTime } from "@/lib/format";
import { useSlashFocus } from "@/lib/use-slash-focus";
import { cn } from "@/lib/utils";

type ListFilter = "all" | "incomplete" | "complete" | "archived";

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
  const ws = useGetWorkspace({ query: { enabled, queryKey: getGetWorkspaceQueryKey() } });
  const docs = useListDocuments({ query: { enabled, queryKey: getListDocumentsQueryKey() } });
  // Documents whose template edition was replaced or withdrawn (docs/architecture/editions.md).
  const editions = useDocumentEditions(enabled);
  const exportsList = useListWorkspaceExports({
    query: { enabled: enabled && searchable, queryKey: getListWorkspaceExportsQueryKey() },
  });
  const formTemplates = useListFormTemplates({
    query: {
      enabled: enabled && (searchable || quickActions),
      queryKey: getListFormTemplatesQueryKey(),
      staleTime: 60_000,
    },
  });
  const createCopy = useCreateDocument();
  // A form document (forms v2) is made like another through its form, with the copied answers.
  const startFormCopy = useStartFormDocument();
  const archiveMut = useArchiveDocument();
  const restoreMut = useRestoreDocument();
  const copying = createCopy.isPending || startFormCopy.isPending;
  const archiving = archiveMut.isPending || restoreMut.isPending;
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [downloadingId, setDownloadingId] = useState<string | null>(null);
  const [downloadError, setDownloadError] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [debouncedQuery, setDebouncedQuery] = useState("");
  const [status, setStatus] = useState<ListFilter>("all");
  const [kindFilter, setKindFilter] = useState("all");
  const [extraDocs, setExtraDocs] = useState<BusinessDocument[]>([]);
  const [extraArchivedDocs, setExtraArchivedDocs] = useState<BusinessDocument[]>([]);
  const [loadingMore, setLoadingMore] = useState(false);
  const [lastArchived, setLastArchived] = useState<{ id: string; title: string } | null>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const t = setTimeout(() => setDebouncedQuery(query.trim()), 250);
    return () => clearTimeout(t);
  }, [query]);

  const archivedSearchParams = useMemo(() => ({ archived: "archived" as const, limit: 200, offset: 0 }), []);
  const archivedDocsQuery = useSearchDocuments(archivedSearchParams, {
    query: {
      enabled: enabled && searchable && status === "archived",
      queryKey: getSearchDocumentsQueryKey(archivedSearchParams),
    },
  });

  const activeAll = useMemo(() => {
    const base = docs.data ?? [];
    if (!extraDocs.length) return base;
    const seen = new Set(base.map((d) => d.id));
    return [...base, ...extraDocs.filter((d) => !seen.has(d.id))];
  }, [docs.data, extraDocs]);
  const archivedAll = useMemo(() => {
    const base = archivedDocsQuery.data?.items ?? [];
    if (!extraArchivedDocs.length) return base;
    const seen = new Set(base.map((d) => d.id));
    return [...base, ...extraArchivedDocs.filter((d) => !seen.has(d.id))];
  }, [archivedDocsQuery.data?.items, extraArchivedDocs]);
  const archivedCount = archivedDocsQuery.data?.archivedCount ?? ws.data?.archivedDocumentCount ?? 0;
  const totalActiveCount = ws.data?.documentCount ?? activeAll.length;
  const useServerSearch =
    enabled &&
    searchable &&
    debouncedQuery.length >= 2 &&
    ((status === "archived" && archivedCount > archivedAll.length) ||
      (status !== "archived" && totalActiveCount > activeAll.length));
  const serverSearchParams = useMemo(
    () => ({
      q: debouncedQuery,
      archived: status === "archived" ? ("archived" as const) : ("active" as const),
      limit: 200,
      offset: 0,
    }),
    [debouncedQuery, status],
  );
  const serverSearchQuery = useSearchDocuments(serverSearchParams, {
    query: {
      enabled: useServerSearch,
      queryKey: getSearchDocumentsQueryKey(serverSearchParams),
    },
  });
  const all = useMemo(() => {
    if (useServerSearch && serverSearchQuery.data) return serverSearchQuery.data.items;
    return status === "archived" ? archivedAll : activeAll;
  }, [activeAll, archivedAll, serverSearchQuery.data, status, useServerSearch]);
  const canLoadMore =
    searchable &&
    !useServerSearch &&
    (status === "archived" ? archivedCount > archivedAll.length : totalActiveCount > activeAll.length);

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
    const helperStatus = status === "archived" ? "all" : status;
    const filtered = searchable ? filterDocuments(all, query, helperStatus, new Set(), kindFilter) : all;
    return filtered.slice(0, limit);
  }, [all, kindFilter, limit, query, searchable, status]);
  const showSearch = searchable && (activeAll.length > 1 || archivedCount > 0 || status === "archived");
  useSlashFocus(searchInputRef, { enabled: showSearch });
  const hasFilter = Boolean(trimmed || status !== "all" || kindFilter !== "all");
  const STATUS_FILTERS: { id: ListFilter; label: string }[] = [
    { id: "all", label: "All" },
    { id: "incomplete", label: "Needs details" },
    { id: "complete", label: "Complete" },
    ...(archivedCount > 0 || status === "archived"
      ? [{ id: "archived" as const, label: archivedCount > 0 ? `Archived (${archivedCount})` : "Archived" }]
      : []),
  ];

  async function loadMoreDocs() {
    if (loadingMore) return;
    setLoadingMore(true);
    setDownloadError(null);
    try {
      if (status === "archived") {
        const page = await searchDocuments({ archived: "archived", limit: 100, offset: archivedAll.length });
        setExtraArchivedDocs((prev) => [...prev, ...page.items]);
      } else {
        const page = await searchDocuments({ archived: "active", limit: 100, offset: activeAll.length });
        setExtraDocs((prev) => [...prev, ...page.items]);
      }
    } catch (err) {
      setDownloadError(describeError(err).message);
    } finally {
      setLoadingMore(false);
    }
  }

  function invalidateDocLists(documentId?: string) {
    void qc.invalidateQueries({ queryKey: getListDocumentsQueryKey() });
    void qc.invalidateQueries({ queryKey: getSearchDocumentsQueryKey() });
    void qc.invalidateQueries({ queryKey: getGetWorkspaceQueryKey() });
    if (documentId) {
      void qc.invalidateQueries({ queryKey: getGetDocumentQueryKey(documentId) });
    }
  }

  function archiveOrRestore(d: BusinessDocument) {
    if (archiving) return;
    const isArchived = Boolean(d.archivedAt);
    setDownloadError(null);
    setBusyAction((isArchived ? "restore:" : "archive:") + d.id);
    if (isArchived) {
      restoreMut.mutate(
        { id: d.id },
        {
          onSuccess: () => {
            setLastArchived((cur) => (cur?.id === d.id ? null : cur));
            setExtraDocs((prev) => prev.filter((item) => item.id !== d.id));
            setExtraArchivedDocs((prev) => prev.filter((item) => item.id !== d.id));
            invalidateDocLists(d.id);
          },
          onError: (err) => setDownloadError(describeError(err).message),
          onSettled: () => setBusyAction(null),
        },
      );
    } else {
      archiveMut.mutate(
        { id: d.id },
        {
          onSuccess: () => {
            setLastArchived({ id: d.id, title: d.title });
            setExtraDocs((prev) => prev.filter((item) => item.id !== d.id));
            invalidateDocLists(d.id);
          },
          onError: (err) => setDownloadError(describeError(err).message),
          onSettled: () => setBusyAction(null),
        },
      );
    }
  }

  const opened = {
    onSuccess: (made: BusinessDocument) => {
      invalidateDocLists();
      setLocation("/workspace/documents/" + made.id);
    },
    onSettled: () => setBusyAction(null),
  };

  function makeAnotherFromList(d: BusinessDocument) {
    if (copying) return;
    const formStart = anotherFormLike(d.content);
    const start = anotherLike(d.content);
    const carriedStationery = withoutSignatory(d.content).formatting.stationery;
    if (formStart) {
      setBusyAction("copy:" + d.id);
      startFormCopy.mutate(
        {
          data: {
            templateId: formStart.templateId,
            title: anotherTitle(d),
            formAnswers: formStart,
            ...(carriedStationery ? { stationery: carriedStationery } : {}),
          },
        },
        opened,
      );
    } else if (start) {
      setBusyAction("copy:" + d.id);
      createCopy.mutate({ data: { title: anotherTitle(d), content: start } }, opened);
    }
  }

  function convertFromList(d: BusinessDocument, targetId: ConversionTargetId) {
    if (copying) return;
    const carriedStationery = withoutSignatory(d.content).formatting.stationery;
    const hasTargetV2 = Boolean(formTemplates.data?.templates.some((t) => t.templateId === targetId));
    const v2 = hasTargetV2 ? convertGuidedFormAnswers(d.content, targetId) : null;
    if (v2) {
      setBusyAction(`convert:${d.id}:${targetId}`);
      startFormCopy.mutate(
        {
          data: {
            templateId: targetId,
            title: v2.title,
            formAnswers: v2.formAnswers,
            ...(carriedStationery ? { stationery: carriedStationery } : {}),
          },
        },
        {
          onSuccess: opened.onSuccess,
          onError: (error) => {
            if (error instanceof ApiError && (error.status === 404 || error.status === 409)) {
              const fallback = convertGuidedDocument(d.content, targetId);
              if (fallback) {
                createCopy.mutate({ data: fallback }, opened);
                return;
              }
            }
            setBusyAction(null);
          },
        },
      );
      return;
    }
    const converted = convertGuidedDocument(d.content, targetId);
    if (!converted) return;
    setBusyAction(`convert:${d.id}:${targetId}`);
    createCopy.mutate({ data: converted }, opened);
  }
  const hasAnyDocuments = activeAll.length > 0 || archivedCount > 0 || status === "archived";
  return (
    <>
      {docs.isLoading || (status === "archived" && archivedDocsQuery.isLoading) ? (
        <div className="grid gap-3">
          {[0, 1].map((i) => (
            <Skel key={i} className="h-24" />
          ))}
        </div>
      ) : docs.isError ? (
        <ErrorState error={docs.error} onRetry={() => docs.refetch()} />
      ) : status === "archived" && archivedDocsQuery.isError ? (
        <ErrorState error={archivedDocsQuery.error} onRetry={() => archivedDocsQuery.refetch()} />
      ) : hasAnyDocuments ? (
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
                      "min-h-11 rounded-full px-3.5 py-1.5 text-xs font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring sm:min-h-9 sm:px-3",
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
                      "min-h-10 rounded-full border px-3 py-1.5 text-xs font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring sm:min-h-8 sm:py-1",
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
          {status === "archived" && (
            <p className="mb-4 text-xs text-muted-foreground" role="status">
              Archived documents stay saved with their revision history and can be restored anytime across all
              your devices.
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
          {lastArchived && (
            <div
              role="status"
              className="mb-4 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border bg-secondary/50 px-4 py-2.5 text-sm"
              data-testid="status-document-archived"
            >
              <span>
                Archived &ldquo;{lastArchived.title}&rdquo;. Your saved revisions and links remain intact.
              </span>
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                disabled={archiving}
                onClick={() => {
                  const target = lastArchived;
                  restoreMut.mutate(
                    { id: target.id },
                    {
                      onSuccess: () => {
                        setLastArchived(null);
                        invalidateDocLists();
                      },
                      onError: (err) => setDownloadError(describeError(err).message),
                    },
                  );
                }}
                data-testid="button-undo-archive"
              >
                Restore
              </button>
            </div>
          )}
          {shown.length > 0 ? (
            <>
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
                  const isArchived = Boolean(d.archivedAt);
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
                            <span>{isArchived ? "Archived" : "Draft"}</span>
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
                          {miss > 0 ? (
                            <span className="pill pill-ochre mt-2 inline-flex sm:hidden">
                              {miss === 1 ? "1 detail missing" : `${miss} details missing`}
                            </span>
                          ) : !isArchived && kind !== "Freeform" ? (
                            <span className="pill pill-forest mt-2 inline-flex sm:hidden">
                              Ready for finished file
                            </span>
                          ) : null}
                        </span>
                        {miss > 0 ? (
                          <span className="pill pill-ochre hidden shrink-0 sm:inline-flex">
                            {miss === 1 ? "1 detail missing" : `${miss} details missing`}
                          </span>
                        ) : !isArchived && kind !== "Freeform" ? (
                          <span className="pill pill-forest hidden shrink-0 sm:inline-flex">
                            Ready for finished file
                          </span>
                        ) : null}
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
                              aria-busy={downloadingId === d.id || undefined}
                              data-testid={"link-quick-download-" + d.id}
                              onClick={(e) => {
                                e.preventDefault();
                                if (downloadingId) return;
                                setDownloadError(null);
                                setDownloadingId(d.id);
                                void downloadAuthenticatedFile(
                                  readyExport.downloadUrl,
                                  exportFileName(d.title, readyExport.format),
                                ).then((outcome) => {
                                  setDownloadingId(null);
                                  if (!outcome.ok) setDownloadError(outcome.message);
                                });
                              }}
                            >
                              {downloadingId === d.id ? (
                                <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                              ) : (
                                <Download className="h-3.5 w-3.5" aria-hidden="true" />
                              )}
                              {downloadingId === d.id
                                ? "Downloading…"
                                : `Download ${FILE_FORMAT_NAMES[readyExport.format]} (v${readyExport.revision})`}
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
                              disabled={archiving}
                              onClick={() => archiveOrRestore(d)}
                              data-testid={"button-toggle-archive-" + d.id}
                            >
                              {busyAction === `${isArchived ? "restore" : "archive"}:${d.id}` ? (
                                <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                              ) : isArchived ? (
                                <>
                                  <ArchiveRestore className="h-3.5 w-3.5" aria-hidden="true" /> Restore
                                </>
                              ) : (
                                <>
                                  <Archive className="h-3.5 w-3.5" aria-hidden="true" /> Archive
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
              {canLoadMore && (
                <div className="mt-4 flex items-center justify-between gap-3 text-sm text-muted-foreground">
                  <span>
                    {status === "archived"
                      ? `Showing ${archivedAll.length} of ${archivedCount} archived documents`
                      : `Showing ${activeAll.length} of ${totalActiveCount} active documents`}
                  </span>
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm"
                    disabled={loadingMore}
                    onClick={() => void loadMoreDocs()}
                    data-testid="button-load-more-documents"
                  >
                    {loadingMore
                      ? "Loading…"
                      : status === "archived"
                        ? "Load more archived documents"
                        : "Load more documents"}
                  </button>
                </div>
              )}
            </>
          ) : activeAll.length === 0 && !trimmed && status !== "archived" && archivedCount > 0 ? (
            <div className="surface p-6 text-sm text-muted-foreground" role="status">
              <p className="font-medium text-foreground">All your saved documents are archived.</p>
              <p className="mt-1">
                Start a fresh document, or open Archived to view or restore an earlier one.
              </p>
              <div className="mt-4 flex flex-wrap gap-2">
                <Link href="/workspace/documents/new" className="btn btn-primary btn-sm">
                  New document
                </Link>
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  onClick={() => {
                    setQuery("");
                    setStatus("archived");
                    setKindFilter("all");
                  }}
                >
                  View archived documents ({archivedCount})
                </button>
              </div>
            </div>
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
