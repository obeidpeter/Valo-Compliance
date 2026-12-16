import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { LAUNCH_APPROVAL, type LaunchApproval } from "@workspace/valo-core/launch-approval";
import { LIVE_EMAIL_APPROVAL, type LiveEmailApproval } from "@workspace/valo-core/live-email-approval";
import {
  LIVE_PAYMENTS_APPROVAL,
  type LivePaymentsApproval,
} from "@workspace/valo-core/live-payments-approval";
import { repositoryRoot } from "./architecture-check";

const checklist = readFileSync(join(repositoryRoot, "docs/valo/launch-checklist.md"), "utf8");
const sha256 = (text: string) => createHash("sha256").update(text).digest("hex");

/** What is wrong with an approval of the launch: it names a real day, as YYYY-MM-DD, and the SHA-256 of the
 * checklist's exact text, so an approval of another text, or of this one before a change, is none. */
function approvalProblems(approval: LaunchApproval | null, text: string): string[] {
  if (approval === null) return [];
  const problems: string[] = [];
  const day = Date.parse(`${approval.approvedOn}T00:00:00Z`);
  if (
    !/^\d{4}-\d{2}-\d{2}$/.test(approval.approvedOn) ||
    Number.isNaN(day) ||
    new Date(day).toISOString().slice(0, 10) !== approval.approvedOn
  )
    problems.push("approvedOn is not a day");
  if (approval.checklistSha256 !== sha256(text)) problems.push("checklistSha256 is not the checklist's own");
  return problems;
}

test("an approval of the launch names the day and the checklist's own text, so a changed checklist is approved again", () => {
  assert.deepEqual(approvalProblems(LAUNCH_APPROVAL, checklist), []);
  const approval = { approvedOn: "2026-11-29", checklistSha256: sha256(checklist) };
  assert.deepEqual(approvalProblems(approval, checklist), []);
  assert.deepEqual(approvalProblems(approval, checklist.replace("Payments", "payments")), [
    "checklistSha256 is not the checklist's own",
  ]);
  assert.deepEqual(
    approvalProblems({ ...approval, checklistSha256: sha256(checklist).toUpperCase() }, checklist),
    ["checklistSha256 is not the checklist's own"],
  );
  for (const approvedOn of ["2026-02-30", "29 November 2026", "2026-11-29T10:00:00Z", ""])
    assert.deepEqual(
      approvalProblems({ ...approval, approvedOn }, checklist),
      ["approvedOn is not a day"],
      approvedOn,
    );
});

test("the launch is not approved: production serves only its health check until the owner approves the checklist", () => {
  // Only the owner's explicit, current approval of docs/valo/launch-checklist.md's exact text changes this.
  assert.equal(LAUNCH_APPROVAL, null);
});

test("the launch checklist says what launching opens, what stays shut and what the owner confirms first", () => {
  for (const heading of [
    "## What launching opens, in production only",
    "## What stays shut until its own approval",
    "## What the owner confirms first",
  ])
    assert.ok(checklist.includes(`\n${heading}\n`), heading);
  for (const shut of ["Payments:", "Emails:", "Customer AI:", "Content tools in production:"])
    assert.ok(checklist.includes(`- ${shut}`), shut);
  assert.ok(checklist.includes("`LAUNCH_APPROVAL` (`lib/valo-core/src/launch-approval.ts`) is null"));
});

// docs/architecture/live-payments.md: the owner's approval of live payments is read the same way.
const paymentsChecklist = readFileSync(join(repositoryRoot, "docs/valo/live-payments-checklist.md"), "utf8");

test("an approval of live payments names the day and its own checklist's exact text, and no other approval stands for it", () => {
  const asLaunch = (approval: LivePaymentsApproval | null): LaunchApproval | null => approval;
  assert.deepEqual(approvalProblems(asLaunch(LIVE_PAYMENTS_APPROVAL), paymentsChecklist), []);
  const approval: LivePaymentsApproval = {
    approves: "live-payments",
    approvedOn: "2026-11-29",
    checklistSha256: sha256(paymentsChecklist),
  };
  assert.deepEqual(approvalProblems(approval, paymentsChecklist), []);
  assert.deepEqual(approvalProblems(approval, paymentsChecklist.replace("PAY-010", "PAY-011")), [
    "checklistSha256 is not the checklist's own",
  ]);
  // The launch checklist's hash is not an approval of live payments, nor theirs of the launch.
  assert.deepEqual(approvalProblems({ ...approval, checklistSha256: sha256(checklist) }, paymentsChecklist), [
    "checklistSha256 is not the checklist's own",
  ]);
  assert.notEqual(sha256(checklist), sha256(paymentsChecklist));
});

test("live payments are not approved: no process takes a real payment until the owner approves their checklist", () => {
  // Only the owner's explicit, current approval of docs/valo/live-payments-checklist.md's exact text changes this.
  assert.equal(LIVE_PAYMENTS_APPROVAL, null);
});

test("the live payments checklist says what live payments open, what stays shut and what the owner confirms first", () => {
  for (const heading of [
    "## What live payments open, in a launched production only",
    "## What stays shut",
    "## What the owner confirms first",
  ])
    assert.ok(paymentsChecklist.includes(`\n${heading}\n`), heading);
  for (const shut of [
    "Recurring subscriptions, wallets, split settlements, transfers and provider collections (PAY-010)",
    "Test payments in production.",
    "Refunds of live orders, until Valo's own refund policy is recorded",
    "Emails:",
  ])
    assert.ok(paymentsChecklist.includes(`- ${shut}`), shut);
  for (const confirmed of [
    "The launch:",
    "The merchant:",
    "The keys:",
    "The webhook:",
    "The receipt:",
    "The terms:",
    "The privacy notice:",
    "The first payment:",
  ])
    assert.ok(paymentsChecklist.includes(confirmed), confirmed);
  assert.ok(
    paymentsChecklist.includes(
      "`LIVE_PAYMENTS_APPROVAL` (`lib/valo-core/src/live-payments-approval.ts`) is null",
    ),
  );
  // The launch checklist sends the owner to this one for payments.
  assert.ok(checklist.includes("[live payments checklist](live-payments-checklist.md)"));
});

// docs/architecture/messages.md, part 2: the owner's approval of live email in production is read the same way.
const emailChecklist = readFileSync(join(repositoryRoot, "docs/valo/live-email-checklist.md"), "utf8");

test("an approval of live email names the day and its own checklist's exact text, and no other approval stands for it", () => {
  const asLaunch = (approval: LiveEmailApproval | null): LaunchApproval | null => approval;
  assert.deepEqual(approvalProblems(asLaunch(LIVE_EMAIL_APPROVAL), emailChecklist), []);
  const approval: LiveEmailApproval = {
    approves: "live-email",
    approvedOn: "2026-12-16",
    checklistSha256: sha256(emailChecklist),
  };
  assert.deepEqual(approvalProblems(approval, emailChecklist), []);
  assert.deepEqual(approvalProblems(approval, emailChecklist.replace("DMARC", "dmarc")), [
    "checklistSha256 is not the checklist's own",
  ]);
  // Neither the launch checklist's hash nor the live payments checklist's is an approval of live email.
  for (const other of [checklist, paymentsChecklist]) {
    assert.deepEqual(approvalProblems({ ...approval, checklistSha256: sha256(other) }, emailChecklist), [
      "checklistSha256 is not the checklist's own",
    ]);
    assert.notEqual(sha256(other), sha256(emailChecklist));
  }
});

test("live email is not approved: production emails no one until the owner approves its checklist", () => {
  // Only the owner's explicit, current approval of docs/valo/live-email-checklist.md's exact text changes this.
  assert.equal(LIVE_EMAIL_APPROVAL, null);
});

test("the live email checklist says what live email opens, what stays shut and what the owner confirms first", () => {
  for (const heading of [
    "## What live email opens, in a launched production only",
    "## What stays shut",
    "## What the owner confirms first",
  ])
    assert.ok(emailChecklist.includes(`\n${heading}\n`), heading);
  for (const shut of ["Task reminders:", "Marketing email:", "Replies by email", "Opens and clicks:"])
    assert.ok(emailChecklist.includes(`- ${shut}`), shut);
  for (const confirmed of [
    "The launch:",
    "The sender:",
    "The key:",
    "The limits:",
    "The webhook:",
    "The processor:",
    "The privacy notice:",
    "The words:",
    "The first message:",
  ])
    assert.ok(emailChecklist.includes(confirmed), confirmed);
  assert.ok(
    emailChecklist.includes("`LIVE_EMAIL_APPROVAL` (`lib/valo-core/src/live-email-approval.ts`) is null"),
  );
  // The launch and live payments checklists send the owner to this one for email.
  assert.ok(checklist.includes("[live email checklist](live-email-checklist.md)"));
  assert.ok(paymentsChecklist.includes("[live email checklist](live-email-checklist.md)"));
});
