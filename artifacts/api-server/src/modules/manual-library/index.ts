/**
 * The manual-library module's public entry: the staff library (decision 0018), where Content editors
 * draft, publish, review, hold and withdraw library entries, and the readers of what it released. Code
 * outside artifacts/api-server/src/modules/manual-library imports only this file (repository rule
 * `module-boundary`); tests may import the module's files directly. It loads the database client only
 * inside the functions that query it.
 *
 * - library-rows.ts: the library's row and transaction types, and the helpers its files share.
 * - entry-checks.ts: how a template's form text fits its form, a template's entry details and a
 *   regulatory article's record, as a draft gives them.
 * - library-currency.ts: an entry's earlier release and the note of what changed since, what keeps a
 *   published version from new use (a hold or an overdue review), and when each is due for review.
 * - library-holds.ts: the holds on published versions, and the entries a support referral can point
 *   at and hold.
 * - library-editor.ts: the Content editor's transaction and checks, the staff list, an entry's
 *   detail, and the reviews and holds a Content editor records.
 * - library-drafts.ts: saving a draft, and publishing or withdrawing a version.
 * - library-downloads.ts: a revision's file for staff, a released free template's file and a
 *   purchased premium template's file.
 * - released-entries.ts: what workspaces and the public library read of the released entries.
 * - retained-filing.ts: where each draft kept in the repository stands in the library, and filing
 *   them as private drafts.
 *
 * Imported only within the module and by tests, and not re-exported: files.ts, form-text-maps.ts,
 * retained.ts, retained-entry-details.ts and retained-guidance-record.ts.
 */
export { escapeLikePattern, isManualTemplate } from "./library-rows";
export { entryDetails, formTextFit, guidanceRecord } from "./entry-checks";
export { previousRelease, recordChange } from "./library-currency";
export {
  holdForReferral,
  holdRecord,
  holdsReady,
  openHold,
  openHolds,
  referableLibraryEntries,
  referredLibraryEdition,
} from "./library-holds";
export {
  authorizeManualEditor,
  getManualRevision,
  holdManualEntry,
  listManualLibrary,
  recordManualReview,
} from "./library-editor";
export type { ManualLibraryListFilters } from "./library-editor";
export { actOnManualRevision, saveManualDraft } from "./library-drafts";
export {
  privateManualFile,
  purchasedManualCopy,
  purchasedManualFile,
  purchasedManualPdf,
  releasedManualFile,
} from "./library-downloads";
export { freeLibraryEdition, liveLibraryTemplates, releasedManualEntries } from "./released-entries";
export { RETAINED_DRAFTS_PER_REQUEST, loadRetainedDrafts, retainedDraftStatus } from "./retained-filing";
