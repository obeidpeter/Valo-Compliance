import { Link } from "wouter";
import { BookOpen, FilePlus2 } from "lucide-react";
import {
  getGetWorkspaceQueryKey,
  getListDocumentsQueryKey,
  getListSavedTemplatesQueryKey,
  getListWorkspaceExportsQueryKey,
  useGetWorkspace,
  useListDocuments,
  useListSavedTemplates,
  useListWorkspaceExports,
} from "@workspace/api-client-react";
import { DocumentList } from "@/components/document-list";
import { LibraryExports } from "@/components/library-exports";
import { SavedTemplates } from "@/components/saved-templates";
import { ErrorState, Skel } from "@/components/states";
import { WorkspaceNav } from "@/components/workspace-nav";
import { basePath } from "@/lib/env";
import { formatCount } from "@/lib/format";

/**
 * The workspace's documents section: every document the business has saved, the files ready to
 * download from them, and the templates it has saved from the library. "New document" leads to the
 * one page where a document starts.
 */
export default function DocumentsPage() {
  const ws = useGetWorkspace({ query: { enabled: true, queryKey: getGetWorkspaceQueryKey() } });
  // The lists' reads start with the workspace's, not after it; each list still appears only once the
  // workspace has loaded, and reads the same query then.
  useListDocuments({ query: { enabled: true, queryKey: getListDocumentsQueryKey() } });
  useListWorkspaceExports({ query: { enabled: true, queryKey: getListWorkspaceExportsQueryKey() } });
  useListSavedTemplates({ query: { enabled: true, queryKey: getListSavedTemplatesQueryKey() } });

  return (
    <div className="mx-auto max-w-7xl px-5 py-12 lg:px-8">
      <WorkspaceNav />
      <header className="reveal flex flex-wrap items-end justify-between gap-6">
        <div>
          <h1 className="font-display mt-2 text-4xl sm:text-5xl">My documents</h1>
          {ws.data && (
            <p className="mt-3 text-sm text-muted-foreground" data-testid="text-document-count">
              {formatCount(ws.data.documentCount)} saved
              {ws.data.archivedDocumentCount
                ? ` · ${formatCount(ws.data.archivedDocumentCount)} archived`
                : ""}
            </p>
          )}
        </div>
        <div className="flex flex-wrap gap-2">
          <Link href="/workspace/sales" className="btn btn-secondary" data-testid="link-documents-sales">
            Sales and contacts
          </Link>
          <Link href="/workspace/purchases?view=templates" className="btn btn-secondary">
            My templates
          </Link>
          <a
            href={basePath + "/library?type=template"}
            className="btn btn-ghost"
            data-testid="link-browse-templates"
          >
            <BookOpen className="h-4 w-4" aria-hidden="true" /> Browse templates
          </a>
          {/* With nothing saved yet (active or archived), the empty list below offers this instead. */}
          {((ws.data?.documentCount ?? 0) > 0 || (ws.data?.archivedDocumentCount ?? 0) > 0) && (
            <Link href="/workspace/documents/new" className="btn btn-primary" data-testid="link-new-document">
              <FilePlus2 className="h-4 w-4" aria-hidden="true" /> New document
            </Link>
          )}
        </div>
      </header>
      <div className="mt-10">
        {ws.isLoading ? (
          <Skel className="h-60" />
        ) : ws.isError ? (
          <ErrorState error={ws.error} onRetry={() => ws.refetch()} />
        ) : (
          <section>
            <DocumentList enabled={ws.isSuccess} searchable />
            <LibraryExports />
          </section>
        )}
      </div>
      {ws.isSuccess && <SavedTemplates />}
    </div>
  );
}
