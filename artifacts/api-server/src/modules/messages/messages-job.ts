import type { MessageSender } from "./message-sender";
import { recordDeliveryReports } from "./valo-email-events";
import { dispatchDueMessages } from "./valo-message-dispatcher";
import { oweNoticeDigests } from "./valo-notice-digests";
import { dispatchDueSupportEmails, oweSupportDigests } from "./valo-support-emails";

/**
 * The worker's `messages` task, each minute (docs/architecture/messages.md, parts 1, 3, 6 and 7): it records
 * the message each ended day's notices owe, and the day's message each member of support staff is owed, offers
 * each due message to the sender, and each due support email, then records what the email provider has
 * reported about the messages it took. Each part runs whatever became of the others, so a day that cannot be
 * recorded or a message that cannot be offered never holds back a report, and the task fails if any part did.
 *
 * `scope` keeps a test's run to one workspace, and a support email belongs to none, so a run with it owes and
 * offers no support email; `parts` lets a test fail one part.
 */
export async function runMessagesJob(
  sender: MessageSender | null,
  now = new Date(),
  scope?: { workspaceId: string },
  parts: {
    owe?: typeof oweNoticeDigests;
    digests?: typeof oweSupportDigests;
    offer: typeof dispatchDueMessages;
    support?: typeof dispatchDueSupportEmails;
    record: typeof recordDeliveryReports;
  } = {
    owe: oweNoticeDigests,
    digests: oweSupportDigests,
    offer: dispatchDueMessages,
    support: dispatchDueSupportEmails,
    record: recordDeliveryReports,
  },
) {
  const failures: unknown[] = [];
  const keep = (error: unknown) => {
    failures.push(error);
    return null;
  };
  const notices = await (parts.owe ?? oweNoticeDigests)(now, scope).catch(keep);
  const digests = scope ? null : await (parts.digests ?? oweSupportDigests)(now).catch(keep);
  const offered = await parts.offer(sender, now, scope).catch(keep);
  const support = scope ? null : await (parts.support ?? dispatchDueSupportEmails)(sender, now).catch(keep);
  const reports = await parts.record(now).catch(keep);
  if (failures.length) throw new AggregateError(failures, "MESSAGES_JOB_PARTIALLY_FAILED");
  return { ...offered, reports, notices, digests, support };
}
