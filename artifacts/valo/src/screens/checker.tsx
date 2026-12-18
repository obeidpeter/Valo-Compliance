import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Link, useLocation, useSearch } from "wouter";
import { useUser } from "@clerk/react";
import {
  ArrowLeft,
  ArrowRight,
  Check,
  Copy,
  Loader2,
  Printer,
  RotateCcw,
  ShieldCheck,
  UserRound,
} from "lucide-react";
import {
  useGetAssessment,
  useListCheckerRulesInUse,
  usePreviewAssessment,
  usePreviewWorkspaceAssessment,
  useGetWorkspace,
  getGetAssessmentQueryKey,
  getGetWorkspaceQueryKey,
  getListCheckerRulesInUseQueryKey,
  type CheckerFacts,
  type AssessmentResult,
  type PublicItem,
} from "@workspace/api-client-react";
import type { GuidedTemplateId } from "@workspace/valo-core/guided";
import { GUIDED_SPECS_V1 } from "@workspace/valo-core/guided-specs";
import {
  CHECKER_QUESTIONNAIRE,
  RULE_FAMILIES,
  RULE_STEPS,
  checkerQuestion,
  questionsAsked,
  withoutFilledAnswers,
  type RuleFamily,
} from "@workspace/valo-core/checker-questionnaire";
import { AssessmentResultView } from "@/components/assessment-result";
import { StepQuestions, type QuestionContext } from "@/components/checker-question";
import { Review, SavePanel } from "@/components/checker-review";
import { CHECK_TOPICS, CheckerSteps, CheckerTopics } from "@/components/checker-steps";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { NameQuestionsNeedSignIn, RuleQuestions } from "@/components/rule-questions";
import { UnsavedNavigationDialog } from "@/components/unsaved-navigation-dialog";
import { richQuestionTarget, type RichCheckerFacts } from "@/lib/rich-checker";
import { Notice } from "@/components/states";
import { DOCK_BUTTON } from "@/components/site-chrome";
import { basePath } from "@/lib/env";
import { describeError } from "@/lib/describe-error";
import { clearCheckerHandoff, readCheckerHandoff, stashCheckerHandoff } from "@/lib/checker-handoff";
import { CheckerAccountActions } from "@/components/checker-account-actions";
import { useCopiedFlag } from "@/hooks/use-copied-flag";
import { useStartGuided } from "@/hooks/use-start-guided";
import { useToast } from "@/hooks/use-toast";
import { useUnsavedNavigation } from "@/lib/use-unsaved-navigation";
import {
  CHECKER_STEPS,
  EMPTY_FACTS,
  asked,
  factsFromProfile,
  finaliseFacts,
  progressOf,
  stepOf,
  factLabel,
} from "@/lib/checker";
import { parsePastedNairaToKobo, koboToNaira } from "@/lib/naira-text";
import { live } from "@/lib/query-options";
import { lagosToday } from "@/lib/format";
import { followedResult } from "@/lib/recheck";
import { formatRequirementsBrief } from "@/lib/requirements-brief";
import { cn } from "@/lib/utils";
import { useAccountEpoch } from "@/components/account-epoch-context";
import { WorkspaceNav } from "@/components/workspace-nav";
import {
  checkerExampleForPage,
  checkerSectorForPage,
  type CheckerExample,
  type CheckerSectorPrefill,
} from "@/lib/checker-examples";

const STEPS = CHECKER_STEPS.map((step) => step.name);
const REVIEW = STEPS.length - 1;
/** The step that asks about size and turnover, which holds the one box that can hold a mistake. */
const TURNOVER = stepOf("turnoverAmountKobo");
/** The steps that ask rules' questions. */
const RULE_STEP_NUMBERS: ReadonlySet<number> = new Set(Object.values(RULE_STEPS));
/** The control a link to one of the check's own questions moves the focus to: its first answer. */
const questionControl = (answer: string) => (checkerQuestion(answer)?.kind === "amount" ? "amount" : answer);

export default function Checker() {
  const [path] = useLocation();
  const search = useSearch();
  const example = checkerExampleForPage(path, search);
  const sector = example ? undefined : checkerSectorForPage(search);
  return (
    <RequirementsCheck
      key={example?.id ?? (sector ? "sector:" + sector.slug : "own")}
      example={example}
      sector={sector}
    />
  );
}

function RequirementsCheck({
  example,
  sector,
}: {
  example: CheckerExample | undefined;
  sector: CheckerSectorPrefill | undefined;
}) {
  const currentAccount = useAccountEpoch();
  const { toast } = useToast();
  const search = useSearch();
  const [, navigate] = useLocation();
  const { isSignedIn: hasAccountSession } = useUser();
  // A fictional check is public even for an account holder. It cannot prefill, save or carry its
  // answers into the workspace, and it leaves any existing sign-in handoff intact.
  const isSignedIn = !example && hasAccountSession;
  const autoPrefillRequested = useMemo(
    () => new URLSearchParams(search).get("prefill") === "profile",
    [search],
  );
  const fromAssessmentId = useMemo(
    () => new URLSearchParams(search).get("fromAssessment")?.trim() ?? "",
    [search],
  );
  // PRO-003: a check offered after the profile changed says which saved result it follows.
  const follows = useMemo(() => followedResult(search), [search]);
  const autoPrefilled = useRef(false);
  const loadedFromAssessment = useRef<string | null>(null);
  const [loadedPreviousCheck, setLoadedPreviousCheck] = useState(false);
  const [copiedLiveBrief, markCopiedLiveBrief, resetCopiedLiveBrief] = useCopiedFlag();
  const initialFacts = useMemo(
    () => ({
      ...EMPTY_FACTS,
      ...example?.answers,
      ...(sector ? { activities: [sector.activity] } : {}),
    }),
    [example, sector],
  );
  const [facts, setFacts] = useState<RichCheckerFacts>(initialFacts);
  /** The questions the visitor chose "Skip for now" on. A question nobody has touched holds the same
   * "unanswered", and shows nothing chosen. */
  const [skipped, setSkipped] = useState<ReadonlySet<string>>(new Set());
  /** Whether the visitor has answered a question themselves since the page opened, was cleared or
   * was filled in from the profile. */
  const [own, setOwn] = useState(false);
  const [asking, setAsking] = useState<"start-over" | "fill-in" | null>(null);
  const [step, setStep] = useState(example ? REVIEW : 0);
  const [result, setResult] = useState<{ r: AssessmentResult; sig: string; facts: RichCheckerFacts } | null>(
    null,
  );
  const [exploring, setExploring] = useState(false);
  const [phoneAction, setPhoneAction] = useState<HTMLElement | null>(null);
  useEffect(() => {
    setPhoneAction(document.getElementById("checker-phone-action"));
  }, []);
  const [filledIn, setFilledIn] = useState(false);
  const [amountText, setAmountText] = useState("");
  const [amountError, setAmountError] = useState<string | null>(null);
  const [pendingHandoff, setPendingHandoff] = useState<"ready" | "expired" | null>(null);
  const [continueWithoutAnswers, setContinueWithoutAnswers] = useState<string | null>(null);
  useEffect(() => {
    if (!isSignedIn) {
      setPendingHandoff(null);
      return;
    }
    const handoff = readCheckerHandoff();
    if (handoff) setPendingHandoff(handoff === "expired" ? "expired" : "ready");
  }, [isSignedIn]);
  const leavingForAuth = useRef(false);
  const publicPreview = usePreviewAssessment();
  const workspacePreview = usePreviewWorkspaceAssessment();
  const preview = isSignedIn ? workspacePreview : publicPreview;
  const [startingDocId, setStartingDocId] = useState<string | null>(null);
  const guided = useStartGuided(
    (doc) => {
      setStartingDocId(null);
      leavingForAuth.current = true;
      navigate("/workspace/documents/" + doc.id);
    },
    undefined,
    Boolean(isSignedIn),
  );
  const ownedFormIds = useMemo(
    () => new Set((guided.formTemplates.data?.templates ?? []).map((t) => t.templateId)),
    [guided.formTemplates.data?.templates],
  );
  const canStartDocument = isSignedIn
    ? (doc: PublicItem): boolean => {
        const num = doc.templateNumber;
        if (!num || !(num in GUIDED_SPECS_V1)) return false;
        return doc.access === "free" || ownedFormIds.has(num);
      }
    : undefined;
  const onStartDocument = isSignedIn
    ? (doc: PublicItem) => {
        const num = doc.templateNumber;
        if (!num || !(num in GUIDED_SPECS_V1) || guided.pending) return;
        setStartingDocId(doc.id);
        guided.start(num as GuidedTemplateId);
      }
    : undefined;

  const ws = useGetWorkspace({
    query: { enabled: !!isSignedIn, queryKey: getGetWorkspaceQueryKey(), ...live },
  });
  const sourceAssessment = useGetAssessment(fromAssessmentId, {
    query: {
      enabled: Boolean(fromAssessmentId && isSignedIn),
      queryKey: getGetAssessmentQueryKey(fromAssessmentId),
    },
  });
  const profile = isSignedIn ? (ws.data?.profile ?? null) : null;
  // Recheck on return. A rule may be released, withdrawn or expire while this tab is hidden.
  const rulesInUse = useListCheckerRulesInUse({
    query: {
      queryKey: getListCheckerRulesInUseQueryKey(),
      staleTime: 0,
      refetchOnWindowFocus: "always",
      retry: 1,
    },
  });
  const rules = rulesInUse.data?.rules;
  const unavailable = rulesInUse.isError || (!rulesInUse.isPending && !Array.isArray(rules));
  const empty = !unavailable && rules?.length === 0;
  /** The kinds of rule in use, each with its rules' titles. */
  const inUse = useMemo(() => {
    const titles = new Map<RuleFamily, string[]>();
    for (const rule of rules ?? [])
      if (rule.family) titles.set(rule.family, [...(titles.get(rule.family) ?? []), rule.title]);
    return titles;
  }, [rules]);
  /** The kinds of rule whose questions this visitor is asked: the business-name questions ask for
   * names, so only a signed-in visitor is asked them. */
  const families = useMemo(
    () =>
      new Set<RuleFamily>([...inUse.keys()].filter((family) => family !== "businessName" || !!isSignedIn)),
    [inUse, isSignedIn],
  );

  const set = <K extends keyof CheckerFacts>(k: K, v: CheckerFacts[K], chosen = true) => {
    setFacts((o) => ({ ...o, [k]: v }));
    setOwn(true);
    setSkipped((old) => {
      const skip = chosen && v === "unanswered";
      if (skip === old.has(k)) return old;
      const next = new Set(old);
      if (skip) next.add(k);
      else next.delete(k);
      return next;
    });
  };
  const final = useMemo(() => finaliseFacts(facts, families), [facts, families]);
  /** The questions the check asks now, in order, and how many of them the visitor has dealt with. */
  const askedNow = useMemo(() => questionsAsked(final, families), [final, families]);
  const progress = useMemo(
    () => progressOf(facts, skipped, final, askedNow),
    [facts, skipped, final, askedNow],
  );
  const sig = JSON.stringify([final, rulesInUse.data, unavailable, lagosToday()]);
  const stale = !!result && (result.sig !== sig || !!amountError);
  const blocked = stale || preview.isPending || preview.isError || rulesInUse.isFetching;
  /** Answers that only this page holds: starting over would lose them. */
  const mine = own || !!facts.rich;
  const untouched = !mine && !filledIn && !result && step === (example ? REVIEW : 0);
  const navigation = useUnsavedNavigation(
    () => !leavingForAuth.current && (example ? mine && (!result || stale) : mine || !!result),
  );

  function loadHandoff() {
    const handoff = readCheckerHandoff();
    if (!handoff || handoff === "expired") {
      setPendingHandoff("expired");
      return;
    }
    setFacts(handoff.facts);
    setSkipped(new Set(handoff.skipped));
    setAmountText(handoff.amountText);
    const k = parsePastedNairaToKobo(handoff.amountText);
    setAmountError(handoff.amountText.trim() && !k ? "Use digits, with up to two decimal places." : null);
    setOwn(true);
    setFilledIn(false);
    setPendingHandoff(null);
    clearCheckerHandoff();
    const targetStep =
      typeof handoff.returnStep === "number" && handoff.returnStep >= 0 && handoff.returnStep <= REVIEW
        ? handoff.returnStep
        : REVIEW;
    show(targetStep);
  }

  function dismissHandoff() {
    setPendingHandoff(null);
    clearCheckerHandoff();
  }

  function stashForAuth(destination: string) {
    if (!stashCheckerHandoff({ facts, skipped: [...skipped], amountText, returnStep: step })) {
      setContinueWithoutAnswers(destination);
      return;
    }
    leavingForAuth.current = true;
    navigate(destination);
  }

  const fillIn = useCallback(
    (targetStep = 0) => {
      if (!profile) return;
      setFacts((current) => ({
        ...factsFromProfile(profile),
        ...(current.rich ? { factsVersion: current.factsVersion, rich: current.rich } : {}),
      }));
      setSkipped(new Set());
      setOwn(false);
      setAmountText("");
      setAmountError(null);
      setFilledIn(true);
      setStep(targetStep);
    },
    [profile],
  );

  useEffect(() => {
    if (!autoPrefillRequested || autoPrefilled.current || !profile || own || filledIn || fromAssessmentId)
      return;
    autoPrefilled.current = true;
    fillIn(follows ? REVIEW : 0);
  }, [autoPrefillRequested, follows, fromAssessmentId, profile, own, filledIn, fillIn]);

  useEffect(() => {
    if (
      !fromAssessmentId ||
      !isSignedIn ||
      !sourceAssessment.data ||
      loadedFromAssessment.current === fromAssessmentId
    )
      return;
    loadedFromAssessment.current = fromAssessmentId;
    const savedFacts = sourceAssessment.data.facts as RichCheckerFacts;
    // A rule's saved answer that an earlier answer fills is read as filled, so it follows that answer.
    setFacts(withoutFilledAnswers({ ...EMPTY_FACTS, ...savedFacts }));
    setSkipped(new Set());
    setAmountText(koboToNaira(savedFacts.turnoverAmountKobo ?? null));
    setAmountError(null);
    setOwn(true);
    setFilledIn(false);
    setLoadedPreviousCheck(true);
    setStep(REVIEW);
  }, [fromAssessmentId, isSignedIn, sourceAssessment.data]);

  function reset() {
    setFacts(initialFacts);
    setSkipped(new Set());
    setOwn(false);
    setAmountText("");
    setAmountError(null);
    setResult(null);
    setExploring(false);
    resetCopiedLiveBrief();
    setFilledIn(false);
    setPendingHandoff(null);
    if (!example) clearCheckerHandoff();
    publicPreview.reset();
    workspacePreview.reset();
    show(example ? REVIEW : 0);
  }

  function run() {
    if (preview.isPending || amountError || rulesInUse.isFetching) return;
    resetCopiedLiveBrief();
    const body = { facts: final, asOfDate: lagosToday() };
    preview.mutate(
      { data: body },
      {
        onSuccess: (r) => {
          // Capture the submitted answers, even if the visitor edits them before the response.
          if (currentAccount()) {
            setResult({ r, sig, facts: body.facts });
            requestAnimationFrame(() => {
              const target = document.getElementById("checker-results");
              target?.scrollIntoView({ behavior: "smooth", block: "start" });
              target?.focus({ preventScroll: true });
            });
          }
        },
      },
    );
  }

  /** Moves the focus to the first of these elements that can take it, or else to the step. */
  function focusFirst(ids: readonly (string | undefined)[]) {
    requestAnimationFrame(() => {
      for (const id of ids) {
        const element = id ? document.getElementById(id) : null;
        if (element && !element.matches(":disabled")) {
          element.focus();
          return;
        }
      }
      const panel = document.getElementById("checker-step");
      panel?.focus({ preventScroll: true });
      panel?.scrollIntoView({ block: "start" });
    });
  }

  /** Shows a step and moves the focus to it, or to one of its questions. */
  function show(n: number, field?: string) {
    const target = field ? richQuestionTarget(field) : undefined;
    setStep(target?.step ?? n);
    focusFirst(
      target
        ? [target.id, target.fallbackId]
        : field && checkerQuestion(field)
          ? [questionControl(field)]
          : [],
    );
  }

  /** Shows one of the check's own questions, from a rule's answer that it fills. */
  function goToQuestion(answer: string) {
    show(stepOf(answer), answer);
  }

  function go(n: number, field?: string) {
    const nextStep = (field ? richQuestionTarget(field)?.step : undefined) ?? n;
    if (step === TURNOVER && nextStep > TURNOVER && amountText && amountError) {
      const amountInput = document.getElementById("amount");
      amountInput?.scrollIntoView({ block: "center" });
      amountInput?.focus();
      return;
    }
    show(n, field);
  }

  /** Shows a topic's step, from the topics above the check, and moves the focus to the heading of its
   * questions, or of the sign-in they need. While the turnover step holds an amount that cannot be
   * read, a topic on a later step goes through `go`, which stays there and moves the focus to the
   * amount. */
  function pickTopic(family: RuleFamily) {
    const n = RULE_STEPS[family];
    if (step === TURNOVER && n > TURNOVER && amountText && amountError) {
      go(n);
      return;
    }
    setStep(n);
    focusFirst([families.has(family) ? "rich-" + family + "-summary" : "rule-businessName-sign-in"]);
  }

  const err = preview.error ? describeError(preview.error) : null;
  const showQuestions =
    !rulesInUse.isPending && ((!empty && (!unavailable || !example)) || exploring || mine || !!result);
  const runDisabled = preview.isPending || !!amountError || rulesInUse.isFetching;
  const nextDisabled = step === TURNOVER && !!amountError;
  const runLabel = empty
    ? "Review coverage gaps"
    : result
      ? "Check again"
      : example
        ? "Check example requirements"
        : "Check my requirements";
  const lastYear = Number(lagosToday().slice(0, 4)) - 1;
  /** What every question takes from the page: the answers, which were skipped, and where an answer
   * goes. */
  const questions: QuestionContext = {
    facts,
    skipped,
    asked: (answer) => asked(facts, answer),
    onAnswer: (answer, value, chosen) => set(answer as keyof CheckerFacts, value as never, chosen),
    amount: {
      text: amountText,
      error: amountError,
      onChange: (text) => {
        setAmountText(text);
        const kobo = parsePastedNairaToKobo(text);
        setAmountError(text.trim() && !kobo ? "Use digits, with up to two decimal places." : null);
        set("turnoverAmountKobo", kobo);
      },
    },
    lastYear,
  };

  const frame = "mx-auto max-w-6xl px-5 py-5 sm:py-10 lg:py-14 lg:px-8";
  const introduction = (
    <>
      {/* Inside the workspace this is a page of its Requirements section; elsewhere it shows nothing. */}
      <WorkspaceNav />
      {phoneAction &&
        createPortal(
          showQuestions ? (
            <button
              type="button"
              className={DOCK_BUTTON + " btn-primary"}
              onClick={() => (step === REVIEW ? run() : go(step + 1))}
              disabled={step === REVIEW ? runDisabled : nextDisabled}
              data-testid="button-dock-step"
            >
              {step === REVIEW ? runLabel : "Next step"}
            </button>
          ) : (
            <a
              href={basePath + "/compliance"}
              className={DOCK_BUTTON + " btn-ink"}
              data-testid="link-dock-compliance"
            >
              Browse requirements
            </a>
          ),
          phoneAction,
        )}
      <header className="reveal border-b border-border pb-4 sm:pb-6">
        <h1 className="font-display text-3xl leading-[1.08] sm:text-5xl">
          {example ? example.title : "Check your requirements"}
        </h1>
        {rulesInUse.isPending ? (
          <p role="status" className="mt-4">
            Checking available topics…
          </p>
        ) : empty || unavailable ? (
          <div className="mt-4 max-w-2xl space-y-3" data-testid="checker-availability">
            <p role="status">
              {unavailable
                ? "We couldn’t load the available topics. Some questions may be missing."
                : "Personalised checks are being prepared. You can read the guides and official sources now."}
            </p>
            <p className="text-sm text-muted-foreground">
              {empty && "No rules are active. This does not mean you are exempt. "}
              {example && "This fictional example may have no matching result."}
            </p>
            <div className="flex flex-wrap items-center gap-3">
              <a className="font-medium text-primary underline" href={basePath + "/compliance"}>
                Browse business requirements
              </a>
              <a className="font-medium text-primary underline" href={basePath + "/industries"}>
                Browse industries
              </a>
              <a className="font-medium text-primary underline" href={basePath + "/library?type=template"}>
                Browse templates
              </a>
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={() => void rulesInUse.refetch()}
                disabled={rulesInUse.isFetching}
                data-testid="button-retry-coverage"
              >
                {rulesInUse.isFetching ? "Checking…" : "Try again"}
              </button>
            </div>
            {!showQuestions && !example && (
              <button
                type="button"
                className="text-sm font-medium text-primary underline underline-offset-4"
                data-testid="button-explore-questions"
                onClick={() => {
                  setExploring(true);
                  show(step);
                }}
              >
                Review questions without a personalised result
              </button>
            )}
          </div>
        ) : example ? (
          <div className="mt-4 max-w-2xl space-y-3">
            <p className="text-lg leading-relaxed text-muted-foreground">
              Fictional example. {example.summary} Change any of the suggested answers, then run the check.
            </p>
            <Link
              href="/checker"
              className="inline-flex items-center gap-2 font-medium text-primary underline underline-offset-4"
            >
              Start a check for my own business <ArrowRight className="h-4 w-4" aria-hidden="true" />
            </Link>
          </div>
        ) : (
          <p className="mt-2 max-w-2xl leading-relaxed text-muted-foreground">
            {inUse.size > 0 ? (
              <>
                Available topics include{" "}
                {new Intl.ListFormat("en-NG", { type: "conjunction" }).format(
                  RULE_FAMILIES.filter((family) => inUse.has(family)).map((family) =>
                    CHECK_TOPICS[family].name.toLowerCase(),
                  ),
                )}
                .
              </>
            ) : (
              "Check the topics listed below."
            )}
            {!isSignedIn &&
              (inUse.has("businessName")
                ? " Business names need sign-in."
                : " You can start without an account.")}
          </p>
        )}
        {!rulesInUse.isPending && (!example || (!unavailable && !!rules?.length)) && (
          <details
            className="mt-2 max-w-3xl text-sm"
            key={empty || unavailable ? "browse" : "active"}
            open={empty || unavailable}
            data-testid="checker-topics"
          >
            <summary className="min-h-10 cursor-pointer py-2 font-medium text-primary">
              {empty || unavailable ? "Browse topics and guides" : "What this covers and what it leaves out"}
            </summary>
            {!example && (
              <section
                className="mb-4 mt-1"
                aria-label="Topics and availability"
                data-testid="checker-coverage"
              >
                <CheckerTopics
                  unavailable={unavailable}
                  inUse={inUse}
                  families={families}
                  basePath={basePath}
                  onPick={pickTopic}
                />
                {!!rules?.length && !unavailable && (
                  <p className="mt-2 text-sm text-muted-foreground">
                    The check adapts as you answer. Jump to a topic or start below. A topic may cover only
                    part of an obligation.
                  </p>
                )}
              </section>
            )}
            {!unavailable && !!rules?.length && (
              <>
                <ul className="my-2 list-disc pl-5">
                  {rules.map((rule) => (
                    <li key={rule.ruleId}>
                      {rule.title}
                      {rule.family === "businessName" && !isSignedIn && " (sign in to answer name questions)"}
                    </li>
                  ))}
                </ul>
                <p>
                  Only these topics are checked. For other requirements,{" "}
                  <a className="underline" href={basePath + "/compliance"}>
                    read the guides and official sources
                  </a>
                  .
                </p>
              </>
            )}
          </details>
        )}
      </header>
    </>
  );
  if (!showQuestions) return <div className={frame}>{introduction}</div>;
  return (
    <div className={frame}>
      {introduction}
      {fromAssessmentId && isSignedIn && sourceAssessment.isLoading && !loadedPreviousCheck && (
        <p role="status" className="mt-6 flex items-center gap-2 text-sm text-muted-foreground">
          <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
          Loading answers from your earlier saved check…
        </p>
      )}
      {fromAssessmentId && isSignedIn && sourceAssessment.isError && !loadedPreviousCheck && (
        <Notice className="mt-6" title="Could not load that earlier saved check">
          {describeError(sourceAssessment.error).message} You can try again or answer the questions below from
          scratch.
          <div className="mt-3">
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              onClick={() => void sourceAssessment.refetch()}
            >
              Try again
            </button>
          </div>
        </Notice>
      )}
      {loadedPreviousCheck && (
        <Notice className="mt-6" tone="forest" title="Loaded from your earlier saved check">
          Edit any answer below, then select <strong>Check my requirements</strong> to see what changes. Your
          earlier saved result stays untouched so you can compare both afterward.
        </Notice>
      )}
      {sector && !example && !loadedPreviousCheck && (
        <Notice className="mt-6" tone="forest" title={`Started from ${sector.label}`}>
          We pre-filled your business activity as <strong>{sector.label}</strong> on Step 2. All other
          questions stay blank for you to answer, and you can edit or remove this activity anytime.
        </Notice>
      )}

      <UnsavedNavigationDialog
        open={navigation.blocked}
        busy={preview.isPending}
        title="Leave your requirements answers?"
        description="This page holds your unsaved answers and any result. Stay here to keep them, or leave and discard them."
        onStay={navigation.stay}
        onDiscard={navigation.proceed}
      />
      <ConfirmDialog
        open={continueWithoutAnswers !== null}
        title="This browser could not keep your answers"
        keep="Stay on this check"
        confirm="Continue without my answers"
        onKeep={() => setContinueWithoutAnswers(null)}
        onConfirm={() => {
          if (!continueWithoutAnswers) return;
          leavingForAuth.current = true;
          navigate(continueWithoutAnswers);
        }}
        testId="dialog-handoff-unavailable"
      >
        <p>
          Your answers are still on this page. If you continue to your account, you will need to enter them
          again.
        </p>
      </ConfirmDialog>
      {isSignedIn && pendingHandoff === "expired" && !mine && !filledIn && (
        <Notice className="mt-6" title="Your earlier answers are no longer available">
          This tab keeps answers for up to 30 minutes during sign-in. Start with the questions below.
        </Notice>
      )}
      {isSignedIn && pendingHandoff === "ready" && !mine && !filledIn && (
        <div className="mt-6" data-testid="notice-checker-handoff">
          <Notice tone="ink" title="Your earlier answers are ready to load">
            You answered these questions before signing in. Load them here to check and save your result, or
            dismiss them to start fresh.
            <div className="mt-3 flex flex-wrap gap-2">
              <button
                type="button"
                className="btn btn-primary btn-sm"
                onClick={loadHandoff}
                data-testid="button-load-handoff"
              >
                Load my answers
              </button>
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={dismissHandoff}
                data-testid="button-dismiss-handoff"
              >
                Dismiss
              </button>
            </div>
          </Notice>
        </div>
      )}
      {isSignedIn && (ws.isLoading || profile) && (
        <div className="mt-4">
          {ws.isLoading ? (
            <span className="pill pill-ink">
              <Loader2 className="h-3 w-3 animate-spin" />
              Loading your business profile
            </span>
          ) : (
            <button
              type="button"
              className="btn btn-ghost btn-sm !h-auto !whitespace-normal py-2 text-left"
              onClick={() => (own ? setAsking("fill-in") : fillIn())}
              data-testid="button-prefill"
            >
              <UserRound className="h-4 w-4 shrink-0" />
              {filledIn ? "Fill in again from my business profile" : "Fill in from my business profile"}
            </button>
          )}
          <p
            role="status"
            className="text-sm text-muted-foreground [&:not(:empty)]:mt-3"
            data-testid="status-filled-in"
          >
            {filledIn && !own ? "Filled in from your business profile." : ""}
          </p>
        </div>
      )}

      <ConfirmDialog
        open={asking === "start-over"}
        title={example ? "Restore the example answers?" : "Start over?"}
        keep="Keep my answers"
        confirm={example ? "Restore example answers" : "Clear my answers"}
        onKeep={() => setAsking(null)}
        onConfirm={() => {
          setAsking(null);
          reset();
        }}
      >
        <p>
          {example
            ? "This returns the check to the original fictional answers and clears any result."
            : `This clears every answer on this page${result ? " and the results below it" : ""}. It cannot be undone.`}
        </p>
        {isSignedIn && <p className="mt-2">Anything you have already saved stays in your workspace.</p>}
      </ConfirmDialog>
      <ConfirmDialog
        open={asking === "fill-in"}
        title="Replace your answers?"
        keep="Keep my answers"
        confirm="Use my profile's answers"
        onKeep={() => setAsking(null)}
        onConfirm={() => {
          setAsking(null);
          fillIn();
        }}
      >
        <p>
          This replaces the answers you gave on this page with the ones in your business profile. Your answers
          to the questions asked for particular requirements are kept.
        </p>
      </ConfirmDialog>

      <div className="mt-4 grid items-start gap-5 sm:mt-6 lg:grid-cols-[14rem_1fr] lg:gap-8">
        <section
          id="checker-step"
          tabIndex={-1}
          className="surface min-w-0 scroll-mt-20 p-4 outline-none sm:p-8 lg:col-start-2 lg:row-start-1"
          aria-label={STEPS[step]}
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="eyebrow">
              Step {step + 1} of {STEPS.length}
            </p>
            <a
              href="#checker-steps"
              className="inline-flex min-h-11 items-center rounded-sm px-1 text-sm font-medium text-primary underline underline-offset-4 lg:hidden"
            >
              All steps
            </a>
          </div>
          <div className="mt-2 grid grid-cols-6 gap-1 lg:hidden" aria-hidden="true">
            {STEPS.map((name, idx) => (
              <span
                key={name}
                className={cn(
                  "h-1.5 rounded-full transition-colors",
                  idx === step
                    ? "bg-primary"
                    : progress.stepsDone[idx] || idx < step
                      ? "bg-primary/45"
                      : "bg-secondary",
                )}
              />
            ))}
          </div>
          <h2 className="font-display mt-2 text-2xl sm:text-3xl">{STEPS[step]}</h2>
          <p className="mt-1 text-sm text-muted-foreground" data-testid="status-checker-progress">
            {progress.answered} of {progress.asked} questions answered
          </p>
          <div className="mt-4 grid gap-6 sm:mt-6 sm:gap-8">
            <StepQuestions questions={CHECKER_QUESTIONNAIRE[step]?.questions ?? []} context={questions} />
            {step === 0 && !isSignedIn && !inUse.has("businessName") && (
              <p className="hint">We never ask for your business name here.</p>
            )}
            {RULE_FAMILIES.filter((family) => RULE_STEPS[family] === step && inUse.has(family)).map(
              (family) =>
                families.has(family) ? (
                  <RuleQuestions
                    key={family}
                    family={family}
                    titles={inUse.get(family) ?? []}
                    facts={facts}
                    sent={final}
                    onChange={setFacts}
                    onGoTo={goToQuestion}
                  />
                ) : example ? null : (
                  <NameQuestionsNeedSignIn
                    key={family}
                    titles={inUse.get(family) ?? []}
                    onKeep={stashForAuth}
                  />
                ),
            )}
            {unavailable && RULE_STEP_NUMBERS.has(step) && (
              <Notice title="Some questions could not be loaded">
                You can continue with the general questions or try loading the topics again above.
              </Notice>
            )}
            {step === REVIEW && (
              <>
                <p className="text-sm leading-relaxed text-muted-foreground">
                  You can change any answer, or leave it as it is. Where an answer is missing, your results
                  say what more is needed. Results come from published rules checked against official sources.
                </p>
                <Review sent={final} asked={askedNow} onEdit={go} />
              </>
            )}
          </div>

          <div className="mt-8 flex flex-wrap items-center justify-between gap-3 border-t border-border pt-5">
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              onClick={() => go(step - 1)}
              disabled={step === 0}
              data-testid="button-back"
            >
              <ArrowLeft className="h-4 w-4" />
              Back
            </button>
            {step < REVIEW ? (
              <div className="flex flex-wrap items-center gap-2">
                {result && (
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    onClick={() => go(REVIEW)}
                    data-testid="button-back-to-review"
                  >
                    Back to review
                  </button>
                )}
                <button
                  type="button"
                  className="btn btn-primary"
                  onClick={() => go(step + 1)}
                  disabled={nextDisabled}
                  data-testid="button-next"
                >
                  Continue
                  <ArrowRight className="h-4 w-4" aria-hidden="true" />
                </button>
              </div>
            ) : (
              <button
                type="button"
                className="btn btn-primary"
                onClick={run}
                disabled={runDisabled}
                data-testid="button-run"
              >
                {preview.isPending && <Loader2 className="h-4 w-4 animate-spin" />}
                {runLabel}
              </button>
            )}
          </div>
        </section>

        <div className="min-w-0 empty:hidden lg:col-start-2 lg:row-start-2">
          {err && (
            <p
              role="alert"
              className="mt-4 rounded-xl bg-destructive/10 px-4 py-3 text-sm text-destructive"
              data-testid="status-preview-error"
            >
              {err.message} Your answers are still here. Return to the review step to try again.
            </p>
          )}

          {preview.isPending && !result && (
            <div className="mt-8 grid gap-3" role="status">
              <p>Checking your answers against published rules…</p>
              <div className="h-28 animate-pulse rounded-2xl bg-muted" />
              <div className="h-28 animate-pulse rounded-2xl bg-muted" />
            </div>
          )}

          {result && (
            <section
              id="checker-results"
              tabIndex={-1}
              className={cn("mt-10 scroll-mt-24 outline-none", blocked && "no-print")}
              aria-live="polite"
              aria-label="Results"
            >
              <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
                <div className="flex flex-wrap items-center gap-3">
                  <h2 className="font-display text-3xl">{example ? "Example results" : "Results"}</h2>
                  {stale && (
                    <span className="pill pill-ochre" data-testid="status-stale">
                      Answers or available topics changed. Check again before using this result.
                    </span>
                  )}
                </div>
                <div className="no-print flex flex-wrap gap-2">
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm"
                    disabled={blocked}
                    onClick={async () => {
                      const brief = formatRequirementsBrief({
                        result: result.r,
                        facts: result.facts as unknown as Record<string, unknown>,
                      });
                      try {
                        await navigator.clipboard.writeText(brief);
                        markCopiedLiveBrief();
                      } catch {
                        toast({
                          variant: "destructive",
                          title: "Could not copy summary",
                          description: "Clipboard access is unavailable here. Use Print / PDF instead.",
                        });
                      }
                    }}
                    data-testid="button-copy-live-brief"
                  >
                    {copiedLiveBrief ? (
                      <Check className="h-4 w-4" aria-hidden="true" />
                    ) : (
                      <Copy className="h-4 w-4" aria-hidden="true" />
                    )}
                    {copiedLiveBrief ? "Copied summary" : "Copy summary"}
                  </button>
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm"
                    disabled={blocked}
                    onClick={() => window.print()}
                    data-testid="button-print-live-result"
                  >
                    <Printer className="h-4 w-4" aria-hidden="true" />
                    Print / PDF
                  </button>
                </div>
              </div>
              {guided.error && (
                <p
                  role="alert"
                  className="mb-4 rounded-xl bg-destructive/10 px-4 py-3 text-sm text-destructive"
                  data-testid="status-start-document-error"
                >
                  {describeError(guided.error).message}
                </p>
              )}
              <AssessmentResultView
                result={result.r}
                canStartDocument={canStartDocument}
                onStartDocument={onStartDocument}
                startingDocumentId={guided.pending ? startingDocId : null}
                // oxlint-disable-next-line react/no-unstable-nested-components -- a render function the result calls, not a component
                questionAction={(field) => {
                  const target = richQuestionTarget(field);
                  const step = target
                    ? families.has(target.section)
                      ? target.step
                      : null
                    : checkerQuestion(field)
                      ? stepOf(field)
                      : null;
                  return step === null ? null : (
                    <button
                      type="button"
                      className="btn btn-ghost btn-sm"
                      aria-label={`Review ${factLabel(field)}`}
                      onClick={() => go(step, field)}
                    >
                      Review answer
                    </button>
                  );
                }}
                onQuestion={(field) => {
                  const target = richQuestionTarget(field);
                  if (target && !families.has(target.section)) {
                    document
                      .getElementById("rule-" + target.section + "-sign-in")
                      ?.scrollIntoView({ behavior: "smooth", block: "center" });
                    return;
                  }
                  go(target?.step ?? stepOf(field), field);
                }}
              />
              {isSignedIn ? (
                <SavePanel
                  key={result.r.resultHash}
                  facts={result.facts}
                  profileRevision={ws.data?.profileRevision ?? 0}
                  hasProfile={!!profile}
                  stale={blocked}
                  follows={follows}
                />
              ) : example ? (
                <Link href="/checker" className="btn btn-primary mt-6">
                  Check my own business <ArrowRight className="h-4 w-4" aria-hidden="true" />
                </Link>
              ) : (
                <Notice className="mt-6" tone="ink" title="Want to keep this?">
                  Nothing here has been saved yet. With an account you can save this result and turn it into
                  tasks. Use the same browser tab to sign in within 30 minutes, then choose Load my answers.
                  <div className="mt-3">
                    <CheckerAccountActions suffix="keep-answers" onContinue={stashForAuth} />
                  </div>
                </Notice>
              )}
            </section>
          )}
        </div>
        <div
          id="checker-steps"
          tabIndex={-1}
          className="min-w-0 scroll-mt-20 lg:col-start-1 lg:row-start-1 lg:row-span-2"
        >
          <h2 className="mb-2 font-semibold lg:sr-only">All steps</h2>
          <CheckerSteps steps={STEPS} step={step} stepsDone={progress.stepsDone} onPick={go} />
          <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-border pt-3">
            {isSignedIn && !ws.isLoading && !ws.isError && !profile && (
              <Link
                href="/workspace/profile"
                className="btn btn-ghost btn-sm !h-auto !whitespace-normal py-2 text-left"
              >
                Add a business profile to fill these in for you
              </Link>
            )}
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              onClick={() => (mine ? setAsking("start-over") : reset())}
              disabled={untouched}
              data-testid="button-reset"
            >
              <RotateCcw className="h-4 w-4" />
              {example ? "Restore example answers" : "Start over"}
            </button>
          </div>
          {!isSignedIn && !example && (
            <p
              className="mt-3 flex items-start gap-2 text-sm text-muted-foreground"
              data-testid="text-anonymous"
            >
              <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0" />
              If you choose to sign in and keep your answers, this tab holds them for up to 30 minutes.
            </p>
          )}
        </div>
      </div>
    </div>
  );
}
