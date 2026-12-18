import { lazyScreen } from "@/lib/screen-download";
import { Suspense, useEffect, useState, type ComponentProps, type ReactNode } from "react";
import { ClerkProvider, Show, SignIn, SignUp, useAuth, useUser } from "@clerk/react";
import { publishableKeyFromHost } from "@clerk/react/internal";
import { shadcn } from "@clerk/themes";
import { setAuthTokenGetter } from "@workspace/api-client-react";
import { AccountStateBoundary } from "@/components/account-state-boundary";
import { accountEpochKey } from "@/components/account-epoch-context";
import { Link, Redirect, Route, Switch, useLocation, Router as WouterRouter } from "wouter";
import { ErrorBoundary } from "@/components/error-boundary";
import { Toaster } from "@/components/ui/toaster";
import { SiteShell } from "@/components/site-shell";
import { AppLink } from "@/components/site-link";
import { ServerPage } from "@/components/server-page";
import { Skel } from "@/components/states";
import { RequireAuth } from "@/components/require-auth";
import { Wordmark } from "@/components/brand";
import { basePath } from "@/lib/env";
import { launchedSite } from "@/lib/launch";
import { useDocumentTitle } from "@/lib/document-title";
import { publicPages } from "@/lib/public-pages";
import { startPath } from "@/lib/landing-tasks";
import { isServerPage } from "@/lib/server-pages";
import { watchBackAndForward } from "@/lib/use-unsaved-navigation";
import { keepFocusClearOfBars } from "@/lib/focus-clear";
import NotFound from "@/screens/not-found";

// Before the router renders, so that a screen with unsaved changes is asked first.
watchBackAndForward();
// Focus lands clear of the bars that stay on screen, on every screen (WCAG 2.2, Focus Not Obscured).
keepFocusClearOfBars();

// Each screen is its own chunk, so a page downloads only the screens it shows, not the whole
// workspace and staff app (NFR-002).
const AccountAccess = lazyScreen(() =>
  import("@/screens/contact").then((m) => ({ default: m.AccountAccess })),
);
const AccountPage = lazyScreen(() => import("@/screens/account").then((m) => ({ default: m.AccountPage })));
const PrivacyPage = lazyScreen(() => import("@/screens/account").then((m) => ({ default: m.PrivacyPage })));
const PurchasesPage = lazyScreen(() =>
  import("@/screens/purchase-history").then((m) => ({ default: m.PurchaseHistoryPage })),
);
const StaffPage = lazyScreen(() => import("@/screens/staff"));
const PrivacyOperations = lazyScreen(() => import("@/screens/privacy-operations"));
const AcceptanceReview = lazyScreen(() => import("@/screens/acceptance-review"));
const Support = lazyScreen(() => import("@/screens/support"));
const Unsubscribe = lazyScreen(() => import("@/screens/unsubscribe"));
const WorkspaceSupportPage = lazyScreen(() =>
  import("@/screens/support").then((m) => ({ default: m.WorkspaceSupportPage })),
);
const Development = lazyScreen(() => import("@/screens/development"));
const WorkspaceHome = lazyScreen(() => import("@/screens/workspace"));
const DocumentsPage = lazyScreen(() => import("@/screens/documents"));
const NewDocumentPage = lazyScreen(() => import("@/screens/new-document"));
const ProfilePage = lazyScreen(() => import("@/screens/profile"));
const DocumentEditor = lazyScreen(() => import("@/screens/document-editor"));
const Checker = lazyScreen(() => import("@/screens/checker"));
const AssessmentsList = lazyScreen(() =>
  import("@/screens/assessments").then((m) => ({ default: m.AssessmentsList })),
);
const AssessmentDetail = lazyScreen(() =>
  import("@/screens/assessments").then((m) => ({ default: m.AssessmentDetail })),
);
const SalesPage = lazyScreen(() => import("@/screens/sales"));
const TasksPage = lazyScreen(() => import("@/screens/tasks"));
const RemindersPage = lazyScreen(() => import("@/screens/reminders"));
const MessagesPage = lazyScreen(() => import("@/screens/messages"));
const AIDraftCompose = lazyScreen(() =>
  import("@/screens/ai-drafts").then((m) => ({ default: m.AIDraftCompose })),
);
const AIDraftPreview = lazyScreen(() =>
  import("@/screens/ai-draft-preview").then((m) => ({ default: m.AIDraftPreview })),
);

// Canonical Clerk wiring; only the env adapter differs (Next exposes NEXT_PUBLIC_*).
const clerkPubKey = publishableKeyFromHost(
  window.location.hostname,
  process.env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY,
);

// Empty in dev, auto-set in prod. Not gated on environment.
const clerkProxyUrl = process.env.NEXT_PUBLIC_CLERK_PROXY_URL;

function stripBase(path: string): string {
  return basePath && path.startsWith(basePath) ? path.slice(basePath.length) || "/" : path;
}

// Overlap the active route's screen chunk download with Clerk's initial session handshake without
// mounting protected components before RequireAuth / AccountStateBoundary confirms identity.
(function preloadInitialRouteChunk() {
  const path = stripBase(window.location.pathname);
  if (path === "/workspace" || path === "/workspace/") WorkspaceHome.preload();
  else if (path === "/workspace/documents") DocumentsPage.preload();
  else if (path === "/workspace/documents/new") NewDocumentPage.preload();
  else if (path.startsWith("/workspace/documents/")) DocumentEditor.preload();
  else if (path === "/workspace/profile") ProfilePage.preload();
  else if (path === "/workspace/purchases") PurchasesPage.preload();
  else if (path === "/workspace/assessments" || path.startsWith("/workspace/assessments/"))
    (path === "/workspace/assessments" ? AssessmentsList : AssessmentDetail).preload();
  else if (path === "/workspace/sales") SalesPage.preload();
  else if (path === "/workspace/tasks") TasksPage.preload();
  else if (path === "/workspace/reminders") RemindersPage.preload();
  else if (path === "/workspace/messages") MessagesPage.preload();
  else if (path === "/workspace/account") AccountPage.preload();
  else if (path === "/workspace/privacy") PrivacyPage.preload();
  else if (path === "/workspace/support") WorkspaceSupportPage.preload();
  else if (path === "/support") Support.preload();
  else if (path === "/account-access") AccountAccess.preload();
  else if (path === "/unsubscribe") Unsubscribe.preload();
  else if (path === "/workspace/ai" || path.startsWith("/workspace/ai/")) {
    AIDraftCompose.preload();
    if (path.startsWith("/workspace/ai/")) AIDraftPreview.preload();
  } else if (path === "/checker" || path === "/workspace/checker") Checker.preload();
  else if (path === "/staff/privacy") PrivacyOperations.preload();
  else if (path === "/staff/acceptance") AcceptanceReview.preload();
  else if (path === "/staff") StaffPage.preload();
})();

/** The theme type @clerk/react accepts, which @clerk/themes' own type does not match exactly. */
type ClerkTheme = NonNullable<NonNullable<ComponentProps<typeof ClerkProvider>["appearance"]>["theme"]>;
const clerkAppearance = {
  // @clerk/themes types cssLayerName as string | undefined, which @clerk/react's theme type does
  // not accept under exactOptionalPropertyTypes. It is the same object.
  theme: shadcn as ClerkTheme,
  cssLayerName: "clerk",
  options: {
    logoPlacement: "inside" as const,
    logoLinkUrl: basePath || "/",
    logoImageUrl: `${window.location.origin}${basePath}/logo.svg`,
  },
  variables: {
    colorPrimary: "hsl(var(--primary))",
    colorForeground: "hsl(var(--foreground))",
    colorMutedForeground: "hsl(var(--muted-foreground))",
    colorDanger: "hsl(var(--destructive))",
    colorBackground: "hsl(var(--card))",
    colorInput: "hsl(var(--card))",
    colorInputForeground: "hsl(var(--foreground))",
    colorNeutral: "hsl(var(--foreground))",
    fontFamily: "'Instrument Sans', ui-sans-serif, system-ui, sans-serif",
    borderRadius: "0.75rem",
  },
  elements: {
    rootBox: "w-full flex justify-center",
    cardBox:
      "bg-card rounded-2xl max-w-full border border-border shadow-[0_28px_60px_-28px_hsl(30_10%_20%/0.25)]",
    card: "!shadow-none !border-0 !bg-transparent !rounded-none",
    footer: "!shadow-none !border-0 !bg-transparent !rounded-none",
    headerTitle: "text-foreground font-display text-2xl font-medium",
    headerSubtitle: "text-muted-foreground",
    socialButtonsBlockButtonText: "text-foreground font-medium",
    formFieldLabel: "text-foreground font-medium",
    footerActionLink: "text-primary font-semibold",
    footerActionText: "text-muted-foreground",
    dividerText: "text-muted-foreground",
    identityPreviewEditButton: "text-primary",
    formFieldSuccessText: "text-primary",
    alertText: "text-foreground",
    logoBox: "hidden",
    logoImage: "hidden",
    socialButtonsBlockButton: "border border-input bg-card rounded-xl",
    formButtonPrimary:
      "bg-primary text-primary-foreground rounded-full min-h-11 normal-case text-sm font-medium",
    formFieldInput: "border border-input bg-card text-foreground rounded-xl min-h-11",
    footerAction: "bg-secondary py-4 justify-center",
    dividerLine: "bg-border",
    alert: "border border-border bg-secondary rounded-xl",
    otpCodeFieldInput: "border border-input text-foreground",
    formFieldRow: "gap-2",
    main: "gap-5",
  },
};

const AUTH_RETURN_STORAGE_KEY = "valo:auth-return-v1";
const AUTH_RETURN_TTL_MS = 30 * 60 * 1000;

function describeAuthDestination(path: string): string | null {
  if (path.startsWith("/workspace/documents/new")) return "You will go straight to creating your document.";
  if (path.startsWith("/workspace/checker")) return "You will go straight back to your requirements check.";
  if (path.startsWith("/workspace/purchases")) return "You will go straight to your purchases and templates.";
  if (path.startsWith("/services")) return "You will return to the service enquiry form.";
  if (path.startsWith("/workspace/"))
    return "You will return to the page you were opening in your workspace.";
  return null;
}

function AuthFrame({
  children,
  side,
  destination,
}: {
  children: ReactNode;
  side: "in" | "up";
  destination?: string | undefined;
}) {
  const destinationNote = destination ? describeAuthDestination(destination) : null;
  return (
    <div className="grid min-h-[100dvh] min-w-0 w-full bg-background lg:grid-cols-[1fr_1.1fr]">
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-50 focus:rounded-full focus:bg-primary focus:px-4 focus:py-2 focus:text-sm focus:font-medium focus:text-primary-foreground focus:shadow-lg"
      >
        Skip to sign-in form
      </a>
      <aside
        aria-label="About Valo"
        className="relative hidden flex-col justify-between overflow-hidden bg-primary p-12 text-primary-foreground lg:flex"
      >
        <div className="[&_a]:text-primary-foreground">
          <Wordmark />
        </div>
        <div className="max-w-md">
          <p className="eyebrow !text-primary-foreground/85">
            {side === "in" ? "Welcome back" : "A private workspace"}
          </p>
          <p className="font-display mt-4 text-4xl leading-tight">
            Your drafts stay yours. The rules stay sourced.
          </p>
          <p className="mt-5 text-primary-foreground/90 leading-relaxed">
            Signing in, confirming your email address and recovering your account are handled by our sign-in
            provider. Valo never sees your password.
          </p>
          {destinationNote && (
            <p className="mt-4 rounded-xl border border-primary-foreground/20 bg-primary-foreground/10 px-4 py-3 text-sm text-primary-foreground">
              {destinationNote}
            </p>
          )}
        </div>
        {launchedSite() ? null : (
          <p className="text-xs text-primary-foreground/85">Development build. Use made-up details only.</p>
        )}
        <div
          aria-hidden
          className="pointer-events-none absolute -right-24 -top-24 h-96 w-96 rounded-full border border-primary-foreground/10"
        />
        <div
          aria-hidden
          className="pointer-events-none absolute -right-8 top-24 h-64 w-64 rounded-full border border-primary-foreground/10"
        />
      </aside>
      <main
        id="main-content"
        tabIndex={-1}
        className="valo-auth-panel flex min-w-0 w-full flex-col items-center justify-center gap-5 px-4 py-8 outline-none sm:py-12"
      >
        <div className="flex w-full max-w-[440px] items-center justify-between gap-3 lg:hidden">
          <Wordmark />
          <AppLink
            href="/"
            className="inline-flex min-h-11 items-center text-sm font-medium text-primary underline underline-offset-4"
            data-testid="link-auth-back-home"
          >
            ← Back to Valo
          </AppLink>
        </div>
        {destinationNote && (
          <p
            className="w-full max-w-[440px] rounded-xl border border-border bg-secondary/60 px-4 py-3 text-sm text-foreground lg:hidden"
            data-testid="text-auth-destination"
          >
            {destinationNote}
          </p>
        )}
        {children}
        <p className="w-full max-w-[440px] break-words text-center text-xs text-muted-foreground lg:hidden">
          Valo never sees your password.
          {!launchedSite() && " Development build — use made-up details only."}
        </p>
        {side === "up" && (
          <p className="w-full max-w-[440px] break-words text-center text-sm text-muted-foreground">
            Before you create an account, read{" "}
            <AppLink
              href="/privacy"
              className="font-medium text-primary underline underline-offset-4"
              data-testid="link-auth-privacy"
            >
              what Valo does with your data
            </AppLink>
            .
          </p>
        )}
        <p className="w-full max-w-[440px] break-words text-center text-sm text-muted-foreground">
          Cannot sign in, or is your account unverified or suspended? See{" "}
          <Link
            href="/account-access"
            className="font-medium text-primary underline underline-offset-4"
            data-testid="link-auth-access-help"
          >
            Trouble signing in
          </Link>
          .
        </p>
      </main>
    </div>
  );
}

/**
 * What the visitor chose before signing in or up (`?start=` on the address), kept for as long as
 * the page is open: the identity provider moves through steps of its own, which drop it from the
 * address. `after` is where the visitor then starts, handed to the provider; `carry` passes the
 * choice between the sign-in and the sign-up page. Both are empty for a choice the site does not
 * offer, so the provider is never handed an address that came from outside.
 */
const INTERNAL_RETURN_PATH =
  /^\/(?:workspace|staff|services)(?:\/[a-zA-Z0-9_-]+)*(?:\?[a-zA-Z0-9_=&%+.:,-]*)?$/;
function safeReturnPath(raw: string | null): string | undefined {
  if (!raw || raw.includes("..") || raw.startsWith("//") || !INTERNAL_RETURN_PATH.test(raw)) return undefined;
  return raw;
}
function readStoredAuthReturn(): { start: string | null; returnTo: string | null } {
  try {
    const raw = window.sessionStorage.getItem(AUTH_RETURN_STORAGE_KEY);
    if (!raw) return { start: null, returnTo: null };
    const parsed = JSON.parse(raw) as { start?: unknown; returnTo?: unknown; savedAt?: unknown };
    if (typeof parsed.savedAt !== "number" || Date.now() - parsed.savedAt > AUTH_RETURN_TTL_MS) {
      window.sessionStorage.removeItem(AUTH_RETURN_STORAGE_KEY);
      return { start: null, returnTo: null };
    }
    return {
      start: typeof parsed.start === "string" ? parsed.start : null,
      returnTo: typeof parsed.returnTo === "string" ? parsed.returnTo : null,
    };
  } catch {
    /* Storage may be unavailable in private browsing or locked webviews. */
    return { start: null, returnTo: null };
  }
}
function useChosenStart() {
  const [params] = useState(() => {
    const search = new URLSearchParams(window.location.search);
    const urlStart = search.get("start");
    const urlReturn = search.get("returnTo");
    if (urlStart || urlReturn) {
      const validStart = startPath(urlStart) ? urlStart : null;
      const validReturn = safeReturnPath(urlReturn) ?? null;
      try {
        if (validStart || validReturn) {
          window.sessionStorage.setItem(
            AUTH_RETURN_STORAGE_KEY,
            JSON.stringify({ start: validStart, returnTo: validReturn, savedAt: Date.now() }),
          );
        }
      } catch {
        /* Ignore storage errors; URL params still apply for this mount. */
      }
      return { start: urlStart, returnTo: urlReturn };
    }
    return readStoredAuthReturn();
  });
  const chosenStart = startPath(params.start);
  if (chosenStart && params.start) {
    return {
      path: chosenStart,
      after: { forceRedirectUrl: basePath + chosenStart },
      carry: "?start=" + encodeURIComponent(params.start),
    };
  }
  const returned = safeReturnPath(params.returnTo);
  if (returned) {
    return {
      path: returned,
      after: { forceRedirectUrl: basePath + returned },
      carry: "?returnTo=" + encodeURIComponent(returned),
    };
  }
  return { path: "/workspace", after: {}, carry: "" };
}

/**
 * A visitor who is already signed in has no use for a sign-in or sign-up form. They go on to where
 * the form would have sent them: the page for what they chose, or their workspace. A link that
 * leads through sign-up, such as "Create a document" on a public page, so works for them too.
 */
function PastTheForm({ to }: { to: string }) {
  useEffect(() => {
    try {
      window.sessionStorage.removeItem(AUTH_RETURN_STORAGE_KEY);
    } catch {
      /* Ignore storage errors. */
    }
  }, []);
  return (
    <Show when="signed-in">
      <Redirect to={to} />
    </Show>
  );
}

function SignInPage() {
  useDocumentTitle("Sign in — Valo");
  const { path, after, carry } = useChosenStart();
  return (
    <>
      <PastTheForm to={path} />
      <AuthFrame side="in" destination={path !== "/workspace" ? path : undefined}>
        <SignIn
          routing="path"
          path={`${basePath}/sign-in`}
          signUpUrl={`${basePath}/sign-up${carry}`}
          {...after}
        />
      </AuthFrame>
    </>
  );
}

function SignUpPage() {
  useDocumentTitle("Create account — Valo");
  const { path, after, carry } = useChosenStart();
  return (
    <>
      <PastTheForm to={path} />
      <AuthFrame side="up" destination={path !== "/workspace" ? path : undefined}>
        <SignUp
          routing="path"
          path={`${basePath}/sign-up`}
          signInUrl={`${basePath}/sign-in${carry}`}
          {...after}
        />
      </AuthFrame>
    </>
  );
}

function ClerkAccountState({ children }: { children: ReactNode }) {
  const auth = useAuth(),
    user = useUser();
  const { isSignedIn, userId, sessionId, getToken } = auth;
  useEffect(() => {
    if (!isSignedIn || !userId || !sessionId || typeof getToken !== "function") {
      setAuthTokenGetter(null);
      return;
    }
    setAuthTokenGetter((options) =>
      getToken(options?.skipCache ? { skipCache: true } : undefined).catch(() => {
        /* Clerk token lookup failures fall back cleanly to normal session handling. */
        return null;
      }),
    );
    return () => {
      setAuthTokenGetter(null);
    };
  }, [isSignedIn, userId, sessionId, getToken]);
  return (
    <AccountStateBoundary
      identityKey={accountEpochKey(auth, user)}
      sessionKey={userId && sessionId ? `${userId}/${sessionId}` : null}
    >
      {children}
    </AccountStateBoundary>
  );
}

/** Holds a screen's place while its chunk loads: a full screen tall, so nothing below it moves. */
function ScreenLoading() {
  return (
    <div
      role="status"
      aria-busy="true"
      aria-label="Loading"
      className="mx-auto grid min-h-screen max-w-5xl content-start gap-6 px-5 py-12 lg:px-8"
    >
      <Skel className="h-10 w-56" />
      <Skel className="h-44" />
      <Skel className="h-64" />
    </div>
  );
}

function Shell({ children }: { children: ReactNode }) {
  const [location] = useLocation();
  // A fixed public page takes its title from the same list as its server metadata. Signed-in
  // screens and released items' pages set their own.
  useDocumentTitle(publicPages[location]?.title ?? null);
  return (
    <SiteShell>
      <ErrorBoundary resetKey={location}>
        <Suspense fallback={<ScreenLoading />}>{children}</Suspense>
      </ErrorBoundary>
    </SiteShell>
  );
}

function ShellRoutes() {
  const [location] = useLocation();
  // The pages the server renders (decision 0011) are handed to it, from the one list in
  // lib/server-pages.ts; the browser app keeps routes only for its own pages.
  if (isServerPage(location))
    return (
      <Shell>
        <ServerPage />
      </Shell>
    );
  return (
    <Shell>
      <Switch>
        <Route path="/account-access" component={AccountAccess} />
        <Route path="/support" component={Support} />
        <Route path="/unsubscribe" component={Unsubscribe} />
        {!launchedSite() && <Route path="/development" component={Development} />}
        <Route path="/checker" component={Checker} />
        <Route path="/workspace/assessments">
          {() => (
            <RequireAuth title="Saved results">
              <AssessmentsList />
            </RequireAuth>
          )}
        </Route>
        <Route path="/workspace/assessments/:id">
          {(p) => (
            <RequireAuth title="Saved result">
              <AssessmentDetail key={p.id} id={p.id} />
            </RequireAuth>
          )}
        </Route>
        <Route path="/workspace/ai">
          {() => (
            <RequireAuth title="Drafting assistant">
              <AIDraftCompose />
            </RequireAuth>
          )}
        </Route>
        <Route path="/workspace/ai/:id">
          {(p) => (
            <RequireAuth title="Draft preview">
              <AIDraftPreview key={p.id} id={p.id} />
            </RequireAuth>
          )}
        </Route>
        <Route path="/workspace/sales">
          {() => (
            <RequireAuth title="Sales and contacts">
              <SalesPage />
            </RequireAuth>
          )}
        </Route>
        <Route path="/workspace/tasks">
          {() => (
            <RequireAuth title="Tasks">
              <TasksPage />
            </RequireAuth>
          )}
        </Route>
        <Route path="/workspace/reminders">
          {() => (
            <RequireAuth title="Reminders">
              <RemindersPage />
            </RequireAuth>
          )}
        </Route>
        <Route path="/workspace">
          {() => (
            <RequireAuth title="Your workspace">
              <WorkspaceHome />
            </RequireAuth>
          )}
        </Route>
        <Route path="/workspace/documents">
          {() => (
            <RequireAuth title="My documents">
              <DocumentsPage />
            </RequireAuth>
          )}
        </Route>
        {/* Before the editor's route below, which would take "new" for a document's id. */}
        <Route path="/workspace/documents/new">
          {() => (
            <RequireAuth title="New document">
              <NewDocumentPage />
            </RequireAuth>
          )}
        </Route>
        <Route path="/workspace/profile">
          {() => (
            <RequireAuth title="Business profile">
              <ProfilePage />
            </RequireAuth>
          )}
        </Route>
        <Route path="/workspace/checker">
          {() => (
            <RequireAuth title="Check your requirements">
              <Checker />
            </RequireAuth>
          )}
        </Route>
        <Route path="/workspace/notifications">
          {() => (
            <RequireAuth title="Reminders">
              <RemindersPage />
            </RequireAuth>
          )}
        </Route>
        <Route path="/workspace/purchases">
          {() => (
            <RequireAuth title="Purchases and licences">
              <PurchasesPage />
            </RequireAuth>
          )}
        </Route>
        <Route path="/workspace/messages">
          {() => (
            <RequireAuth title="Messages from Valo">
              <MessagesPage />
            </RequireAuth>
          )}
        </Route>
        <Route path="/workspace/account">
          {() => (
            <RequireAuth title="Sign-in and security">
              <AccountPage />
            </RequireAuth>
          )}
        </Route>
        <Route path="/workspace/privacy">
          {() => (
            <RequireAuth title="Your data and privacy requests">
              <PrivacyPage />
            </RequireAuth>
          )}
        </Route>
        <Route path="/workspace/support">
          {() => (
            <RequireAuth title="Support requests">
              <WorkspaceSupportPage />
            </RequireAuth>
          )}
        </Route>
        <Route path="/staff/acceptance">
          {() => (
            <RequireAuth title="Acceptance cases">
              <AcceptanceReview />
            </RequireAuth>
          )}
        </Route>
        <Route path="/staff/privacy">
          {() => (
            <RequireAuth title="Privacy request operations">
              <PrivacyOperations />
            </RequireAuth>
          )}
        </Route>
        <Route path="/staff">
          {() => (
            <RequireAuth title="Staff operations">
              <StaffPage />
            </RequireAuth>
          )}
        </Route>
        <Route path="/workspace/documents/:id">
          {(p) => (
            <RequireAuth title="Document editor">
              <DocumentEditor key={p.id} id={p.id} />
            </RequireAuth>
          )}
        </Route>
        <Route component={NotFound} />
      </Switch>
    </Shell>
  );
}

function ClerkProviderWithRoutes({ nonce }: { nonce?: string | undefined }) {
  const [location, setLocation] = useLocation();
  if (!clerkPubKey) {
    return (
      <main className="mx-auto max-w-2xl px-5 py-16">
        <div role="alert" className="surface p-8">
          <p className="eyebrow">Sign-in unavailable</p>
          <h1 className="font-display mt-2 text-3xl">Account features are not configured</h1>
          <p className="mt-3 text-sm leading-relaxed text-muted-foreground">
            Public pages and guides remain available. Sign-in is currently unavailable on this server.
          </p>
          <div className="mt-6">
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => window.location.assign(basePath || "/")}
            >
              Go to home
            </button>
          </div>
        </div>
      </main>
    );
  }

  return (
    <ClerkProvider
      {...(nonce !== undefined ? { nonce } : {})}
      publishableKey={clerkPubKey}
      {...(clerkProxyUrl ? { proxyUrl: clerkProxyUrl } : {})}
      appearance={clerkAppearance}
      signInUrl={`${basePath}/sign-in`}
      signUpUrl={`${basePath}/sign-up`}
      localization={{
        signIn: { start: { title: "Sign in to Valo", subtitle: "Your private business workspace" } },
        signUp: {
          start: { title: "Create your account", subtitle: "You will be asked to verify your email" },
        },
      }}
      routerPush={(to) => setLocation(stripBase(to))}
      routerReplace={(to) => setLocation(stripBase(to), { replace: true })}
    >
      <ClerkAccountState>
        <Switch>
          <Route path="/sign-in/*?">
            {() => (
              <ErrorBoundary resetKey={location}>
                <SignInPage />
              </ErrorBoundary>
            )}
          </Route>
          <Route path="/sign-up/*?">
            {() => (
              <ErrorBoundary resetKey={location}>
                <SignUpPage />
              </ErrorBoundary>
            )}
          </Route>
          <Route component={ShellRoutes} />
        </Switch>
        <Toaster />
      </ClerkAccountState>
    </ClerkProvider>
  );
}

function App({ nonce }: { nonce?: string | undefined } = {}) {
  return (
    <WouterRouter base={basePath}>
      <ClerkProviderWithRoutes nonce={nonce} />
    </WouterRouter>
  );
}

export default App;
