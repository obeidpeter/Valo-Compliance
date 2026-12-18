"use client";

import { Suspense, lazy, useCallback, useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Download, FilePlus2, FileX, Loader2 } from "lucide-react";
import {
  useGetReleasedTemplate,
  getCustomerPurchases,
  useCreateTemplateDraft,
  downloadReleasedTemplate,
  downloadManualTemplate,
  type BuildStatus,
  type PublicBundleOffer,
  type ReleasedTemplate,
} from "@workspace/api-client-react";
import { EditionSample } from "@/components/edition-sample";
import { editionExample } from "@/lib/edition-examples";
import { Breadcrumbs } from "@/components/breadcrumbs";
import { PublicLink as Link } from "@/components/public-link";
import { SharePageButton } from "@/components/share-page-button";
import { PremiumTemplateDetailAction } from "@/components/premium-template-detail-action";
import { describeError } from "@/lib/describe-error";
import { basePath } from "@/lib/env";
import { guidedPreviewQuestions, guidedTemplateFor } from "@/lib/guided-template-lookup";
import { formatCount, formatDay, formatNaira, formatPercent } from "@/lib/format";
import { useOwnedTemplateEditions } from "@/lib/use-owned-template-editions";
import { fromServer } from "@/lib/server-data";
import { EmptyState, ErrorState, Notice, Skel } from "@/components/states";
import { SaveTemplateButton } from "@/components/saved-templates";
import { ReleaseNotices } from "@/components/release-notices";
import { KIND_LABEL } from "@/components/resource-parts";
import { useIdentity } from "@/islands/identity-store";
import { updatedLine } from "@/lib/library-change";
import { templateSignInPath } from "@/lib/template-return";
import { fileSessionSignal } from "@/lib/file-session";
import { launchedSite } from "@/lib/launch";
import { templateDownloadSignInPath } from "@/lib/template-download";

const LazyStartTemplateDocument = lazy(() =>
  import("@/components/start-template-document").then((m) => ({ default: m.StartTemplateDocument })),
);

/** Examples of what a reader could prepare, never text extracted from a private file. */
function sampleInputs(title: string) {
  if (/agreement|contract|partnership|lease|terms/i.test(title))
    return "Oak Studio and Pine Supplies plan a six-month project. They gather both names, the start date and a list of responsibilities.";
  if (/privacy|data/i.test(title))
    return "Oak Studio keeps delivery addresses for orders. The team lists who uses them, why and how long each record is kept.";
  if (/policy|leave|disciplin|handbook/i.test(title))
    return "Oak Studio lists the people covered, the manager responsible and how a team member can raise a question.";
  if (/proposal|statement of work|procurement/i.test(title))
    return "Oak Studio plans a shop refit. The team gathers the scope, delivery dates, costs and the name of the person who signs off.";
  return "Oak Studio gathers the date, the person responsible and a short description of the work to record.";
}

function Unavailable() {
  return (
    <EmptyState
      mark={<FileX className="h-5 w-5 text-muted-foreground" />}
      title="This template is not available"
      action={
        <Link href="/library?type=template" className="btn btn-primary" data-testid="link-back-library">
          Back to templates
        </Link>
      }
    >
      It may have been withdrawn, its sources may need checking again, or the link may be wrong. Valo checks
      again before a copy or a download. Drafts you already created stay in your workspace.
    </EmptyState>
  );
}

/**
 * What a staff-library template's release says about it (docs/architecture/library-entries.md): what
 * a customer needs to complete it, its limits, its related guidance that is released now, and how it
 * was written and checked. A version released before these details existed shows only the last.
 */
function LibraryTemplateNotices({ t }: { t: ReleasedTemplate }) {
  return (
    <section className="grid gap-6 border-t border-border pt-6 text-sm leading-relaxed">
      {!!t.needs?.length && (
        <div>
          <h2 className="eyebrow">What you need</h2>
          <ul className="mt-2 list-disc space-y-1 pl-5" data-testid="list-needs">
            {t.needs.map((need) => (
              <li key={need}>{need}</li>
            ))}
          </ul>
        </div>
      )}
      {t.limitations && (
        <div>
          <h2 className="eyebrow">Limits you should know</h2>
          <p className="mt-2 whitespace-pre-line" data-testid="text-limitations">
            {t.limitations}
          </p>
        </div>
      )}
      {!!t.relatedGuides?.length && (
        <div>
          <h2 className="eyebrow">Related guidance</h2>
          <ul className="mt-2 space-y-1" data-testid="list-related-guides">
            {t.relatedGuides.map((guide) => (
              <li key={guide.href}>
                <Link href={guide.href} className="underline underline-offset-4">
                  {guide.title}
                </Link>{" "}
                <span className="text-muted-foreground">· {KIND_LABEL[guide.kind]}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
      <div>
        <h2 className="eyebrow">How it was written and checked</h2>
        <p className="mt-2" data-testid="text-disclosure">
          {t.disclosure} Released {formatDay(t.reviewedAt)}.
        </p>
      </div>
    </section>
  );
}

/** What a signed-in reader can do with a template; exported for its render test. */
export function CustomerActions({
  t,
  canUse,
  session,
}: {
  t: ReleasedTemplate;
  canUse: boolean;
  session?: string;
}) {
  // Only an owner looking at a guided edition needs a form check. Keep just the flag,
  // scoped to this identity, out of the public template response and its shared cache.
  const wording = useQuery({
    queryKey: ["owned-template-wording", session, t.id],
    enabled: !!session && canUse && t.access !== "free" && !!guidedTemplateFor(t.templateId, t.title),
    queryFn: async ({ signal }) => {
      const purchases = await getCustomerPurchases({ signal });
      return (
        purchases.ownedDownloads?.find((file) => file.guidedStart?.edition === t.id)?.guidedStart
          ?.matchesEdition ?? null
      );
    },
    gcTime: 0,
    retry: false,
  });
  // The new draft opens in the workspace, which is the browser app: a full load (decision 0011).
  const create = useCreateTemplateDraft({
    mutation: {
      onSuccess: (doc) => {
        window.location.assign(`${basePath}/workspace/documents/${encodeURIComponent(doc.id)}`);
      },
    },
  });
  const [busy, setBusy] = useState<"docx" | "pdf" | null>(null);
  const [dlError, setDlError] = useState<string | null>(null);

  const download = useCallback(
    async (format: "docx" | "pdf") => {
      setBusy(format);
      setDlError(null);
      const signal = fileSessionSignal();
      try {
        const res: unknown =
          t.publicationMethod === "manual"
            ? await downloadManualTemplate(t.id, { signal })
            : await downloadReleasedTemplate(t.id, format, { signal });
        if (signal.aborted) return;
        const blob = res instanceof Blob ? res : new Blob([res as BlobPart]);
        const url = URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = url;
        a.download = `${t.slug}-v${t.version}.${format}`;
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 60_000);
      } catch (e) {
        if (signal.aborted) return;
        const d = describeError(e);
        setDlError(
          d.kind === "notFound"
            ? "This template can no longer be downloaded. It may have been withdrawn."
            : d.message,
        );
      } finally {
        setBusy(null);
      }
    },
    [t.publicationMethod, t.id, t.slug, t.version],
  );

  useEffect(() => {
    const intent = window.location.hash;
    if (!intent.startsWith("#download-")) return;
    // Consume this one request before starting the download so reloads and remounts do not repeat it.
    window.history.replaceState(window.history.state, "", window.location.pathname + window.location.search);
    if (intent !== "#download-" + t.id || t.access !== "free" || !t.formats[0]) {
      setDlError("This download link is no longer current. Check this edition before downloading.");
      return;
    }
    void download(t.formats[0]);
  }, [download, t.id, t.access, t.formats]);

  const createErr = create.isError ? describeError(create.error) : null;
  const hasGuided = Boolean(guidedTemplateFor(t.templateId, t.title));
  const originalFormat = t.formats.length === 1 ? t.formats[0] : undefined;
  const originalFile =
    originalFormat === "docx" ? "Word file" : originalFormat === "pdf" ? "PDF file" : "file";
  return (
    <div className="grid gap-3 empty:hidden">
      {canUse && hasGuided && (
        <Suspense fallback={null}>
          <LazyStartTemplateDocument
            templateId={t.templateId}
            title={t.title}
            {...(t.access !== "free" && {
              ownedEdition: t.id,
              matchesEdition: wording.data ?? undefined,
              checkingWording: wording.isLoading,
            })}
          />
        </Suspense>
      )}
      {t.access === "free" && t.formats.length > 0 && (
        <div className="flex flex-wrap gap-2">
          {t.formats.map((f) => (
            <button
              key={f}
              className={hasGuided && canUse ? "btn btn-secondary flex-1" : "btn btn-primary flex-1"}
              disabled={busy !== null}
              onClick={() => download(f)}
              data-testid={"button-download-" + f}
            >
              {busy === f ? (
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
              ) : (
                <Download className="h-4 w-4" aria-hidden="true" />
              )}
              {busy === f
                ? "Preparing…"
                : `${t.publicationMethod === "manual" ? "Download" : "Blank"} ${f === "docx" ? "Word file" : f.toUpperCase()}`}
            </button>
          ))}
        </div>
      )}
      {dlError && (
        <p role="alert" className="text-sm text-destructive" data-testid="text-download-error">
          {dlError}
        </p>
      )}
      <SaveTemplateButton releaseId={t.id} templateId={t.templateId} />
      {/* A staff-library template is copied from its released text, which only a free one keeps here
          (docs/architecture/library-entries.md, slice 3). */}
      {canUse && (t.publicationMethod !== "manual" || t.access === "free") && (
        <>
          <button
            className={hasGuided ? "btn btn-ghost w-full" : "btn btn-secondary w-full"}
            disabled={create.isPending}
            onClick={() => create.mutate({ id: t.id })}
            data-testid="button-create-draft"
          >
            {create.isPending ? (
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
            ) : (
              <FilePlus2 className="h-4 w-4" aria-hidden="true" />
            )}
            {create.isPending ? "Making your copy…" : "Make my own copy"}
          </button>
          <p className="text-xs text-muted-foreground">
            {hasGuided
              ? "Editable freeform copy in Valo (always exports as a marked draft). Use Answer its questions above for a clean finished file."
              : "Opens an editable copy in your workspace (exports as a marked draft)."}
          </p>
          {createErr && (
            <p role="alert" className="text-sm text-destructive" data-testid="text-draft-error">
              {createErr.kind === "notFound"
                ? "This template was withdrawn before your copy was made. Nothing was saved."
                : createErr.message}
            </p>
          )}
        </>
      )}
      {canUse && t.publicationMethod === "manual" && t.access === "premium" && (
        <p className="text-sm text-muted-foreground" data-testid="text-copy-unavailable">
          Download the original {originalFile} to use this edition’s published wording.
        </p>
      )}
    </div>
  );
}

/**
 * A released template, starting from what the server read; it is read again every 15 seconds, so a
 * withdrawal reaches the open page. When the server found none, the page says so at once while the
 * browser checks again. Creating a draft, saving and downloading need a signed-in visitor, which the
 * identity island reports once the provider has loaded after the page (decision 0011).
 */
export function TemplateDetail({
  slug,
  initial,
  initialStatus,
  matchingBundles = [],
}: {
  slug: string;
  initial?: ReleasedTemplate | "missing" | undefined;
  initialStatus?: BuildStatus | undefined;
  matchingBundles?: PublicBundleOffer[] | undefined;
}) {
  const q = useGetReleasedTemplate(slug, {
    query: {
      refetchInterval: 60000,
      refetchIntervalInBackground: false,
      refetchOnWindowFocus: true,
      ...fromServer(initial === "missing" ? undefined : initial),
    },
  });
  const t = q.data;
  const notFound =
    (q.isError && describeError(q.error).kind === "notFound") || (initial === "missing" && q.isLoading);
  const identity = useIdentity();
  const signedIn = identity.status === "signed-in";
  // A reviewed edition can omit its access label after its sale offer closes.
  const owned = useOwnedTemplateEditions(identity, !!t && t.access !== "free", initialStatus);
  const ownsEdition = !!t && owned.editions.has(t.id);
  const guided = t && guidedTemplateFor(t.templateId, t.title);

  return (
    <div className="mx-auto max-w-6xl px-5 py-10 sm:py-14 lg:px-8">
      <div className="no-print flex flex-wrap items-center justify-between gap-3">
        <Breadcrumbs
          linkComponent={Link}
          items={[
            { label: "Home", href: "/" },
            { label: "Templates", href: "/library?type=template", testId: "link-library" },
            ...(t ? [{ label: t.title }] : []),
          ]}
        />
        {t && <SharePageButton title={t.title} />}
      </div>
      <div className="mt-6">
        {/* A template the server found missing is shown unavailable while the browser checks again,
            in the server's render too, rather than as loading. */}
        {notFound ? (
          <Unavailable />
        ) : q.isLoading ? (
          <div className="grid gap-4" aria-busy="true">
            <Skel className="h-10 w-2/3" />
            <Skel className="h-5 w-1/2" />
            <Skel className="h-64" />
          </div>
        ) : q.isError ? (
          <ErrorState error={q.error} title="Template could not be loaded" onRetry={() => q.refetch()} />
        ) : t ? (
          // On a phone the three parts follow one another: what it is, how to use it, then its
          // notices. On a wide screen the middle one stays beside the other two.
          <article className="grid gap-10 lg:grid-cols-[1fr_340px]">
            <div className="min-w-0 lg:col-start-1">
              <div className="flex flex-wrap gap-2">
                <span className={t.access === "premium" ? "pill pill-ochre" : "pill pill-forest"}>
                  {t.access === "premium" ? "Premium template" : "Template"}
                </span>
                <span className="pill pill-ink" data-testid="text-version">
                  Version {t.version}
                </span>
                {t.developmentOnly && !launchedSite() && (
                  <span className="pill pill-ink" data-testid="status-development">
                    {process.env.NEXT_PUBLIC_VALO_ENVIRONMENT === "staging"
                      ? "Staging preview"
                      : "Development build only"}
                  </span>
                )}
              </div>
              <h1
                className="font-display mt-4 text-[clamp(2rem,4.5vw,3.75rem)] leading-[1.08]"
                data-testid="text-title"
              >
                {t.title}
              </h1>
              <p className="mt-3 text-sm font-medium text-foreground lg:hidden">
                {t.access === "free"
                  ? "Free template"
                  : t.offer
                    ? `${formatNaira(t.offer.amountKobo)} one-time price`
                    : "Premium template"}
                {t.formats.length > 0 && (
                  <> · {t.formats.map((f) => (f === "docx" ? "Word (.docx)" : "PDF")).join(" & ")}</>
                )}
                {guided ? " · Start from questions" : ""}
              </p>
              {/* A staff-library template says what it is for once its release records it. */}
              {(t.publicationMethod !== "manual" || t.purpose) && (
                <p
                  className="mt-4 max-w-2xl text-lg leading-relaxed text-muted-foreground"
                  data-testid="text-summary"
                >
                  {t.purpose ?? t.summary}
                </p>
              )}
              {/* A version released after an earlier one says what changed (CMP-005). */}
              {t.change && (
                <p className="mt-4 max-w-2xl border-l-2 border-border pl-3 text-sm" data-testid="text-change">
                  {updatedLine(t.change)}
                </p>
              )}
              <div className="mt-5 flex flex-wrap items-center gap-2 lg:hidden">
                <a href="#use-template" className="btn btn-primary btn-sm">
                  {t.access === "premium" && !ownsEdition
                    ? "View price and use template"
                    : "Use or download template"}
                </a>
                <a href="#sample" className="btn btn-ghost btn-sm">
                  Jump to preview
                </a>
              </div>

              <section className="mt-10 scroll-mt-24" id="sample" aria-labelledby="preview-heading">
                <h2 id="preview-heading" className="eyebrow">
                  Preview
                </h2>
                {t.access === "premium" && <EditionSample edition={t} guided={!!guided} />}
                {t.preview.length > 0 ? (
                  <div
                    className="surface relative mt-3 overflow-hidden border-l-4 border-l-primary/50 p-6 sm:p-8"
                    data-testid="section-preview"
                  >
                    <div className="grid gap-3 font-display text-[1.05rem] leading-relaxed">
                      {t.preview.map((p, i) => (
                        <p key={i} className="whitespace-pre-line">
                          {p}
                        </p>
                      ))}
                    </div>
                    {(t.publicationMethod !== "manual" || t.access === "free") && (
                      <p
                        className="mt-6 border-t border-dashed border-border pt-4 text-xs text-muted-foreground"
                        data-testid="text-preview-part"
                      >
                        {t.publicationMethod === "manual"
                          ? "The opening of the template. All of it is in the file you download."
                          : "Part of the template. All of it opens in your own copy."}
                      </p>
                    )}
                  </div>
                ) : (
                  <p className="mt-3 text-sm text-muted-foreground">This template has no preview.</p>
                )}
                {guided ? (
                  <div className="mt-4 text-sm">
                    <h3 className="font-medium">Sample questions for a Valo draft</h3>
                    <ul className="mt-2 list-disc space-y-1 pl-5">
                      {guidedPreviewQuestions(guided).map((label) => (
                        <li key={label}>{label}</li>
                      ))}
                    </ul>
                    <p className="mt-2 text-muted-foreground">
                      The questions can start a separate draft. Use the download for the original wording.
                    </p>
                  </div>
                ) : (
                  t.access === "premium" &&
                  !t.needs?.length &&
                  !editionExample(t.title) && (
                    <p className="mt-4 text-sm leading-relaxed">
                      <strong>Fictional planning example. </strong>
                      {sampleInputs(t.title)}
                    </p>
                  )
                )}
              </section>
            </div>

            <aside
              id="use-template"
              className="scroll-mt-24 lg:col-start-2 lg:row-span-2 lg:row-start-1 lg:self-start"
            >
              <div className="surface grid gap-4 border-t-2 border-t-primary p-5 sm:p-6">
                <p className="font-display text-2xl">Use this template</p>
                <p className="text-sm">
                  {t.formats.length > 0 && (
                    <>{t.formats.map((f) => (f === "docx" ? "Word (.docx)" : "PDF")).join(" and ")} · </>
                  )}
                  {guided
                    ? "Start from questions"
                    : t.publicationMethod === "manual" && t.access === "premium"
                      ? t.formats.includes("docx")
                        ? "Download or make editable copy"
                        : "File download only"
                      : "Make a copy in Valo"}
                  {t.preview.length > 0 && (
                    <>
                      {" "}
                      ·{" "}
                      <a className="underline underline-offset-4" href="#sample">
                        View sample
                      </a>
                    </>
                  )}
                </p>
                {t.offer && (
                  <>
                    <p className="font-display text-3xl" data-testid="template-price">
                      {formatNaira(t.offer.amountKobo)} <span className="text-base">one-time price</span>
                    </p>
                    <p className="text-sm text-muted-foreground">{t.offer.taxTreatment}</p>
                  </>
                )}
                {owned.checking ? (
                  <p role="status">Checking your access to this edition…</p>
                ) : owned.failed ? (
                  <div role="alert">
                    <p>Your access to this edition could not be checked.</p>
                    <button type="button" className="btn btn-secondary mt-2" onClick={owned.retry}>
                      Retry access check
                    </button>
                  </div>
                ) : (
                  (t.access === "premium" || ownsEdition) && (
                    <PremiumTemplateDetailAction
                      edition={t}
                      owned={ownsEdition}
                      checkout={identity.status === "unknown" ? "closed" : owned.checkout}
                    />
                  )
                )}
                {t.offer &&
                  !ownsEdition &&
                  !owned.checking &&
                  !owned.failed &&
                  (owned.statusFailed ? (
                    <div role="alert" className="text-sm">
                      Purchase availability could not be checked.{" "}
                      <button type="button" className="underline" onClick={owned.retryStatus}>
                        Retry
                      </button>
                    </div>
                  ) : !owned.statusReady ? (
                    <p role="status">Checking purchase availability…</p>
                  ) : (
                    owned.checkout === "closed" && (
                      <p className="text-sm font-medium">
                        Purchases are paused.{" "}
                        <Link href="/library?type=template&access=free" className="underline">
                          Browse free templates
                        </Link>{" "}
                        or{" "}
                        <Link href="/help" className="underline">
                          get help
                        </Link>
                        .
                      </p>
                    )
                  ))}
                {t.access === "premium" && !ownsEdition && !owned.checking && !owned.failed && (
                  <p className="text-sm text-muted-foreground" data-testid="text-purchase-needed">
                    {guided
                      ? "Downloading this version, or answering its questions, requires an active purchase in your workspace."
                      : "Downloading this version requires an active purchase in your workspace."}
                  </p>
                )}
                {signedIn ? (
                  <CustomerActions
                    t={t}
                    canUse={t.access === "free" || ownsEdition}
                    session={identity.sessionId}
                  />
                ) : !t.offer ? (
                  <>
                    <p className="text-sm text-muted-foreground">
                      {t.access === "premium"
                        ? "Sign in to check access to this edition."
                        : t.publicationMethod === "manual"
                          ? "Choose the original file or make your own editable copy in Valo."
                          : "Sign in to make your own copy or download the blank file. Your copy is kept in your own workspace."}
                    </p>
                    {t.access === "free" && t.formats.length === 1 && (
                      <Link
                        href={templateDownloadSignInPath(t.id, t.slug)}
                        className="btn btn-primary w-full"
                      >
                        Sign in to download {t.formats[0] === "docx" ? "Word" : "PDF"}
                      </Link>
                    )}
                    {t.access === "free" && <p className="text-sm font-medium">To make a copy in Valo</p>}
                    <Link
                      href={templateSignInPath(t.slug)}
                      className={t.access === "free" ? "btn btn-secondary w-full" : "btn btn-primary w-full"}
                      data-testid="link-sign-in"
                    >
                      Sign in to continue
                    </Link>
                  </>
                ) : (
                  <Link
                    href={templateSignInPath(t.slug)}
                    className="text-sm font-medium underline underline-offset-4"
                    data-testid="link-owner-sign-in"
                  >
                    Already own this edition? Sign in to download
                  </Link>
                )}
                {t.publicationMethod !== "manual" &&
                  !t.commercialLicenceAccepted &&
                  !t.offer &&
                  !ownsEdition && (
                    <Notice title="Not for sale">There is no current purchase offer for this edition.</Notice>
                  )}
                {t.developmentOnly && (
                  <p className="text-xs text-muted-foreground">
                    This template is for everyday business use. Check legal requirements separately.
                  </p>
                )}
                {!ownsEdition && matchingBundles.length > 0 && (
                  <div
                    className="rounded-lg border border-primary/25 bg-secondary/40 p-3.5 text-sm"
                    data-testid="card-template-bundles"
                  >
                    <p className="eyebrow">Bundle option</p>
                    <ul className="mt-2 space-y-2">
                      {matchingBundles.map((bundle) => (
                        <li key={bundle.id}>
                          <p className="font-medium">
                            {bundle.title} · {formatNaira(bundle.amountKobo)}
                          </p>
                          <p className="text-xs text-muted-foreground">
                            Includes {formatCount(bundle.templates.length)} templates
                            {bundle.savingsKobo !== null && bundle.savingsPercent !== null
                              ? ` · Save ${formatNaira(bundle.savingsKobo)} (${formatPercent(bundle.savingsPercent * 100)})`
                              : ""}
                          </p>
                        </li>
                      ))}
                    </ul>
                    <Link
                      href={
                        signedIn ? "/workspace/purchases?view=bundles#bundle-choices" : "/pricing#bundles"
                      }
                      className="mt-2.5 inline-block text-xs font-medium text-primary underline underline-offset-4"
                    >
                      View bundle options
                    </Link>
                  </div>
                )}
              </div>
            </aside>

            <div className="min-w-0 lg:col-start-1">
              {t.offer && (
                <section className="mb-8" aria-labelledby="licence-heading">
                  <h2 id="licence-heading" className="font-display text-2xl">
                    Licence terms · version {t.offer.licenceVersion}
                  </h2>
                  <p className="mt-3 font-medium">{formatNaira(t.offer.amountKobo)} for this edition</p>
                  <p className="mt-3 whitespace-pre-line leading-relaxed">{t.offer.licenceText}</p>
                </section>
              )}
              {t.publicationMethod === "manual" ? (
                <LibraryTemplateNotices t={t} />
              ) : (
                t.reviewBy && (
                  <ReleaseNotices
                    reviewedAt={t.reviewedAt}
                    reviewBy={t.reviewBy}
                    disclosure={t.disclosure}
                    scope={t.scope}
                    limitations={t.limitations}
                  />
                )
              )}
              <Link
                className="mt-4 inline-flex min-h-11 items-center text-sm text-primary underline"
                href={"/contact?topic=content_issue&template=" + encodeURIComponent(t.slug)}
              >
                Report an issue with this template
              </Link>
            </div>
          </article>
        ) : (
          <Unavailable />
        )}
      </div>
    </div>
  );
}
