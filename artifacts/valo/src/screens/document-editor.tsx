import { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from "react";
import { Link } from "wouter";
import { useQueryClient } from "@tanstack/react-query";
import {
  Check,
  Columns2,
  Copy,
  CopyPlus,
  Download,
  List,
  Pilcrow,
  Printer,
  Redo2,
  Save,
  Share2,
  Table2,
  Undo2,
} from "lucide-react";
import {
  useGetDocument,
  getDocument,
  useGetDocumentForm,
  getGetDocumentFormQueryKey,
  useListDocumentRevisions,
  useListDocuments,
  useSaveDocument,
  getGetDocumentQueryKey,
  getListDocumentRevisionsQueryKey,
  getListDocumentsQueryKey,
  type BusinessDocument,
  type CanonicalDocument,
  type DocumentBlock,
  type DocumentBlockType,
} from "@workspace/api-client-react";
import { ErrorState, Notice, Skel } from "@/components/states";
import { FIELD_LABELS, describeError, finishedFileState, missingFieldItems, newBlockId } from "@/lib/api";
import { suggestedDocumentTitle } from "@/lib/document-list-helpers";
import { anotherFormLike, anotherLike } from "@/lib/document-copy";
import {
  applyCustomerDetailsToGuided,
  applyIssuerDetailsToGuided,
  extractReusableCustomerDetails,
  extractReusableIssuerDetails,
  formatDocumentPlainText,
  formatDocumentShareSummary,
} from "@/lib/guided-prefill";
import { cn } from "@/lib/utils";
import { Breadcrumbs } from "@/components/breadcrumbs";
import { DocumentEditionNotice, useDocumentEditions } from "@/components/document-edition";
import { DocumentExports } from "@/components/document-exports";
import { BlockEditor, SaveIndicator, type SaveState } from "@/components/document-editor-blocks";
import { DocumentTools } from "@/components/document-tools";
import { ReviewMessage } from "@/components/review-message";
import { DocPreview } from "@/components/document-preview";
import { DocumentRevisionsCard } from "@/components/document-revisions-card";
import { MakeAnother } from "@/components/make-another";
import { FinancialFields } from "@/components/financial-fields";
import { synchronizeFinancialBlocks } from "@workspace/valo-core/money";
import type { FinancialInput } from "@workspace/api-client-react";
import { useUnsavedNavigation } from "@/lib/use-unsaved-navigation";
import { useOnlineStatus } from "@/hooks/use-online-status";
import { UnsavedNavigationDialog } from "@/components/unsaved-navigation-dialog";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { GuidedFields } from "@/components/guided-fields";
import { GUIDED_SPECS_V1 } from "@workspace/valo-core/guided-specs";
import {
  GUIDED_PREFIX,
  guidedDataFromBlocks,
  compileGuidedContent,
} from "@workspace/valo-core/guided-runtime";
import type { GuidedData, GuidedTemplateId } from "@workspace/valo-core/guided";
import { parseFormText } from "@workspace/valo-core/form-text";
import { formDocumentContent } from "@workspace/valo-core/guided-runtime-v2";
import { GUIDED_SPECS_V2 } from "@workspace/valo-core/guided-specs-v2";
import { GUIDED_V2_PREFIX, type GuidedDataV2 } from "@workspace/valo-core/guided-v2";
import { formViewV1, formViewV2, type FormValue } from "@/lib/form-view";

import { useAccountEpoch } from "@/components/account-epoch-context";
import {
  planDocumentSave,
  afterDocumentSave,
  checkConflictVersion,
  snapshotKey as ser,
  type Snapshot,
} from "@/lib/document-save";
/** A question put to the customer before something they entered is discarded: what would be lost,
 * the button that keeps it, the button that goes ahead, and what going ahead does. */
type Asking = { title: string; body: string; keep: string; confirm: string; run: () => void };

const AUTOSAVE_MS = 1400;

export default function DocumentEditor({ id }: { id: string }) {
  const qc = useQueryClient();
  const currentSession = useAccountEpoch();
  const doc = useGetDocument(id, { query: { enabled: !!id, queryKey: getGetDocumentQueryKey(id) } });
  // Where the template edition this document was made from stands now (docs/architecture/editions.md).
  const editions = useDocumentEditions(!!id);
  const revs = useListDocumentRevisions(id, {
    query: { enabled: !!id, queryKey: getListDocumentRevisionsQueryKey(id) },
  });
  const otherDocs = useListDocuments({
    query: { enabled: !!id, queryKey: getListDocumentsQueryKey() },
  });
  // A form document (forms v2) fills the wording of the released edition it was started with,
  // which never changes, so it is read once.
  const formRecord = doc.data?.form ?? null;
  const formWording = useGetDocumentForm(id, {
    query: {
      enabled: !!id && Boolean(formRecord),
      queryKey: getGetDocumentFormQueryKey(id),
      staleTime: Infinity,
    },
  });
  const formText = useMemo(() => {
    try {
      return formWording.data ? parseFormText(formWording.data.formText) : null;
    } catch {
      // Released wording was read with the same grammar when it was saved; if it cannot be read
      // here, the document says its wording could not be loaded.
      return null;
    }
  }, [formWording.data]);
  const saveMut = useSaveDocument();
  const mutateRef = useRef(saveMut.mutate);
  mutateRef.current = saveMut.mutate;

  const [title, setTitle] = useState("");
  const [content, setContent] = useState<CanonicalDocument | null>(null);
  const deferredContent = useDeferredValue(content);
  const reusableDocCandidates = useMemo(
    () =>
      (otherDocs.data ?? [])
        .filter((candidate) => candidate.id !== id)
        .map((candidate) => ({
          doc: candidate,
          issuer: extractReusableIssuerDetails(candidate),
          customer: extractReusableCustomerDetails(candidate),
        })),
    [otherDocs.data, id],
  );
  const parsedGuidedState = useMemo(() => {
    if (!content) return { guided: null as ReturnType<typeof guidedDataFromBlocks>, guidedError: "" };
    try {
      return { guided: guidedDataFromBlocks(content.blocks), guidedError: "" };
    } catch {
      return {
        guided: null as ReturnType<typeof guidedDataFromBlocks>,
        guidedError:
          "This document's saved questions cannot be loaded safely. Restore an earlier version rather than removing its questions.",
      };
    }
  }, [content]);
  const activeFormAnswers = content?.formAnswers as GuidedDataV2 | undefined;
  const activeFormSpec = activeFormAnswers
    ? GUIDED_SPECS_V2[activeFormAnswers.templateId as GuidedTemplateId]
    : undefined;
  const memoizedFormView = useMemo(
    () => (activeFormSpec ? formViewV2(activeFormSpec) : undefined),
    [activeFormSpec],
  );
  const memoizedV1View = useMemo(
    () =>
      parsedGuidedState.guided ? formViewV1(GUIDED_SPECS_V1[parsedGuidedState.guided.templateId]) : undefined,
    [parsedGuidedState.guided],
  );
  const memoizedMissing = useMemo(
    () => (content ? missingFieldItems(content, formText) : []),
    [content, formText],
  );
  const memoizedFinishedFile = useMemo(
    () => (content ? finishedFileState(content, formText) : "incomplete"),
    [content, formText],
  );
  const activeAnswering: FormValue | null = activeFormAnswers
    ? memoizedFormView && formText
      ? activeFormAnswers
      : null
    : parsedGuidedState.guided;
  const answeringTemplateKey = activeAnswering
    ? `${activeAnswering.schemaVersion ?? 1}:${activeAnswering.templateId}`
    : "";
  // Applicable labels depend only on the active template's field schema, not on keystrokes inside values.
  const activeAnsweringRef = useRef<FormValue | null>(null);
  activeAnsweringRef.current = activeAnswering;
  const memoizedReusableSources = useMemo(() => {
    const sample = activeAnsweringRef.current;
    if (!answeringTemplateKey || !sample) return [];
    return reusableDocCandidates
      .map(({ doc: candidate, issuer }) => ({
        doc: candidate,
        details: issuer,
        applicable: applyIssuerDetailsToGuided(sample, issuer).appliedLabels,
      }))
      .filter((entry) => entry.applicable.length > 0);
  }, [reusableDocCandidates, answeringTemplateKey]);
  const memoizedReusableCustomers = useMemo(() => {
    const sample = activeAnsweringRef.current;
    if (!answeringTemplateKey || !sample) return [];
    const seen = new Set<string>();
    const out: {
      key: string;
      label: string;
      details: ReturnType<typeof extractReusableCustomerDetails>;
    }[] = [];
    for (const { customer: details } of reusableDocCandidates) {
      const applicable = applyCustomerDetailsToGuided(sample, details).appliedLabels;
      const name = details.recipientName?.trim();
      if (!applicable.length || !name) continue;
      const key = `${name.toLowerCase()}|${(details.recipientAddress ?? "").trim().toLowerCase()}`;
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({
        key,
        label: details.recipientAddress
          ? `${name} — ${details.recipientAddress.split("\n")[0]!.slice(0, 40)}`
          : name,
        details,
      });
    }
    return out;
  }, [reusableDocCandidates, answeringTemplateKey]);
  const [tab, setTab] = useState<"edit" | "preview">("edit");
  const [splitPreview, setSplitPreview] = useState(false);
  const [state, setState] = useState<SaveState>("idle");
  const stateRef = useRef<SaveState>(state);
  stateRef.current = state;
  const [errMsg, setErrMsg] = useState("");
  const [conflictRev, setConflictRev] = useState<number | null>(null);
  const [conflictMessage, setConflictMessage] = useState("");
  const [resolving, setResolving] = useState(false);
  const conflictRead = useRef<AbortController | null>(null);
  const financialEdits = useRef(0);
  const [history, setHistory] = useState<Snapshot[]>([]);
  const historyRef = useRef<Snapshot[]>([]);
  const [redoStack, setRedoStack] = useState<Snapshot[]>([]);
  const redoStackRef = useRef<Snapshot[]>([]);
  const [restoring, setRestoring] = useState<number | null>(null);
  const [finDraft, setFinDraft] = useState<FinancialInput | null>(null);
  const [finKey, setFinKey] = useState(0);
  const [finDirty, setFinDirty] = useState(false);
  const [finForceErrors, setFinForceErrors] = useState(false);
  const savedFinancialInput = content?.financialInput ?? null;
  const savedFinJson = useMemo(
    () => (savedFinancialInput ? JSON.stringify(savedFinancialInput) : null),
    [savedFinancialInput],
  );
  const finDraftJson = useMemo(() => (finDraft ? JSON.stringify(finDraft) : null), [finDraft]);
  const financialDirty = useRef(false),
    financialValue = useRef<FinancialInput | null>(null);
  const leaveAfterSave = useRef(false);
  const [leaveError, setLeaveError] = useState("");
  const [reuseDocId, setReuseDocId] = useState("");
  const [reuseCustomerKey, setReuseCustomerKey] = useState("");
  const [reuseNotice, setReuseNotice] = useState("");
  const [copiedPreview, setCopiedPreview] = useState(false);
  const [copiedSummary, setCopiedSummary] = useState(false);
  const [copyError, setCopyError] = useState("");
  const [asking, setAsking] = useState<Asking | null>(null);
  const online = useOnlineStatus();
  const onlineRef = useRef(online);
  onlineRef.current = online;
  const wasOffline = useRef(false);
  /** Whether a question is open. The autosave and the keyboard's save and undo wait for its answer. */
  const questionOpen = useRef(false);

  const initFor = useRef<string | null>(null);
  const baseRev = useRef(0);
  const lastSaved = useRef("");
  const latest = useRef<Snapshot | null>(null);
  const lastPush = useRef(0);
  const inFlight = useRef(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const printFrame = useRef<number | null>(null);
  const printFrame2 = useRef<number | null>(null);
  const navigation = useUnsavedNavigation(
    () =>
      financialDirty.current ||
      inFlight.current ||
      (!!latest.current && ser(latest.current) !== lastSaved.current),
  );
  const navigationRef = useRef(navigation);
  navigationRef.current = navigation;
  const resetFinancial = useCallback((next: CanonicalDocument) => {
    financialDirty.current = false;
    financialValue.current = next.financialInput ?? null;
    setFinDirty(false);
    setFinDraft(next.financialInput ?? null);
    setFinKey((key) => key + 1);
  }, []);

  const adopt = useCallback(
    (d: BusinessDocument) => {
      baseRev.current = d.revision;
      const snap = { title: d.title, content: d.content };
      lastSaved.current = ser(snap);
      latest.current = snap;
      setTitle(d.title);
      setContent(d.content);
      resetFinancial(d.content);
      historyRef.current = [];
      redoStackRef.current = [];
      setHistory([]);
      setRedoStack([]);
      setConflictRev(null);
      setConflictMessage("");
      setState("saved");
    },
    [resetFinancial],
  );

  useEffect(() => {
    if (doc.data && initFor.current !== id) {
      initFor.current = id;
      adopt(doc.data);
    }
  }, [doc.data, id, adopt]);

  const doSave = useCallback(() => {
    const plan = planDocumentSave({
      snapshot: latest.current,
      lastSaved: lastSaved.current,
      revision: baseRev.current,
      currentSession: currentSession(),
      inFlight: inFlight.current,
      questionOpen: questionOpen.current,
      conflict: stateRef.current === "conflict",
      online: onlineRef.current,
    });
    if (plan.action === "wait") return;
    if (plan.action === "unchanged") {
      setState("saved");
      return;
    }
    if (plan.action !== "send") {
      setState(plan.action === "blocked" ? "blocked" : "error");
      setErrMsg(plan.message);
      if (leaveAfterSave.current) {
        leaveAfterSave.current = false;
        setLeaveError(plan.message);
      }
      return;
    }
    const { sent, data } = plan;
    inFlight.current = true;
    setState("saving");
    mutateRef.current(
      { id, data },
      {
        onSuccess: (d) => {
          const outcome = afterDocumentSave(currentSession(), latest.current, sent);
          if (outcome === "ignore") return;
          inFlight.current = false;
          baseRev.current = d.revision;
          lastSaved.current = sent;
          qc.setQueryData(getGetDocumentQueryKey(id), d);
          const revKey = getListDocumentRevisionsQueryKey(id);
          if (qc.getQueryData<BusinessDocument[]>(revKey)) {
            qc.setQueryData<BusinessDocument[]>(revKey, (prev) =>
              [d, ...(prev ?? []).filter((r) => r.revision !== d.revision)].slice(0, 100),
            );
          } else {
            void qc.invalidateQueries({ queryKey: revKey });
          }
          const listKey = getListDocumentsQueryKey();
          const existingList = qc.getQueryData<BusinessDocument[]>(listKey);
          if (existingList) {
            qc.setQueryData<BusinessDocument[]>(listKey, [
              d,
              ...existingList.filter((item) => item.id !== d.id),
            ]);
          }
          if (outcome === "dirty") {
            setState("dirty");
            timer.current = setTimeout(doSaveRef.current, AUTOSAVE_MS);
          } else {
            wasOffline.current = false;
            setState("saved");
            if (leaveAfterSave.current && !financialDirty.current) {
              leaveAfterSave.current = false;
              navigationRef.current.proceed();
            }
          }
        },
        onError: (e) => {
          inFlight.current = false;
          if (!currentSession()) return;
          const wasLeaving = leaveAfterSave.current;
          leaveAfterSave.current = false;
          const de = describeError(e);
          if (de.kind === "conflict") {
            setConflictRev(de.currentRevision ?? null);
            setState("conflict");
            if (wasLeaving) {
              setLeaveError(
                "This document was changed somewhere else. Choose which version to keep before you leave.",
              );
            }
          } else {
            setErrMsg(de.message);
            setState("error");
            if (wasLeaving) setLeaveError(de.message);
          }
        },
      },
    );
  }, [id, qc, currentSession]);
  const doSaveRef = useRef(doSave);
  doSaveRef.current = doSave;

  useEffect(() => {
    if (!online) {
      wasOffline.current = true;
      return;
    }
    if (wasOffline.current) {
      if (financialDirty.current || questionOpen.current) return;
      wasOffline.current = false;
      if (state === "error" || state === "dirty") {
        doSaveRef.current();
      }
    }
  }, [online, state, finDirty]);

  function update(next: Snapshot, immediate = false) {
    const prev = latest.current;
    latest.current = next;
    setTitle(next.title);
    setContent(next.content);
    const now = Date.now();
    if (prev && (immediate || now - lastPush.current > 800)) {
      const nextHistory = [...historyRef.current.slice(-49), prev];
      historyRef.current = nextHistory;
      setHistory(nextHistory);
      lastPush.current = immediate ? 0 : now;
    }
    redoStackRef.current = [];
    setRedoStack([]);
    scheduleEdit(next);
  }

  function scheduleEdit(next: Snapshot) {
    // The in-flight response schedules exactly one follow-up using the returned revision.
    if (inFlight.current || stateRef.current === "conflict") return;
    const isSaved = ser(next) === lastSaved.current;
    setState(isSaved ? "saved" : "dirty");
    if (timer.current) clearTimeout(timer.current);
    if (!isSaved) {
      timer.current = setTimeout(() => doSaveRef.current(), AUTOSAVE_MS);
    }
  }

  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current);
      if (printFrame.current !== null) cancelAnimationFrame(printFrame.current);
      if (printFrame2.current !== null) cancelAnimationFrame(printFrame2.current);
      conflictRead.current?.abort();
    },
    [],
  );
  /**
   * Asks before something the customer entered is discarded. The browser's own box stopped the page
   * while it was open. This dialog does not, so the autosave and the keyboard's save and undo wait
   * for the answer: a save on its way when the customer chose would make the choice do nothing.
   */
  function ask(question: Asking) {
    questionOpen.current = true;
    setAsking(question);
  }
  /** The answer: `run` is what going ahead does, and keeping runs nothing. */
  function answered(run?: () => void) {
    questionOpen.current = false;
    setAsking(null);
    run?.();
    // Text that was waiting to be saved is saved as it would have been.
    const isDirtyNow =
      stateRef.current !== "conflict" &&
      (stateRef.current === "dirty" ||
        (latest.current !== null && ser(latest.current) !== lastSaved.current));
    if (isDirtyNow && !inFlight.current) {
      if (timer.current) clearTimeout(timer.current);
      timer.current = setTimeout(() => doSaveRef.current(), AUTOSAVE_MS);
    }
  }
  const answeredRef = useRef(answered);
  answeredRef.current = answered;
  // Leaving asks its own question, about everything that is not saved. A question still open
  // underneath it is answered by keeping, the answer that discards nothing: otherwise "Save and
  // leave" would wait on a question the customer could no longer reach.
  useEffect(() => {
    if (navigation.blocked && questionOpen.current) answeredRef.current();
  }, [navigation.blocked]);

  function undo() {
    // With nothing to undo there is nothing to ask about.
    if (inFlight.current || !historyRef.current.length) return;
    if (financialDirty.current)
      ask({
        title: "Undo, and discard the amounts you have not applied?",
        body: "You have changed amounts that are not applied yet. Undoing your last change discards them.",
        keep: "Keep them",
        confirm: "Discard them and undo",
        run: undoNow,
      });
    else undoNow();
  }
  function undoNow() {
    if (inFlight.current || !historyRef.current.length) return;
    const current = latest.current;
    const prev = historyRef.current[historyRef.current.length - 1]!;
    const nextHistory = historyRef.current.slice(0, -1);
    historyRef.current = nextHistory;
    setHistory(nextHistory);
    if (current) {
      const nextRedo = [...redoStackRef.current.slice(-49), current];
      redoStackRef.current = nextRedo;
      setRedoStack(nextRedo);
    }
    latest.current = prev;
    setTitle(prev.title);
    setContent(prev.content);
    resetFinancial(prev.content);
    lastPush.current = 0;
    scheduleEdit(prev);
  }
  function redo() {
    if (inFlight.current || !redoStackRef.current.length) return;
    if (financialDirty.current)
      ask({
        title: "Redo, and discard the amounts you have not applied?",
        body: "You have changed amounts that are not applied yet. Redoing your last change discards them.",
        keep: "Keep them",
        confirm: "Discard them and redo",
        run: redoNow,
      });
    else redoNow();
  }
  function redoNow() {
    if (inFlight.current || !redoStackRef.current.length) return;
    const current = latest.current;
    const next = redoStackRef.current[redoStackRef.current.length - 1]!;
    const nextRedo = redoStackRef.current.slice(0, -1);
    redoStackRef.current = nextRedo;
    setRedoStack(nextRedo);
    if (current) {
      const nextHistory = [...historyRef.current.slice(-49), current];
      historyRef.current = nextHistory;
      setHistory(nextHistory);
    }
    latest.current = next;
    setTitle(next.title);
    setContent(next.content);
    resetFinancial(next.content);
    lastPush.current = 0;
    scheduleEdit(next);
  }
  function applyFinancial() {
    if (!latest.current || !financialValue.current) {
      setFinForceErrors(true);
      setLeaveError("Correct the financial fields before saving. What you typed is still here.");
      requestAnimationFrame(() => {
        const panel = document.querySelector<HTMLElement>('[data-testid="panel-financial"]');
        panel?.scrollIntoView({ block: "center" });
        const firstInvalid =
          panel?.querySelector<HTMLElement>('[aria-invalid="true"]') ??
          [...(panel?.querySelectorAll<HTMLElement>("input, select, textarea") ?? [])].find(
            (node) => !node.closest("details:not([open])"),
          );
        firstInvalid?.focus();
      });
      return false;
    }
    const next = {
      ...latest.current,
      content: synchronizeFinancialBlocks({
        ...latest.current.content,
        financialInput: financialValue.current,
      }) as CanonicalDocument,
    };
    update(next, true);
    resetFinancial(next.content);
    setFinForceErrors(false);
    setLeaveError("");
    return true;
  }
  function saveEverything(leave = false) {
    if (state === "conflict") {
      setLeaveError(
        "This document was changed somewhere else. Choose which version to keep before you leave.",
      );
      return;
    }
    if (financialDirty.current && !applyFinancial()) return;
    leaveAfterSave.current = leave;
    if (timer.current) clearTimeout(timer.current);
    if (leave && !inFlight.current && latest.current && ser(latest.current) === lastSaved.current) {
      leaveAfterSave.current = false;
      navigation.proceed();
      return;
    }
    doSaveRef.current();
  }
  const manualSave = useRef(saveEverything);
  manualSave.current = saveEverything;

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "s") {
        e.preventDefault();
        if (!questionOpen.current) manualSave.current();
      }
      if (
        (e.metaKey || e.ctrlKey) &&
        e.key.toLowerCase() === "z" &&
        !e.shiftKey &&
        !(target && /INPUT|TEXTAREA/.test(target.tagName))
      ) {
        e.preventDefault();
        if (!questionOpen.current) undoRef.current();
      }
      if (
        (e.metaKey || e.ctrlKey) &&
        ((e.key.toLowerCase() === "z" && e.shiftKey) || e.key.toLowerCase() === "y") &&
        !(target && /INPUT|TEXTAREA/.test(target.tagName))
      ) {
        e.preventDefault();
        if (!questionOpen.current) redoRef.current();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
  const undoRef = useRef(undo);
  undoRef.current = undo;
  const redoRef = useRef(redo);
  redoRef.current = redo;

  async function resolveConflict(action: "mine" | "theirs") {
    if (conflictRead.current || inFlight.current || !currentSession()) return;
    const controller = new AbortController();
    conflictRead.current = controller;
    setResolving(true);
    setConflictMessage("");
    const snapshot = latest.current;
    const amounts = financialEdits.current;
    try {
      // A failed query refetch can still contain the previous cached copy. Only a fresh read
      // can replace local work or establish the revision used for an explicit overwrite.
      const fresh = await getDocument(id, { signal: controller.signal, cache: "no-store" });
      if (!currentSession() || controller.signal.aborted || stateRef.current !== "conflict") return;
      const decision = checkConflictVersion(
        action,
        { id, base: baseRev.current, conflict: conflictRev },
        fresh,
      );
      if (decision === "retry") {
        setConflictMessage("The newest version could not be confirmed. Please try again.");
        return;
      }
      if (decision === "changed") {
        setConflictRev(fresh.revision);
        setConflictMessage("This document changed again. Choose which version to keep.");
        return;
      }
      if (action === "theirs" && (latest.current !== snapshot || financialEdits.current !== amounts)) {
        setConflictMessage(
          "You edited this draft while the newest version was loading. Please choose again.",
        );
        return;
      }
      qc.setQueryData(getGetDocumentQueryKey(id), fresh);
      void revs.refetch();
      if (action === "theirs") {
        adopt(fresh);
        return;
      }
      baseRev.current = fresh.revision;
      lastSaved.current = ser({ title: fresh.title, content: fresh.content });
      setConflictRev(null);
      stateRef.current = "dirty";
      setState("dirty");
      doSaveRef.current();
    } catch {
      if (currentSession() && !controller.signal.aborted)
        setConflictMessage("The newest version could not be loaded. Check your connection and try again.");
    } finally {
      conflictRead.current = null;
      if (currentSession() && !controller.signal.aborted) setResolving(false);
    }
  }

  function restore(r: BusinessDocument) {
    if (!latest.current) return;
    if (inFlight.current || conflictRead.current) return;
    const hasUnsaved = financialDirty.current || ser(latest.current) !== lastSaved.current;
    ask({
      title: `Restore version ${r.revision}?`,
      body: hasUnsaved
        ? `You have changes that are not saved, including any amounts you have not applied. Restoring version ${r.revision} replaces them.`
        : `This saves version ${r.revision} as the newest version and clears Undo history. Your current version stays in Versions.`,
      keep: hasUnsaved ? "Keep my changes" : "Keep current version",
      confirm: hasUnsaved ? `Replace them with version ${r.revision}` : `Restore version ${r.revision}`,
      run: () => restoreNow(r),
    });
  }
  function restoreNow(r: BusinessDocument) {
    if (!latest.current) return;
    if (inFlight.current) return;
    if (timer.current) clearTimeout(timer.current);
    setRestoring(r.revision);
    inFlight.current = true;
    setState("saving");
    mutateRef.current(
      { id, data: { expectedRevision: baseRev.current, title: r.title, content: r.content } },
      {
        onSuccess: (d) => {
          inFlight.current = false;
          setRestoring(null);
          qc.setQueryData(getGetDocumentQueryKey(id), d);
          const revKey = getListDocumentRevisionsQueryKey(id);
          if (qc.getQueryData<BusinessDocument[]>(revKey)) {
            qc.setQueryData<BusinessDocument[]>(revKey, (prev) =>
              [d, ...(prev ?? []).filter((r) => r.revision !== d.revision)].slice(0, 100),
            );
          } else {
            void qc.invalidateQueries({ queryKey: revKey });
          }
          void qc.invalidateQueries({ queryKey: getListDocumentsQueryKey() });
          adopt(d);
        },
        onError: (e) => {
          inFlight.current = false;
          setRestoring(null);
          const de = describeError(e);
          if (de.kind === "conflict") {
            setConflictRev(de.currentRevision ?? null);
            setState("conflict");
          } else {
            setErrMsg(de.message);
            setState("error");
          }
        },
      },
    );
  }

  if (doc.isLoading || (doc.isSuccess && !content)) {
    return (
      <div className="mx-auto grid max-w-7xl gap-6 px-5 py-10 lg:grid-cols-[1fr_20rem] lg:px-8">
        <Skel className="h-[36rem]" />
        <Skel className="h-80" />
      </div>
    );
  }
  if (doc.isError || !content || !doc.data) {
    return (
      <div className="mx-auto max-w-3xl px-5 py-12">
        <ErrorState error={doc.error} onRetry={() => doc.refetch()} />
        <Link href="/workspace/documents" className="btn btn-ghost btn-sm mt-4">
          Back to your documents
        </Link>
      </div>
    );
  }

  const missing = memoizedMissing;
  function focusEditorTarget(selector: string) {
    if (tab !== "edit") setTab("edit");
    requestAnimationFrame(() => {
      const target = document.querySelector<HTMLElement>(selector);
      if (!target) return;
      target.dispatchEvent(new Event("valo-reveal-answer", { bubbles: true }));
      requestAnimationFrame(() => {
        target.scrollIntoView({ block: "center" });
        target.focus();
      });
    });
  }
  function removeBlock(block: DocumentBlock) {
    const hasContent =
      block.text.trim().length > 0 || block.rows.some((row) => row.some((cell) => cell.trim().length > 0));
    const run = () =>
      setBlocks(
        content!.blocks.filter((x) => x.id !== block.id),
        true,
      );
    if (hasContent) {
      ask({
        title: "Delete this block?",
        body: "This removes the text or table from the document. You can still bring it back with Undo before leaving.",
        keep: "Keep it",
        confirm: "Delete block",
        run,
      });
    } else {
      run();
    }
  }
  const { guided, guidedError } = parsedGuidedState;
  const manualBlocks = content.blocks.filter(
    (b) => !b.id.startsWith(GUIDED_PREFIX) && !b.id.startsWith(GUIDED_V2_PREFIX),
  );
  // A form document's wording is its released template's, filled from its answers: the answers
  // change it, never the blocks themselves.
  const formAnswers = activeFormAnswers;
  const formSpec = activeFormSpec;
  const formView = memoizedFormView;
  const fillForm = (next: GuidedDataV2) => {
    if (!formSpec || !formText) return;
    const { unfilled: _unfilled, ...made } = formDocumentContent(formSpec, formText, next, content);
    update({ title, content: made as CanonicalDocument });
  };
  const setFields = (k: keyof CanonicalDocument["fields"], v: string) =>
    update({ title, content: { ...content, fields: { ...content.fields, [k]: v } } });
  const setBlocks = (blocks: DocumentBlock[], immediate = false) =>
    update({ title, content: { ...content, blocks } }, immediate);
  const addBlock = (type: DocumentBlockType) =>
    setBlocks(
      [
        ...content.blocks,
        {
          id: newBlockId(),
          type,
          text: "",
          rows:
            type === "table"
              ? [
                  ["", ""],
                  ["", ""],
                ]
              : [],
        },
      ],
      true,
    );
  const saved = doc.data;
  const previewRevision = finDirty || !["idle", "saved"].includes(state) ? null : baseRev.current;
  const titleSuggestion = suggestedDocumentTitle(title, content);
  // The answers this document's form holds, of either version; a form document's only once its
  // wording is loaded, since they cannot change before.
  const answering: FormValue | null = formAnswers ? (formView && formText ? formAnswers : null) : guided;
  const fillAnswers = (data: FormValue) => {
    if (data.schemaVersion === 2) fillForm(data as GuidedDataV2);
    else update({ title, content: compileGuidedContent(data as GuidedData, content) as CanonicalDocument });
  };
  const reusableSources = memoizedReusableSources;
  const selectedSource =
    reusableSources.find((entry) => entry.doc.id === reuseDocId) ?? reusableSources[0] ?? null;

  const reusableCustomers = memoizedReusableCustomers;
  const selectedCustomer =
    reusableCustomers.find((entry) => entry.key === reuseCustomerKey) ?? reusableCustomers[0] ?? null;

  function applySelectedIssuerDetails() {
    if (!answering || !content || !selectedSource) return;
    const { data, appliedLabels } = applyIssuerDetailsToGuided(answering, selectedSource.details);
    if (!appliedLabels.length) return;
    fillAnswers(data);
    setReuseNotice(
      `Filled ${appliedLabels.join(", ")} from "${selectedSource.doc.title}". Review these details before downloading.`,
    );
  }

  function applySelectedCustomerDetails() {
    if (!answering || !content || !selectedCustomer) return;
    const { data, appliedLabels } = applyCustomerDetailsToGuided(answering, selectedCustomer.details);
    if (!appliedLabels.length) return;
    fillAnswers(data);
    setReuseNotice(
      `Filled ${appliedLabels.join(", ")} for "${selectedCustomer.details.recipientName}". Review before downloading.`,
    );
  }

  return (
    <div className="document-editor mx-auto max-w-7xl px-5 py-8 lg:px-8">
      <UnsavedNavigationDialog
        open={navigation.blocked}
        busy={state === "saving"}
        onSave={() => saveEverything(true)}
        onStay={() => {
          leaveAfterSave.current = false;
          setLeaveError("");
          navigation.stay();
        }}
        onDiscard={() => {
          if (timer.current) clearTimeout(timer.current);
          navigation.proceed();
        }}
        error={leaveError || undefined}
      />
      <ConfirmDialog
        open={asking !== null}
        title={asking?.title ?? ""}
        keep={asking?.keep ?? ""}
        confirm={asking?.confirm ?? ""}
        onKeep={() => answered()}
        onConfirm={() => answered(asking?.run)}
      >
        {asking?.body}
      </ConfirmDialog>
      <div className="no-print flex flex-wrap items-center justify-between gap-3 border-b border-border pb-4">
        <Breadcrumbs
          items={[
            { label: "Home", href: "/workspace" },
            { label: "My documents", href: "/workspace/documents", testId: "link-back" },
            { label: title.trim() || "Untitled document" },
          ]}
        />
        <SaveIndicator
          state={finDirty ? "dirty" : state}
          rev={baseRev.current}
          onRetry={() => saveEverything()}
        />
      </div>

      <p className="no-print mt-5 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-muted-foreground">
        <span className="pill pill-ink" data-testid="status-doc">
          Draft
        </span>
        {memoizedFinishedFile === "complete" && (
          <span className="pill pill-forest" data-testid="status-doc-ready">
            Ready for finished file
          </span>
        )}
        <span data-testid="text-doc-standing">Your own document: not a Valo template, and not reviewed.</span>
      </p>
      <label className="sr-only" htmlFor="doc-title">
        Title
      </label>
      <h1 className="sr-only">Document editor</h1>
      <input
        id="doc-title"
        value={title}
        maxLength={160}
        onChange={(e) => update({ title: e.target.value, content })}
        placeholder="Title of this document"
        aria-invalid={!title.trim()}
        aria-describedby={!title.trim() ? "doc-title-error" : undefined}
        className="document-title no-print font-display mt-3 w-full rounded-md bg-transparent text-4xl leading-tight placeholder:text-muted-foreground/60 sm:text-5xl"
        data-testid="input-title"
      />
      {!title.trim() && (
        <p id="doc-title-error" role="alert" className="hint no-print !text-destructive">
          Give the document a title so that it can be saved.
        </p>
      )}
      <span className="sr-only" role="status" aria-live="polite">
        {copiedPreview
          ? "Document text copied to clipboard."
          : copiedSummary
            ? "Summary copied to clipboard."
            : ""}
      </span>
      {titleSuggestion && (
        <div className="no-print mt-2 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
          <span>Make this easier to spot in your list:</span>
          <button
            type="button"
            className="rounded-full border border-border bg-card px-3 py-1 font-medium text-foreground transition-colors hover:bg-secondary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
            onClick={() => update({ title: titleSuggestion, content })}
            data-testid="button-suggest-title"
          >
            Rename to &ldquo;{titleSuggestion}&rdquo;
          </button>
        </div>
      )}

      <DocumentEditionNotice edition={editions.get(id)} />
      {state === "conflict" && (
        <Notice
          className="no-print mt-5"
          title={"Changed somewhere else" + (conflictRev ? " — now at version " + conflictRev : "")}
        >
          This document was saved in another tab or on another device after you opened it here. What you typed
          here is still on the screen and has not been lost.
          {conflictMessage && (
            <p role="alert" className="mt-2">
              {conflictMessage}
            </p>
          )}
          <div className="mt-3 flex flex-wrap gap-2">
            <button
              className="btn btn-primary btn-sm"
              disabled={resolving}
              onClick={() => void resolveConflict("mine")}
              data-testid="button-keep-mine"
            >
              Save mine as the newest version
            </button>
            <button
              className="btn btn-ghost btn-sm"
              onClick={() =>
                ask({
                  title: "Discard what you typed here?",
                  body: "The newest saved version is loaded in its place. What you typed here is not kept.",
                  keep: "Keep what I typed",
                  confirm: "Discard mine and load the newest",
                  run: () => void resolveConflict("theirs"),
                })
              }
              disabled={resolving}
              data-testid="button-load-theirs"
            >
              Discard mine and load the newest
            </button>
          </div>
        </Notice>
      )}
      {!online && (
        <Notice className="no-print mt-4" title="You are offline">
          Keep editing — your changes stay in this browser tab and will save automatically when your
          connection returns.
        </Notice>
      )}
      {state === "error" && (
        <p
          role="alert"
          className="no-print mt-4 rounded-xl bg-destructive/10 px-4 py-3 text-sm text-destructive"
        >
          {errMsg} What you typed is still here.
        </p>
      )}
      {leaveError && !navigation.blocked && (
        <p
          role="alert"
          className="no-print mt-4 rounded-xl bg-destructive/10 px-4 py-3 text-sm text-destructive"
          data-testid="alert-editor-action-error"
        >
          {leaveError}
        </p>
      )}
      {finDirty && content.financialInput && (
        <div
          role="status"
          className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[hsl(var(--ochre-border))] bg-[hsl(var(--ochre-soft))] px-4 py-3 text-sm text-[hsl(var(--ochre-foreground))]"
          data-testid="banner-financial-pending"
        >
          <p>Financial details have unapplied changes that are not saved yet.</p>
          <div className="no-print flex flex-wrap gap-2">
            {finDraft && finDraftJson !== savedFinJson ? (
              <button
                type="button"
                className="btn btn-primary btn-sm"
                onClick={applyFinancial}
                data-testid="button-apply-financial-top"
              >
                Apply amounts now
              </button>
            ) : (
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={() => focusEditorTarget('[data-testid="panel-financial"]')}
              >
                Review financial details
              </button>
            )}
          </div>
        </div>
      )}

      <div className="document-paper mt-6 grid gap-6 lg:grid-cols-[minmax(0,1fr)_20rem]">
        <div className="min-w-0">
          <div className="no-print mb-3 flex flex-wrap items-center justify-between gap-3 border-y border-border py-3">
            <div
              className="inline-flex rounded-md border border-border bg-card p-1"
              role="tablist"
              aria-label="Document view"
            >
              {(["edit", "preview"] as const).map((t) => (
                <button
                  key={t}
                  type="button"
                  role="tab"
                  id={"editor-tab-" + t}
                  aria-controls={"editor-" + t + "-panel"}
                  aria-selected={tab === t}
                  tabIndex={tab === t ? 0 : -1}
                  onKeyDown={(e) => {
                    if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(e.key)) return;
                    e.preventDefault();
                    const next =
                      e.key === "Home"
                        ? "edit"
                        : e.key === "End"
                          ? "preview"
                          : t === "edit"
                            ? "preview"
                            : "edit";
                    setTab(next);
                    e.currentTarget.parentElement
                      ?.querySelector<HTMLButtonElement>("#editor-tab-" + next)
                      ?.focus();
                  }}
                  onClick={() => setTab(t)}
                  className={cn(
                    "rounded-sm px-4 py-1.5 text-sm transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring",
                    tab === t ? "bg-primary text-primary-foreground" : "hover:bg-secondary",
                  )}
                  data-testid={"tab-" + t}
                >
                  {t === "preview" ? "Preview" : "Edit"}
                </button>
              ))}
            </div>
            <div className="flex flex-wrap gap-2">
              {state === "dirty" && !finDirty && (
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  onClick={() => saveEverything()}
                  title="Save now (Ctrl+S)"
                  data-testid="button-save-now"
                >
                  <Save className="h-4 w-4" aria-hidden="true" /> Save now
                </button>
              )}
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={undo}
                disabled={!history.length || state === "saving"}
                title="Undo (Ctrl+Z)"
                data-testid="button-undo"
              >
                <Undo2 className="h-4 w-4" aria-hidden="true" /> Undo
              </button>
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={redo}
                disabled={!redoStack.length || state === "saving"}
                title="Redo (Ctrl+Shift+Z)"
                data-testid="button-redo"
              >
                <Redo2 className="h-4 w-4" aria-hidden="true" /> Redo
              </button>
              {tab === "edit" && (
                <button
                  type="button"
                  className={cn("btn btn-ghost btn-sm hidden xl:inline-flex", splitPreview && "bg-secondary")}
                  aria-pressed={splitPreview}
                  onClick={() => setSplitPreview((open) => !open)}
                  data-testid="button-split-preview"
                >
                  <Columns2 className="h-4 w-4" aria-hidden="true" /> Side-by-side preview
                </button>
              )}
              {tab === "preview" && (
                <>
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm"
                    onClick={async () => {
                      setCopyError("");
                      const plain = formatDocumentPlainText(
                        title || saved.title,
                        content,
                        previewRevision,
                        formText,
                      );
                      try {
                        await navigator.clipboard.writeText(plain);
                        setCopiedPreview(true);
                        setTimeout(() => setCopiedPreview(false), 2500);
                      } catch {
                        setCopyError(
                          "Could not copy automatically on this browser. Select the text to copy it.",
                        );
                      }
                    }}
                    data-testid="button-copy-preview-text"
                  >
                    {copiedPreview ? (
                      <Check className="h-4 w-4" aria-hidden="true" />
                    ) : (
                      <Copy className="h-4 w-4" aria-hidden="true" />
                    )}
                    {copiedPreview ? "Copied text" : "Copy text"}
                  </button>
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm"
                    disabled={finDirty || !["idle", "saved"].includes(state)}
                    title={
                      finDirty || !["idle", "saved"].includes(state)
                        ? "Apply and save changes before printing"
                        : "Print or save as PDF"
                    }
                    onClick={() => window.print()}
                    data-testid="button-toolbar-print"
                  >
                    <Printer className="h-4 w-4" aria-hidden="true" /> Print / PDF
                  </button>
                </>
              )}
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={async () => {
                  setCopyError("");
                  const summary = formatDocumentShareSummary(
                    title || saved.title,
                    content,
                    previewRevision,
                    formText,
                  );
                  try {
                    await navigator.clipboard.writeText(summary);
                    setCopiedSummary(true);
                    setTimeout(() => setCopiedSummary(false), 2500);
                  } catch {
                    setCopyError(
                      "Could not copy summary automatically. Use Review a WhatsApp or email message below.",
                    );
                  }
                }}
                data-testid="button-copy-summary"
              >
                {copiedSummary ? (
                  <Check className="h-4 w-4" aria-hidden="true" />
                ) : (
                  <Share2 className="h-4 w-4" aria-hidden="true" />
                )}
                {copiedSummary ? "Copied summary" : "Copy summary"}
              </button>
              {Boolean(anotherLike(saved.content) || anotherFormLike(saved.content)) && (
                <a
                  href="#make-another-card"
                  className="btn btn-ghost btn-sm"
                  data-testid="button-toolbar-make-another"
                >
                  <CopyPlus className="h-4 w-4" aria-hidden="true" /> Make another
                </a>
              )}
              <a href="#private-exports" className="btn btn-ghost btn-sm" data-testid="button-export">
                <Download className="h-4 w-4" aria-hidden="true" /> Download
              </a>
            </div>
          </div>
          {copyError && (
            <p
              role="alert"
              className="no-print mb-4 rounded-xl bg-destructive/10 px-4 py-2.5 text-sm text-destructive"
            >
              {copyError}
            </p>
          )}

          <div
            hidden
            role="tabpanel"
            id={tab === "edit" ? "editor-preview-panel" : "editor-edit-panel"}
            aria-labelledby={tab === "edit" ? "editor-tab-preview" : "editor-tab-edit"}
          />
          {tab === "preview" ? (
            <div role="tabpanel" id="editor-preview-panel" aria-labelledby="editor-tab-preview" tabIndex={0}>
              {(state !== "saved" || finDirty) && (
                <p className="no-print mb-3 text-sm text-muted-foreground">
                  Live preview of what is currently in the editor.{" "}
                  {finDirty ? (
                    <>
                      Unapplied changes in Financial details are not included until you apply them.{" "}
                      <button
                        type="button"
                        className="font-medium text-primary underline underline-offset-4"
                        onClick={() => focusEditorTarget('[data-testid="panel-financial"]')}
                      >
                        Go to Financial details
                      </button>
                    </>
                  ) : (
                    "Your changes are being saved automatically."
                  )}
                </p>
              )}
              <div className="no-print mb-4">
                <ReviewMessage
                  key={id}
                  label="Review a WhatsApp or email message"
                  text={formatDocumentShareSummary(title || saved.title, content, previewRevision, formText)}
                />
              </div>
              <DocPreview
                title={title || saved.title}
                content={content}
                revision={previewRevision}
                formText={formText}
              />
            </div>
          ) : (
            <>
              <div className="hidden print:block">
                <DocPreview
                  title={title || saved.title}
                  content={deferredContent ?? content}
                  revision={previewRevision}
                  formText={formText}
                />
              </div>
              <div
                className={cn("no-print", splitPreview && "xl:grid xl:grid-cols-2 xl:items-start xl:gap-6")}
              >
                <div
                  className="min-w-0 rounded-md border border-border bg-card p-4 sm:p-7"
                  role="tabpanel"
                  id="editor-edit-panel"
                  aria-labelledby="editor-tab-edit"
                  tabIndex={0}
                >
                  {guidedError && (
                    <p role="alert" className="mb-5 text-sm text-destructive">
                      {guidedError}
                    </p>
                  )}
                  {!guidedError && (!formAnswers || !!answering) && (
                    <DocumentTools
                      content={content}
                      id={id}
                      form={
                        answering
                          ? {
                              value: answering,
                              view:
                                answering.schemaVersion === 2
                                  ? formView!
                                  : GUIDED_SPECS_V1[answering.templateId],
                            }
                          : null
                      }
                      update={(next) => update({ title, content: next })}
                      answer={fillAnswers}
                    />
                  )}
                  {(reusableSources.length > 0 || reusableCustomers.length > 0) && !guidedError && (
                    <div
                      className="mb-6 grid gap-4 rounded-md border border-border bg-secondary/50 p-4"
                      data-testid="bar-reuse-issuer"
                    >
                      <div>
                        <p className="text-sm font-medium">Reuse saved details</p>
                        <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
                          Fill your sender details or a repeat customer from earlier documents without
                          retyping. References, dates, and amounts stay untouched.
                        </p>
                      </div>
                      {reusableSources.length > 0 && (
                        <div className="flex flex-wrap items-center gap-2">
                          <label className="sr-only" htmlFor="select-reuse-issuer">
                            Choose a previous document for sender details
                          </label>
                          <select
                            id="select-reuse-issuer"
                            className="field min-w-[12rem] flex-1 !min-h-9 !py-1.5 text-sm"
                            value={selectedSource?.doc.id ?? ""}
                            onChange={(e) => setReuseDocId(e.target.value)}
                            data-testid="select-reuse-issuer"
                          >
                            {reusableSources.map((entry) => (
                              <option key={entry.doc.id} value={entry.doc.id}>
                                {entry.doc.title}
                              </option>
                            ))}
                          </select>
                          <button
                            type="button"
                            className="btn btn-ghost btn-sm"
                            onClick={applySelectedIssuerDetails}
                            data-testid="button-apply-reuse-issuer"
                          >
                            Fill sender details
                          </button>
                        </div>
                      )}
                      {reusableCustomers.length > 0 && (
                        <div className="flex flex-wrap items-center gap-2" data-testid="bar-reuse-customer">
                          <label className="sr-only" htmlFor="select-reuse-customer">
                            Choose a repeat customer
                          </label>
                          <select
                            id="select-reuse-customer"
                            className="field min-w-[12rem] flex-1 !min-h-9 !py-1.5 text-sm"
                            value={selectedCustomer?.key ?? ""}
                            onChange={(e) => setReuseCustomerKey(e.target.value)}
                            data-testid="select-reuse-customer"
                          >
                            {reusableCustomers.map((entry) => (
                              <option key={entry.key} value={entry.key}>
                                {entry.label}
                              </option>
                            ))}
                          </select>
                          <button
                            type="button"
                            className="btn btn-ghost btn-sm"
                            onClick={applySelectedCustomerDetails}
                            data-testid="button-apply-reuse-customer"
                          >
                            Fill customer details
                          </button>
                        </div>
                      )}
                      {reuseNotice && (
                        <p role="status" className="text-xs text-primary" data-testid="status-reuse-issuer">
                          {reuseNotice}
                        </p>
                      )}
                    </div>
                  )}
                  {formAnswers ? (
                    formView && formText ? (
                      <>
                        <GuidedFields spec={formView} value={formAnswers} onChange={fillAnswers} />
                        {/* A form document's wording is fixed (docs/architecture/editor.md, slice 4). */}
                        <p className="hint mt-4" data-testid="form-wording-fixed">
                          The template&rsquo;s wording stays as it was released. You change this document by
                          changing your answers.
                        </p>
                      </>
                    ) : formWording.isError || (formWording.isSuccess && !formText) || !formView ? (
                      <ErrorState
                        error={formWording.error}
                        onRetry={() => void formWording.refetch()}
                        title="This document's wording could not be loaded"
                      />
                    ) : (
                      <p role="status" className="text-sm text-muted-foreground">
                        Loading this document&rsquo;s wording…
                      </p>
                    )
                  ) : guided && memoizedV1View ? (
                    <>
                      <GuidedFields
                        spec={memoizedV1View}
                        value={guided}
                        disabled={!!guidedError}
                        onChange={(next) =>
                          update({
                            title,
                            content: compileGuidedContent(next as GuidedData, content) as CanonicalDocument,
                          })
                        }
                      />
                    </>
                  ) : (
                    <>
                      <p className="eyebrow mb-4">Key details</p>
                      <div className="grid gap-4 sm:grid-cols-2">
                        {(["issuerName", "recipientName", "documentNumber"] as const).map((k) => (
                          <div key={k}>
                            <label className="label" htmlFor={"f-" + k}>
                              {FIELD_LABELS[k]}
                            </label>
                            <input
                              id={"f-" + k}
                              className="field"
                              maxLength={k === "documentNumber" ? 80 : 160}
                              value={content.fields[k]}
                              onChange={(e) => setFields(k, e.target.value)}
                              data-testid={"input-field-" + k}
                            />
                          </div>
                        ))}
                        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                          {(["issueDate", "dueDate"] as const).map((k) => (
                            <div key={k}>
                              <label className="label" htmlFor={"f-" + k}>
                                {FIELD_LABELS[k]}
                              </label>
                              <input
                                id={"f-" + k}
                                type="date"
                                className="field"
                                value={content.fields[k]}
                                onChange={(e) => setFields(k, e.target.value)}
                                data-testid={"input-field-" + k}
                              />
                            </div>
                          ))}
                        </div>
                      </div>
                    </>
                  )}

                  {content.financialInput && (
                    <div
                      className="mt-10 rounded-2xl border border-border bg-sidebar/50 p-4 sm:p-5"
                      data-testid="panel-financial"
                    >
                      <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
                        <p className="eyebrow">Financial details</p>
                        <span className="text-xs text-muted-foreground">
                          The document&rsquo;s tables update when you apply your changes
                        </span>
                      </div>
                      <FinancialFields
                        key={"fin-" + finKey}
                        idPrefix="doc"
                        value={content.financialInput}
                        forceShowErrors={finForceErrors}
                        onChange={(value) => {
                          financialEdits.current++;
                          financialValue.current = value;
                          setFinDraft(value);
                          if (value) {
                            setLeaveError("");
                            setFinForceErrors(false);
                          }
                          if (value && JSON.stringify(value) === savedFinJson) {
                            financialDirty.current = false;
                            setFinDirty(false);
                          }
                        }}
                        onDirtyChange={(dirty) => {
                          financialEdits.current++;
                          financialDirty.current = dirty;
                          setFinDirty(dirty);
                        }}
                      />
                      {finDirty && (
                        <p
                          role="status"
                          className="hint !text-destructive"
                          data-testid="status-financial-unsaved"
                        >
                          You have changed amounts that are not applied, so they are not saved. Apply them
                          before you download or leave.
                        </p>
                      )}
                      <div className="mt-4 flex flex-wrap gap-2">
                        <button
                          type="button"
                          className="btn btn-primary btn-sm"
                          disabled={!finDirty || !finDraft || finDraftJson === savedFinJson}
                          onClick={applyFinancial}
                          data-testid="button-apply-financial"
                        >
                          Apply these amounts
                        </button>
                        <button
                          type="button"
                          className="btn btn-ghost btn-sm"
                          onClick={() => {
                            if (financialDirty.current)
                              ask({
                                title: "Discard the amounts you have not applied?",
                                body: "The amounts go back to the ones last applied to the document.",
                                keep: "Keep them",
                                confirm: "Discard them",
                                // The document as it is when the answer comes, not as it was when asked.
                                run: () => resetFinancial(latest.current?.content ?? content),
                              });
                            else resetFinancial(content);
                          }}
                          data-testid="button-reset-financial"
                        >
                          Reset
                        </button>
                      </div>
                    </div>
                  )}

                  {formAnswers ? (
                    <p className="hint mt-10" data-testid="text-form-wording">
                      This document&rsquo;s wording comes from its released template and is filled from the
                      answers above. To write your own wording, start a blank document.
                    </p>
                  ) : (
                    <>
                      <p className="eyebrow mb-4 mt-10">Text and tables</p>
                      <ol className="grid gap-3">
                        {manualBlocks.map((b, i) => (
                          <BlockEditor
                            key={b.id}
                            block={b}
                            index={i}
                            count={manualBlocks.length}
                            onChange={(nb) => setBlocks(content.blocks.map((x) => (x.id === b.id ? nb : x)))}
                            onMove={(dir) => {
                              const a = [...content.blocks];
                              const from = a.findIndex((x) => x.id === b.id),
                                j = a.findIndex((x) => x.id === manualBlocks[i + dir]?.id);
                              if (from >= 0 && j >= 0) {
                                [a[from], a[j]] = [a[j]!, a[from]!];
                                setBlocks(a, true);
                              }
                            }}
                            onDelete={() => removeBlock(b)}
                          />
                        ))}
                      </ol>
                      {content.blocks.length < 100 && (
                        <div className="mt-4 flex flex-wrap gap-2">
                          <button
                            className="btn btn-ghost btn-sm"
                            onClick={() => addBlock("paragraph")}
                            data-testid="button-add-paragraph"
                          >
                            <Pilcrow className="h-4 w-4" aria-hidden="true" /> Add a paragraph
                          </button>
                          <button
                            className="btn btn-ghost btn-sm"
                            onClick={() => addBlock("list")}
                            data-testid="button-add-list"
                          >
                            <List className="h-4 w-4" aria-hidden="true" /> Add a list
                          </button>
                          <button
                            className="btn btn-ghost btn-sm"
                            onClick={() => addBlock("table")}
                            data-testid="button-add-table"
                          >
                            <Table2 className="h-4 w-4" aria-hidden="true" /> Add a table
                          </button>
                        </div>
                      )}
                    </>
                  )}

                  <div className="mt-10">
                    <label className="label" htmlFor="f-notes">
                      {FIELD_LABELS.notes}
                    </label>
                    <textarea
                      id="f-notes"
                      className="field min-h-24"
                      maxLength={5000}
                      value={content.fields.notes}
                      onChange={(e) => setFields("notes", e.target.value)}
                      data-testid="input-field-notes"
                    />
                  </div>

                  <div className="mt-8 grid gap-4 border-t border-border pt-6 sm:grid-cols-2">
                    <div>
                      <label className="label" htmlFor="fmt-font">
                        Lettering
                      </label>
                      <select
                        id="fmt-font"
                        className="field"
                        value={content.formatting.font}
                        onChange={(e) =>
                          update({
                            title,
                            content: {
                              ...content,
                              formatting: { ...content.formatting, font: e.target.value as "sans" | "serif" },
                            },
                          })
                        }
                        data-testid="select-font"
                      >
                        <option value="serif">Classic (serif)</option>
                        <option value="sans">Plain (sans-serif)</option>
                      </select>
                    </div>
                    <div>
                      <label className="label" htmlFor="fmt-accent">
                        Colour
                      </label>
                      <select
                        id="fmt-accent"
                        disabled={!!content.formatting.stationery}
                        className="field"
                        value={content.formatting.accent}
                        onChange={(e) =>
                          update({
                            title,
                            content: {
                              ...content,
                              formatting: {
                                ...content.formatting,
                                accent: e.target.value as "forest" | "charcoal",
                              },
                            },
                          })
                        }
                        data-testid="select-accent"
                      >
                        <option value="forest">Green</option>
                        <option value="charcoal">Dark grey</option>
                      </select>
                      {content.formatting.stationery && (
                        <p className="hint">Choose the colour under Letterhead above.</p>
                      )}
                    </div>
                  </div>
                </div>
                {splitPreview && (
                  <div className="hidden xl:sticky xl:top-24 xl:block" aria-label="Live preview">
                    <p className="eyebrow mb-3">Live preview</p>
                    <DocPreview
                      title={title || saved.title}
                      content={deferredContent ?? content}
                      revision={previewRevision}
                      formText={formText}
                    />
                  </div>
                )}
              </div>
            </>
          )}
        </div>

        <aside className="no-print grid h-fit min-w-0 gap-4">
          <div
            className="scroll-mt-24 rounded-md border border-border bg-card p-5"
            id="still-needed-card"
            data-testid="card-missing"
          >
            <p className="eyebrow">Still needed</p>
            {missing.length ? (
              <ul className="mt-3 grid gap-1.5 text-sm">
                {missing.map((m) => (
                  <li key={m.label}>
                    {m.selector ? (
                      <button
                        type="button"
                        className="flex w-full items-start gap-2 rounded-md text-left transition-colors hover:text-primary hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
                        onClick={() => focusEditorTarget(m.selector!)}
                      >
                        <span
                          className="mt-[0.45rem] h-1.5 w-1.5 shrink-0 rounded-full bg-[hsl(var(--ochre))]"
                          aria-hidden="true"
                        />
                        {m.label}
                      </button>
                    ) : (
                      <span className="flex items-start gap-2">
                        <span
                          className="mt-[0.45rem] h-1.5 w-1.5 shrink-0 rounded-full bg-[hsl(var(--ochre))]"
                          aria-hidden="true"
                        />
                        {m.label}
                      </span>
                    )}
                  </li>
                ))}
              </ul>
            ) : (
              <p className="mt-3 flex items-center gap-2 text-sm">
                <Check className="h-4 w-4 shrink-0 text-primary" aria-hidden="true" /> Nothing is missing from
                the details Valo checks. Read the whole document before you use it.
              </p>
            )}
            <p className="hint mt-3">
              {missing.length
                ? "Select any item above to jump straight to it. A document saves with details missing; Valo fills nothing in for you."
                : "A document saves with details missing. Valo fills nothing in for you."}
            </p>
          </div>
          <DocumentRevisionsCard
            revisions={revs.data}
            isLoading={revs.isLoading}
            isError={revs.isError}
            error={revs.error}
            onRetry={() => void revs.refetch()}
            currentRevision={baseRev.current}
            currentDoc={{ title, content }}
            formText={formText}
            restoring={restoring}
            saving={state === "saving"}
            onRestore={restore}
          />
          <DocumentExports
            documentId={id}
            documentTitle={title.trim() || saved.title}
            revisionId={doc.data.revisionId}
            revisionNumber={doc.data.revision}
            disabled={finDirty || !["idle", "saved"].includes(state)}
            missingCount={missing.length}
            finishedFile={memoizedFinishedFile}
            finDirty={finDirty}
            onSaveNow={() => saveEverything()}
            onApplyFinancial={applyFinancial}
            onPrintPreview={() => {
              setTab("preview");
              if (printFrame.current !== null) cancelAnimationFrame(printFrame.current);
              if (printFrame2.current !== null) cancelAnimationFrame(printFrame2.current);
              printFrame.current = requestAnimationFrame(() => {
                printFrame.current = null;
                printFrame2.current = requestAnimationFrame(() => {
                  printFrame2.current = null;
                  window.print();
                });
              });
            }}
            onJumpToFinancial={() => focusEditorTarget('[data-testid="panel-financial"]')}
            onJumpToMissing={() => {
              document.getElementById("still-needed-card")?.scrollIntoView({ block: "center" });
            }}
          />
          <MakeAnother
            saved={doc.data}
            unsaved={finDirty || !["idle", "saved"].includes(state)}
            onSaveNow={() => saveEverything()}
          />
        </aside>
      </div>
      <div
        className="held-actions sticky bottom-[calc(env(safe-area-inset-bottom)+4.25rem)] z-20 mt-6 flex flex-wrap items-center justify-between gap-2 rounded-md border border-border bg-card px-3 py-2.5 shadow-[var(--shadow-md)] lg:hidden"
        aria-label="Quick document actions"
        data-testid="bar-mobile-editor"
      >
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            onClick={() => setTab(tab === "edit" ? "preview" : "edit")}
            data-testid="button-mobile-toggle-preview"
          >
            {tab === "edit" ? "Preview" : "Back to edit"}
          </button>
          {finDirty ? (
            <button
              type="button"
              className="btn btn-primary btn-sm"
              onClick={applyFinancial}
              data-testid="button-mobile-apply-financial"
            >
              Apply totals
            </button>
          ) : state === "dirty" ? (
            <button
              type="button"
              className="btn btn-primary btn-sm"
              onClick={() => saveEverything()}
              data-testid="button-mobile-save"
            >
              <Save className="h-4 w-4" aria-hidden="true" /> Save
            </button>
          ) : null}
        </div>
        <a href="#private-exports" className="btn btn-ink btn-sm" data-testid="link-mobile-export">
          <Download className="h-4 w-4" aria-hidden="true" /> Download
        </a>
      </div>
    </div>
  );
}
