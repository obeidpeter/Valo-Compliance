import { premiumEditions, type PremiumEdition } from "./premium-editions";
import { baselineTemplates } from "@workspace/valo-core";
import { liveLibraryTemplates } from "../manual-library";
import { matchingOwnedForms } from "../documents";
import { and, desc, eq, sql, inArray } from "drizzle-orm";
import {
  db,
  valoContentVersions,
  valoOrders,
  valoRefundRequests,
  valoEvents,
  valoPaymentDisputes,
} from "@workspace/db";
import { activeTemplatePrices, isFreeBaselineTemplate, liveOperationalVersions } from "../catalogue";
import { authorizeWorkspaceRead, type WorkspaceActor } from "../workspaces";
import { commercialSettingChoice } from "../commercial-settings";
import { paymentsMode } from "./valo-paystack-contract";
import { allows } from "../../platform/profile-capabilities";
import { testOrders } from "./valo-refund-provider";
import { purchasesMessage } from "./payment-words";
import { refundPolicyWordsInEffect } from "./refund-policy";
import { verifiedEditions } from "./checkout-editions";
import { bundleOffers } from "./bundle-orders";
import { applyBundleProration } from "./bundles";
import { display, originalReceiptActions } from "./valo-commerce-records";
/** The released catalogue. It reads publication artifacts from storage and takes its own
 * pooled connections, so call it outside transactions: a caller that holds a transaction's
 * connection while it waits for another lets enough concurrent requests exhaust the pool. */
type OwnedPrice = { offerId: string; edition: string; title: string; carries: boolean };
async function commercialCatalogue(
  ownedPrices: OwnedPrice[] = [],
  formMatches: ReadonlyMap<string, string> = new Map(),
  manualFormats: ReadonlyMap<string, "docx" | "pdf"> = new Map(),
) {
  const [released, prices] = await Promise.all([liveOperationalVersions(), activeTemplatePrices()]);
  const reviewedIds = new Set(released.filter((v) => !isFreeBaselineTemplate(v.templateId)).map((v) => v.id));
  const editionVersions = new Map(released.map((v) => [v.id, v.version]));
  const guided = baselineTemplates.filter((t) => t.access === "premium" && t.guided);
  const guidedEditions = new Map<string, string>();
  for (const version of released) {
    if (guided.some((t) => t.id === version.templateId)) guidedEditions.set(version.id, version.templateId);
  }
  // The staff library's published premium editions download for their buyers; one held for its review
  // is not offered (docs/architecture/guidance-currency.md, slice 2).
  const manualIds = new Set<string>();
  const offeredManualIds = new Set<string>();
  if ((prices.length || ownedPrices.length) && allows("customer-features")) {
    const { rows } = await db.execute<PremiumEdition>(premiumEditions(null));
    for (const { edition, held } of rows) {
      manualIds.add(edition);
      if (!held) offeredManualIds.add(edition);
    }
    if (ownedPrices.length && offeredManualIds.size) {
      for (const row of await liveLibraryTemplates(db)) {
        editionVersions.set(row.id, row.version);
        const template = guided.find((t) => t.title.toLowerCase() === row.title.toLowerCase());
        if (template && offeredManualIds.has(row.id)) guidedEditions.set(row.id, template.id);
      }
    }
  }
  const offers = prices
    .filter(({ edition }) => reviewedIds.has(edition) || offeredManualIds.has(edition))
    .map(({ edition, product }) => ({ manual: manualIds.has(edition), product }));
  // A purchase whose edition was replaced carries to its template's released edition at no further
  // charge (docs/architecture/editions.md, slice 2): it downloads that edition instead.
  const carried = new Map<
    string,
    { edition: string; version: number; boughtVersion: number; manual: boolean }
  >();
  const replaced = ownedPrices.filter(({ edition }) => !reviewedIds.has(edition) && !manualIds.has(edition));
  if (replaced.length && allows("customer-features")) {
    const { rows } = await db.execute<{
      bought: string;
      bought_version: number;
      edition: string;
      version: number;
    }>(sql`select bought, bought_version, edition, version from public.valo_workspace_carried_editions()`);
    for (const row of rows)
      carried.set(row.bought, {
        edition: row.edition,
        version: row.version,
        boughtVersion: row.bought_version,
        manual: true,
      });
    const live = new Map(released.map((version) => [version.templateId, version]));
    // On the reviewed route, only a purchase whose order recorded that it carries reaches the template's
    // released version (docs/architecture/commercial-settings.md, slice 3b).
    const carrying = replaced.filter(({ carries }) => carries).map(({ edition }) => edition);
    const bought = carrying.length
      ? await db
          .select({
            id: valoContentVersions.id,
            templateId: valoContentVersions.templateId,
            version: valoContentVersions.version,
          })
          .from(valoContentVersions)
          .where(inArray(valoContentVersions.id, carrying))
      : [];
    for (const row of bought) {
      const now = live.get(row.templateId);
      if (now && now.id !== row.id && reviewedIds.has(now.id))
        carried.set(row.id, {
          edition: now.id,
          version: now.version,
          boughtVersion: row.version,
          manual: false,
        });
    }
  }
  const download = (edition: string, manual: boolean) => {
    const isManualDocx = manual && manualFormats.get(edition) === "docx";
    return {
      downloadVersion: editionVersions.get(edition),
      ...(guidedEditions.has(edition) && {
        guidedStart: {
          templateId: guidedEditions.get(edition)!,
          edition,
          matchesEdition: formMatches.get(edition) === guidedEditions.get(edition),
        },
      }),
      downloadPath: manual
        ? "/api/workspace/manual-premium-templates/" + edition + "/download"
        : "/api/workspace/templates/" + edition + "/files/docx",
      ...((!manual || isManualDocx) && {
        pdfDownloadPath: manual
          ? "/api/workspace/manual-premium-templates/" + edition + "/files/pdf"
          : "/api/workspace/templates/" + edition + "/files/pdf",
      }),
      ...(isManualDocx && {
        editableCopyPath: "/api/workspace/manual-premium-templates/" + edition + "/draft",
      }),
    };
  };
  const ownedDownloads = ownedPrices.flatMap((price) => {
    if (reviewedIds.has(price.edition) || manualIds.has(price.edition))
      return [{ ...price, ...download(price.edition, manualIds.has(price.edition)) }];
    const next = carried.get(price.edition);
    return next
      ? [
          {
            ...price,
            ...download(next.edition, next.manual),
            carried: { boughtVersion: next.boughtVersion, version: next.version },
          },
        ]
      : [];
  });
  return { offers, ownedDownloads };
}
export async function commerceProducts() {
  return (await commercialCatalogue()).offers.map((offer) => offer.product);
}
/** Ownership follows the edition and the terms originally purchased, even after its sale price changes. */
export async function ownedTemplateEditions(actor: WorkspaceActor) {
  const { owned, reviewed } = await db.transaction(async (tx) => {
    await authorizeWorkspaceRead(tx, actor);
    const { rows } = await tx.execute<{ edition: string; carries: boolean }>(
      sql`${verifiedEditions(actor)} order by edition`,
    );
    // A purchase carries to its template's released edition (docs/architecture/editions.md, slice 2)
    // under the access rule its order recorded (docs/architecture/commercial-settings.md, slice 3b): the
    // staff library's through its owner's function, the reviewed route's by its template.
    const { rows: carried } = await tx.execute<{ edition: string }>(
      sql`select edition from public.valo_workspace_carried_editions()`,
    );
    const editions = rows.map((row) => row.edition);
    const carrying = rows.filter((row) => row.carries).map((row) => row.edition);
    const reviewed = carrying.length
      ? await tx
          .select({ templateId: valoContentVersions.templateId })
          .from(valoContentVersions)
          .where(inArray(valoContentVersions.id, carrying))
      : [];
    return { owned: [...editions, ...carried.map((row) => row.edition)], reviewed };
  });
  if (reviewed.length) {
    // The released catalogue takes its own connections, so it is read after the transaction.
    const templates = new Set(reviewed.map((row) => row.templateId));
    for (const version of await liveOperationalVersions())
      if (templates.has(version.templateId)) owned.push(version.id);
  }
  return [...new Set(owned)].sort();
}
export async function purchases(actor: WorkspaceActor) {
  const { ownedPrices, heldEditions, formMatches, manualFormats, ...listing } = await db.transaction(
    async (tx) => {
      await authorizeWorkspaceRead(tx, actor);
      const orderRows = await tx
        .select()
        .from(valoOrders)
        .where(eq(valoOrders.workspaceId, actor.workspaceId))
        .orderBy(desc(valoOrders.createdAt))
        .limit(101);
      const hasMoreOrders = orderRows.length > 100;
      const orders = orderRows.slice(0, 100);
      const orderIds = orders.map((o) => o.id);
      const refundsByOrder = new Map<string, (typeof valoRefundRequests.$inferSelect)[]>();
      const disputeByOrder = new Map<string, string>();
      const originalReceipts = new Set<string>();
      if (orderIds.length) {
        const refunds = await tx
          .select()
          .from(valoRefundRequests)
          .where(
            and(
              eq(valoRefundRequests.workspaceId, actor.workspaceId),
              inArray(valoRefundRequests.orderId, orderIds),
            ),
          )
          .orderBy(desc(valoRefundRequests.createdAt));
        const disputes = await tx
          .select({ orderId: valoPaymentDisputes.orderId, status: valoPaymentDisputes.status })
          .from(valoPaymentDisputes)
          .where(
            and(
              eq(valoPaymentDisputes.workspaceId, actor.workspaceId),
              inArray(valoPaymentDisputes.orderId, orderIds),
            ),
          )
          .orderBy(desc(valoPaymentDisputes.checkedAt));
        const receiptEvents = await tx
          .select({ id: valoEvents.entityId })
          .from(valoEvents)
          .where(
            and(
              eq(valoEvents.workspaceId, actor.workspaceId),
              inArray(valoEvents.entityId, orderIds),
              inArray(valoEvents.action, originalReceiptActions),
            ),
          );
        for (const refund of refunds) {
          const list = refundsByOrder.get(refund.orderId);
          if (list) list.push(refund);
          else refundsByOrder.set(refund.orderId, [refund]);
        }
        for (const dispute of disputes) {
          if (!disputeByOrder.has(dispute.orderId)) disputeByOrder.set(dispute.orderId, dispute.status);
        }
        for (const event of receiptEvents) originalReceipts.add(event.id);
      }
      // A template a bundle granted that has no price of its own is listed by its edition, with the title its
      // order copied (docs/architecture/commercial-settings.md, slice 4c).
      const ownedPrices = await tx.execute<OwnedPrice>(sql`
      select p.id as "offerId", p.content_version_id as edition, p.title, owned.carries
      from public.valo_prices p join (${verifiedEditions(actor)}) owned on owned.edition=p.content_version_id
      where p.effective_from<=now() and length(p.approval_reference)>0
      union all
      select owned.edition, owned.edition, named.title, owned.carries
      from (${verifiedEditions(actor)}) owned
      cross join lateral (
        select x.granted->>'title' as title
          from public.valo_entitlements e
          join public.valo_orders o on o.id = e.order_id and o.workspace_id = e.workspace_id
          cross join lateral jsonb_array_elements(o.line->'editions') as x(granted)
         where e.workspace_id = ${actor.workspaceId}::uuid and e.content_version_id = owned.edition
           and o.bundle_id is not null and x.granted->>'contentVersionId' = owned.edition::text
         limit 1) named
      where not exists (
        select from public.valo_prices p where p.content_version_id = owned.edition
           and p.effective_from <= now() and length(p.approval_reference) > 0)
      order by 1`);
      // The editions the workspace holds, bought or carried to: a bundle that includes one is not offered.
      const { rows: carried } = await tx.execute<{ edition: string }>(
        sql`select edition from public.valo_workspace_carried_editions()`,
      );
      const heldEditions = new Set([
        ...ownedPrices.rows.map((row) => row.edition),
        ...carried.map((row) => row.edition),
      ]);
      const heldList = [...heldEditions];
      const { rows: formatRows } =
        heldList.length && allows("customer-features")
          ? await tx.execute<{ edition: string; format: "docx" | "pdf" }>(sql`
            select u.edition, f.format
              from unnest(array[${sql.join(
                heldList.map((id) => sql`${id}::uuid`),
                sql`, `,
              )}]) as u(edition)
              cross join lateral public.valo_manual_purchased_file(u.edition) f
          `)
          : { rows: [] };
      const manualFormats = new Map(formatRows.map((row) => [row.edition, row.format]));
      const liveRefundPolicy = testOrders() ? null : await refundPolicyWordsInEffect(tx);
      return {
        ownedPrices: ownedPrices.rows,
        formMatches: ownedPrices.rows.length ? await matchingOwnedForms(tx) : new Map<string, string>(),
        heldEditions,
        manualFormats,
        // The access rule a purchase made now records (slice 3b), which the buyer accepts with the licence.
        purchaseCarriesToLaterEditions: await commercialSettingChoice(
          tx,
          "purchase_carries_to_later_editions",
        ),
        available: true,
        livePaymentsEnabled: paymentsMode() === "live",
        checkoutAvailable: paymentsMode() !== null,
        // A launched production's orders are live ones, whether live payments are on now or not.
        ordersInTestMode: testOrders(),
        // The version of Valo's refund policy in effect, under which a live order's refund is asked for (live
        // payments, slice 2c), or none for test orders and while none is recorded.
        liveRefundPolicy,
        hasMoreOrders,
        message: purchasesMessage(testOrders(), paymentsMode() === "live"),
        orders: orders.map((o) =>
          display(
            o,
            refundsByOrder.get(o.id) ?? [],
            disputeByOrder.get(o.id) ?? null,
            originalReceipts.has(o.id),
            liveRefundPolicy?.words,
          ),
        ),
      };
    },
  );
  // After the transaction: the catalogue takes its own connections. It holds no tenant data.
  const catalogue = await commercialCatalogue(ownedPrices, formMatches, manualFormats);
  const bundles = (await bundleOffers()).flatMap((offer) => {
    const prorated = applyBundleProration(offer, heldEditions);
    return prorated ? [prorated] : [];
  });
  return {
    ...listing,
    products: catalogue.offers.map((offer) => offer.product),
    bundles,
    ownedDownloads: catalogue.ownedDownloads,
  };
}
export { commercialCatalogue };
