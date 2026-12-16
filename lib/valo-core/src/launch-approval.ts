/**
 * The owner's approval of the launch (docs/architecture/launch-change.md): null until the owner approves the exact
 * text of docs/valo/launch-checklist.md, then the day of the approval and the SHA-256 of that text. Production serves
 * past its health check, lets search engines index its public pages and drops its development notices only while it
 * is set, and the API, the worker, the commands and the web app all read it here. Only the owner's explicit, current
 * approval of the checklist's exact text changes it: a test refuses a hash that is not the file's own, and keeps it
 * null until the owner approves.
 */
export type LaunchApproval = {
  /** The day the owner approved the checklist, as YYYY-MM-DD. */
  readonly approvedOn: string;
  /** The SHA-256 of the checklist's exact text the owner approved, in lowercase hexadecimal. */
  readonly checklistSha256: string;
};

export const LAUNCH_APPROVAL: LaunchApproval | null = null;
