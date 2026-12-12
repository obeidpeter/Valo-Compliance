import assert from "node:assert/strict";
import { test } from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import type { SupportAction, SupportCaseDetail } from "@/lib/support-case-api";
import { StaffSupportCaseDetail } from "./staff-support-case-detail";

/** A request from someone who could not sign in, as staff read it, with one reply sent by email. */
const detail = (replyByEmail: boolean, sourceKind: "access" | "workspace" = "access"): SupportCaseDetail => ({
  case: {
    id: "00000000-0000-4000-8000-00000000c101",
    reference: "VALO-ACCESS-00000000-0000-4000-8000-00000000c201",
    sourceKind,
    category: "account_access",
    status: "in_progress",
    version: 3,
    updatedAt: "2026-11-29T09:00:00.000Z",
    scope: "Synthetic request from someone who cannot sign in.",
    contactEmail: "synthetic-reply@example.invalid",
    sharingConsent: false,
    assignedTo: null,
  },
  messages: [
    {
      id: "00000000-0000-4000-8000-00000000c301",
      body: "Synthetic reply sent by email.",
      createdAt: "2026-11-29T08:00:00.000Z",
      authorKind: "staff",
      visibility: "internal",
      email: {
        status: "recorded",
        reason: null,
        delivery: null,
        deliveryAt: null,
        updatedAt: "2026-11-29T08:01:00.000Z",
      },
    },
  ],
  messagesPage: 1,
  messagePageSize: 50,
  moreMessages: false,
  events: [],
  eventsTruncated: false,
  escalations: [],
  escalationsTruncated: false,
  replyByEmail,
  notice: "Synthetic notice.",
});
const render = (data: SupportCaseDetail, action: SupportAction = "reply") =>
  renderToStaticMarkup(
    <StaffSupportCaseDetail
      detail={{ data, isLoading: false, isFetching: false, isError: false, error: null }}
      detailDenied={false}
      assignees={{
        data: { assignees: [] },
        isLoading: false,
        isFetching: false,
        isError: false,
        error: null,
        refetch: async () => undefined,
      }}
      messagesPage={1}
      onMessagesPage={() => undefined}
      action={action}
      onAction={() => undefined}
      body=""
      onBody={() => undefined}
      assignee=""
      onAssignee={() => undefined}
      targetKind="content"
      onTargetKind={() => undefined}
      targetId=""
      onTargetId={() => undefined}
      fieldsLocked={false}
      operationLocked={false}
      actionAllowed
      validInput={false}
      mutationPending={false}
      mutationError={null}
      conflict={false}
      uncertain={false}
      canRetryUncertain={false}
      saved=""
      onReload={() => undefined}
      onSubmit={() => undefined}
      onDiscard={() => undefined}
      onRetryUncertain={() => undefined}
    />,
  );
const option = (html: string) =>
  /<option value="email_reply"([^>]*)>Send a reply by email<\/option>/.exec(html)?.[1];

// docs/architecture/messages.md, slice 4b (SRV-002, IAM-001).
test("a reply is offered by email only on a request from someone who could not sign in, while replies by email are switched on", () => {
  assert.equal(option(render(detail(true))), "");
  assert.match(option(render(detail(false))) ?? "missing", /disabled/);
  assert.match(option(render(detail(true, "workspace"))) ?? "missing", /disabled/);
});

test("writing a reply by email names the address, says nobody verified it and that it should hold nothing from any account", () => {
  const html = render(detail(true), "email_reply");
  assert.match(html, /Reply to email to the address on the request/);
  assert.match(html, /data-testid="support-email-reply-notice"/);
  assert.match(html, /emailed to synthetic-reply@example\.invalid, as you write it,\s+and saved on the case/);
  assert.match(html, /Valo has not verified that address: anyone could have typed it/);
  assert.match(html, /nothing from any account, workspace or\s+document/);
  assert.match(html, /Save and email the reply/);
  // Saving a reply on the case says nothing of email.
  assert.doesNotMatch(render(detail(true)), /support-email-reply-notice/);
});

test("each reply sent by email shows how it stands beside it in the conversation", () => {
  const html = render(detail(true));
  assert.match(html, /Reply by email · Not emailed/);
  assert.match(html, /data-testid="support-email-state">Nothing was emailed: Valo was not sending emails/);
});
