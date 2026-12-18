import { randomUUID } from "node:crypto";
import { commercialCatalogue, commerceProducts } from "./valo-commerce-catalogue";
import { audit, limit, ownedOrder, presentOrder, type Tx } from "./valo-commerce-records";
import { refreshOrder } from "./valo-commerce-settlement";
import { premiumEditions, type PremiumEdition } from "./premium-editions";
import { and, eq, isNull, sql } from "drizzle-orm";
import { db, valoPrices, valoOrders, valoEvents } from "@workspace/db";
import { authorizeWorkspaceWrite, type WorkspaceActor } from "../workspaces";
import { commercialSettingChoice } from "../commercial-settings";
import { ValoProblem } from "../../platform/valo-problem";
import { paystack, paymentsClosed, paymentsConfigured } from "./valo-paystack-contract";
import { trustedSiteOrigin } from "../../platform/site-origin";
import { CreateCommerceOrderBody } from "@workspace/api-zod";
import { testOrders } from "./valo-refund-provider";
import { assertSafetyActive, withSafetyDispatch } from "../sources";
import { singleRow } from "../../platform/rows";
import {
  assertPayableOrder,
  bundleOrderTerms,
  endedEditionOrders,
  lockCheckoutWorkspace,
  openEditionOrder,
  orderEditions,
  priceOrderTerms,
  verifiedEditions,
  type OrderOffer,
} from "./checkout-editions";
import { bundleForOrder, bundleOffers } from "./bundle-orders";
import { proratedBundlePrice } from "./bundles";
export { commerceProducts, ownedTemplateEditions, purchases } from "./valo-commerce-catalogue";
export {
  purchaseReceipt,
  purchaseReceiptOrder,
  recoverSyntheticPurchaseReceipt,
  refreshOrder,
  requestRefund,
  settleVerifiedOrder,
} from "./valo-commerce-settlement";
export { processPaymentEvents, recordPaymentEvent } from "./valo-commerce-events";
/** Ends an order's or a checkout's transaction before it writes anything: the provider is to be asked
 * about these earlier orders first. Only afterALookAtEndedOrders catches it. */
class EndedOrdersUnchecked extends Error {
  constructor(readonly orders: string[]) {
    super("ENDED_ORDERS_UNCHECKED");
  }
}
/**
 * PAY-006 (docs/architecture/order-safety.md, slice 4). Called in the transaction that is about to make
 * another order for these editions, or to start a payment for one, once its other checks have passed. An
 * earlier order for one of them that ended abandoned or failed may have been paid since. So the
 * transaction ends here, with nothing written, for the provider to be asked outside it. Without a
 * merchant there is nobody to ask, and no payment can be started either.
 */
async function endedOrdersLookedAt(tx: Tx, actor: WorkspaceActor, editions: string[], looked: boolean) {
  if (looked || !paymentsConfigured()) return;
  const ended = await endedEditionOrders(tx, actor, editions);
  if (ended.length) throw new EndedOrdersUnchecked(ended);
}
/**
 * Runs `attempt`. Where it stops for earlier orders to be asked about, the provider is asked about each,
 * outside any transaction, and `attempt` runs once more. An order paid since is settled by the asking,
 * so the second run finds a payment on record and makes or starts nothing. One the provider still calls
 * unpaid leaves the second run to do what the first would have. If the provider cannot be asked, nothing
 * new is made or started: Valo cannot tell whether the customer has paid.
 */
async function afterALookAtEndedOrders<T>(actor: WorkspaceActor, attempt: (looked: boolean) => Promise<T>) {
  try {
    return await attempt(false);
  } catch (stopped) {
    if (!(stopped instanceof EndedOrdersUnchecked)) throw stopped;
    for (const id of stopped.orders) {
      try {
        await refreshOrder(actor, id);
      } catch (problem) {
        // The provider's own refusals speak of "this order"; here the customer asked for another.
        if (problem instanceof ValoProblem && problem.status === 503)
          throw new ValoProblem(
            503,
            "Paystack could not be asked about your earlier order just now, so nothing new was started. Try again in a few minutes.",
          );
        throw problem;
      }
    }
    return attempt(true);
  }
}
export async function createOrder(actor: WorkspaceActor, raw: unknown) {
  const input = CreateCommerceOrderBody.strict().parse(raw);
  // An order buys one template's price or one bundle's version (docs/architecture/commercial-settings.md,
  // slice 4c).
  if ((input.priceId === undefined) === (input.bundleId === undefined))
    throw new ValoProblem(422, "Choose one template or one bundle to buy. No order was created.");
  const { bundleId } = input;
  if (bundleId !== undefined)
    return afterALookAtEndedOrders(actor, (looked) =>
      createBundleOrder(actor, { ...input, bundleId }, looked),
    );
  const priceId = input.priceId!;
  // Before the transaction: see commerceProducts.
  const offer = (await commercialCatalogue()).offers.find((entry) => entry.product.id === priceId);
  return afterALookAtEndedOrders(actor, (looked) => priceOrder(actor, { ...input, priceId }, offer, looked));
}
/** What a buyer accepted with a new order's request: its key, the licence and the access rule. */
type OrderRequest = {
  requestKey: string;
  acceptedLicenceVersion: string;
  acceptedCarriesToLaterEditions: boolean;
};
/** A new order's price or bundle version, as placeOrder takes it, with the words its refusals use. */
type OrderToPlace = {
  licenceVersion: string;
  /** The editions the order grants. */
  editions: string[];
  /** The price or the bundle version an open order for those editions is looked for under. */
  match: OrderOffer;
  /** Whether an open order for those editions is for this price or bundle version. */
  sameOffer: (existing: typeof valoOrders.$inferSelect) => boolean;
  /** The refusal while the workspace holds one of those editions. */
  heldMessage: string;
  /** The refusal while an open order on other terms covers one of them. */
  earlierMessage: string;
  /** The order's terms, from the price book. */
  terms: () => ReturnType<typeof priceOrderTerms> | ReturnType<typeof bundleOrderTerms>;
};
/**
 * The order the workspace made earlier with this request key, shown again when the request makes the same
 * choice and refused when it makes another; none when the key is new.
 */
async function replayedOrder(
  tx: Tx,
  actor: WorkspaceActor,
  input: OrderRequest,
  sameChoice: (old: typeof valoOrders.$inferSelect) => boolean,
) {
  const [old] = await tx
    .select()
    .from(valoOrders)
    .where(and(eq(valoOrders.workspaceId, actor.workspaceId), eq(valoOrders.requestKey, input.requestKey)));
  if (!old) return null;
  await authorizeWorkspaceWrite(tx, actor);
  if (
    !sameChoice(old) ||
    old.line.licenceVersion !== input.acceptedLicenceVersion ||
    (old.carriesToLaterEditions ?? true) !== input.acceptedCarriesToLaterEditions
  )
    throw new ValoProblem(
      409,
      "This request key belongs to another choice. Your original order is unchanged.",
    );
  return presentOrder(tx, old);
}
/**
 * The steps a template's order and a bundle's take, in this order, once the price or the bundle version has
 * been read and checked: the licence and the access rule the buyer accepted, the editions the workspace
 * already holds, an open order for them, the earlier orders for them that ended (endedOrdersLookedAt), the
 * workspace's limit, and then the order, made from the price book's terms, and its audit.
 */
async function placeOrder(
  tx: Tx,
  actor: WorkspaceActor,
  input: OrderRequest,
  carries: boolean,
  offer: OrderToPlace,
  looked: boolean,
) {
  if (input.acceptedLicenceVersion !== offer.licenceVersion)
    throw new ValoProblem(409, "The licence changed. Review the current licence before continuing.");
  if (input.acceptedCarriesToLaterEditions !== carries)
    throw new ValoProblem(
      409,
      "What a purchase includes has changed. Review it before continuing. No order was created.",
    );
  if (await holdsAny(tx, actor, offer.editions)) throw new ValoProblem(409, offer.heldMessage);
  const existing = await openEditionOrder(tx, actor, offer.editions, offer.match);
  if (existing) {
    if (
      !offer.sameOffer(existing) ||
      existing.line.licenceVersion !== input.acceptedLicenceVersion ||
      (existing.carriesToLaterEditions ?? true) !== carries
    )
      throw new ValoProblem(409, offer.earlierMessage);
    return presentOrder(tx, existing);
  }
  await endedOrdersLookedAt(tx, actor, offer.editions, looked);
  await limit(tx, actor);
  const id = randomUUID();
  const order = singleRow(
    await tx
      .insert(valoOrders)
      .values({
        id,
        workspaceId: actor.workspaceId,
        requestedBy: actor.identityId,
        requestKey: input.requestKey,
        reference: `${!testOrders() ? "valo" : "valo-test"}-${id}`,
        ...offer.terms(),
        // The database refuses any rule but the one in effect, which this transaction holds.
        carriesToLaterEditions: carries,
      })
      .returning(),
  );
  await audit(tx, actor.workspaceId, actor.identityId, "order.created", id);
  return presentOrder(tx, order);
}
/** A template's order, made in one transaction from the price book: see createOrder. */
async function priceOrder(
  actor: WorkspaceActor,
  input: {
    priceId: string;
    acceptedLicenceVersion: string;
    acceptedCarriesToLaterEditions: boolean;
    requestKey: string;
  },
  offer: { manual: boolean } | undefined,
  looked: boolean,
) {
  const { priceId } = input;
  return db.transaction(async (tx) => {
    await assertSafetyActive(tx, "checkout");
    // Serialize one tenant's idempotency/price selection without trusting browser prices.
    await lockCheckoutWorkspace(tx, actor.workspaceId);
    // The access rule a new order records (docs/architecture/commercial-settings.md, slice 3b), held to the
    // end of this transaction: the buyer accepted it, and the database records the same rule on the order.
    const carries = await commercialSettingChoice(tx, "purchase_carries_to_later_editions", { hold: true });
    const replayed = await replayedOrder(tx, actor, input, (old) => old.priceId === priceId);
    if (replayed) return replayed;
    const [price] = await tx.select().from(valoPrices).where(eq(valoPrices.id, priceId)).for("share");
    await authorizeWorkspaceWrite(tx, actor);
    if (
      !price ||
      !price.approvalReference ||
      +price.effectiveFrom > Date.now() ||
      (price.effectiveTo && +price.effectiveTo <= Date.now()) ||
      !offer
    )
      throw new ValoProblem(
        409,
        "This product is not currently released with an approved price and licence. No order was created.",
      );
    if (offer.manual) {
      // Checked again under the edition's lock: it may have been withdrawn, fallen due for its review
      // or been held by staff since the offer was read.
      const { rows } = await tx.execute<PremiumEdition>(premiumEditions(price.contentVersionId));
      if (!rows[0] || rows[0].held)
        throw new ValoProblem(409, "This template version is no longer available for purchase.");
    } else {
      const heldImpact = await tx.execute(sql`select 1 from public.valo_source_impacts
        where target_kind = 'content' and target_id = ${price.contentVersionId}::uuid limit 1`);
      if (heldImpact.rows.length)
        throw new ValoProblem(409, "This template version is no longer available for purchase.");
    }
    return placeOrder(
      tx,
      actor,
      input,
      carries,
      {
        licenceVersion: price.licenceVersion,
        editions: [price.contentVersionId],
        match: { priceId: price.id, bundleId: null },
        sameOffer: (existing) => existing.priceId === price.id,
        heldMessage:
          "A payment for this edition is already on record. Check your purchases before paying again.",
        earlierMessage: "An earlier order for this edition has different terms. Check it in your purchases.",
        terms: () => priceOrderTerms(price),
      },
      looked,
    );
  });
}
/** Which of these editions the workspace already holds: bought, or carried to under its order's rule. */
async function heldEditionSet(tx: Tx, actor: WorkspaceActor, editions: string[]): Promise<Set<string>> {
  if (!editions.length) return new Set();
  const { rows } = await tx.execute<{ edition: string }>(sql`
    select owned.edition from (${verifiedEditions(actor)}) owned where owned.edition in ${editions}
    union
    select c.edition from public.valo_workspace_carried_editions() c where c.edition in ${editions}
    union
    select v.id as edition
    from public.valo_content_versions v
    join public.valo_content_versions b on b.template_id = v.template_id
    join (${verifiedEditions(actor)}) owned on owned.edition = b.id
    where v.id in ${editions}
      and v.status = 'published'
      and v.review_by > now()
      and owned.carries
      and not exists (
        select 1 from public.valo_source_impacts i
        where i.target_kind = 'content' and i.target_id = v.id
      )
      and not exists (
        select 1 from public.valo_content_versions later
        where later.template_id = v.template_id and later.version > v.version
          and later.status in ('published', 'withdrawn')
      )`);
  return new Set(rows.map((row) => row.edition));
}
/** Whether the workspace already holds any of these editions: bought, or carried to under its order's rule. */
async function holdsAny(tx: Tx, actor: WorkspaceActor, editions: string[]) {
  return (await heldEditionSet(tx, actor, editions)).size > 0;
}
/**
 * A bundle's order (docs/architecture/commercial-settings.md, slice 4c): the bundle version's amount, licence
 * and tax treatment and, for each of its unowned templates, the released edition it grants, with its title.
 * When the workspace already owns a proper subset of the bundle's templates, the order prorates the bundle
 * amount and grants only the remaining templates; when it owns all of them, no order is created.
 */
async function createBundleOrder(
  actor: WorkspaceActor,
  input: {
    bundleId: string;
    acceptedLicenceVersion: string;
    acceptedCarriesToLaterEditions: boolean;
    requestKey: string;
  },
  looked: boolean,
) {
  return db.transaction(async (tx) => {
    await assertSafetyActive(tx, "checkout");
    await lockCheckoutWorkspace(tx, actor.workspaceId);
    const carries = await commercialSettingChoice(tx, "purchase_carries_to_later_editions", { hold: true });
    const replayed = await replayedOrder(tx, actor, input, (old) => old.bundleId === input.bundleId);
    if (replayed) return replayed;
    const { version, templates } = await bundleForOrder(tx, input.bundleId);
    await authorizeWorkspaceWrite(tx, actor);
    const owned = await heldEditionSet(
      tx,
      actor,
      templates.map((template) => template.edition),
    );
    const remaining = templates.filter((template) => !owned.has(template.edition));
    if (remaining.length === 0) {
      throw new ValoProblem(
        409,
        "Your workspace already owns every template in this bundle. Check your purchases. No order was created.",
      );
    }
    const { netAmountKobo } = proratedBundlePrice(version.amountKobo, templates.length, owned.size);
    return placeOrder(
      tx,
      actor,
      input,
      carries,
      {
        licenceVersion: version.licenceVersion,
        editions: remaining.map((template) => template.edition),
        match: { priceId: null, bundleId: version.id },
        sameOffer: (existing) =>
          existing.bundleId === version.id &&
          existing.amountKobo === netAmountKobo &&
          (existing.line.editions?.length ?? 0) === remaining.length,
        heldMessage:
          "Your workspace already owns every template in this bundle. Check your purchases. No order was created.",
        earlierMessage: "An earlier order covers a template in this bundle. Check it in your purchases.",
        terms: () => bundleOrderTerms(version, remaining, netAmountKobo),
      },
      looked,
    );
  });
}
/** Whether an order's price or bundle is on sale now: a new payment is started only for one. */
async function stillOnSale(order: typeof valoOrders.$inferSelect) {
  return order.bundleId
    ? (await bundleOffers()).some((offer) => offer.id === order.bundleId)
    : (await commerceProducts()).some((product) => product.id === order.priceId);
}
export async function startCheckout(actor: WorkspaceActor, id: string, email: string) {
  // Before the transaction: see commerceProducts. It is read again just before the
  // merchant call, outside any transaction.
  const products = await commerceProducts();
  const bundles = await bundleOffers();
  const origin = trustedSiteOrigin();
  const order = await afterALookAtEndedOrders(actor, (looked) =>
    checkoutOrder(actor, id, { products, bundles, origin }, looked),
  );
  if (order.checkoutUrl) return { url: order.checkoutUrl };
  // No membership lock across provider I/O. Stable provider reference prevents
  // a retry from becoming a different order; never mint another reference on error.
  const url = await withSafetyDispatch("checkout", async () => {
    if (!(await stillOnSale(order)))
      throw new ValoProblem(409, "This product is no longer available for new checkout.");
    return paystack.initialise(order, email, `${origin}/workspace/purchases`);
  });
  return db.transaction(async (tx) => {
    await assertSafetyActive(tx, "checkout");
    await lockCheckoutWorkspace(tx, actor.workspaceId);
    const current = await ownedOrder(tx, actor, id);
    await assertPayableOrder(tx, actor, current);
    if (current.checkoutUrl) return { url: current.checkoutUrl };
    await tx.update(valoOrders).set({ checkoutUrl: url, status: "pending" }).where(eq(valoOrders.id, id));
    await audit(tx, actor.workspaceId, actor.identityId, "checkout.initialised", id);
    return { url };
  });
}
/** The order a payment is about to be started for, after the checks that come before the merchant is
 * asked, in one transaction: see startCheckout. */
async function checkoutOrder(
  actor: WorkspaceActor,
  id: string,
  {
    products,
    bundles,
    origin,
  }: { products: { id: string }[]; bundles: { id: string }[]; origin: string | undefined },
  looked: boolean,
) {
  return db.transaction(async (tx) => {
    await assertSafetyActive(tx, "checkout");
    await lockCheckoutWorkspace(tx, actor.workspaceId);
    const order = await ownedOrder(tx, actor, id);
    if (order.status === "verified_success")
      throw new ValoProblem(409, "This purchase is already verified. Do not pay again.");
    if (order.status === "needs_review" || order.status === "reversed")
      throw new ValoProblem(409, "This order needs staff reconciliation before any new payment.");
    if (
      !(order.bundleId
        ? bundles.some((offer) => offer.id === order.bundleId)
        : products.some((p) => p.id === order.priceId))
    )
      throw new ValoProblem(
        409,
        "This product is unavailable for new checkout. Your order history and drafts are unchanged.",
      );
    await assertPayableOrder(tx, actor, order);
    await endedOrdersLookedAt(tx, actor, orderEditions(order.line), looked);
    // While payments are switched off, or have no key, no payment page is offered: not a new one, nor one made
    // for this order before, where a payment could be taken that nothing here would check (live payments,
    // slice 3). The order keeps its page, and is offered it again once payments are on.
    if (!paymentsConfigured()) throw new ValoProblem(503, paymentsClosed());
    if (order.checkoutUrl) return order;
    if (!origin) throw new ValoProblem(503, "The trusted checkout return address is not configured.");
    const recent = await tx
      .select({ id: valoEvents.id })
      .from(valoEvents)
      .where(
        and(
          eq(valoEvents.workspaceId, actor.workspaceId),
          eq(valoEvents.entityId, id),
          eq(valoEvents.action, "checkout.starting"),
          sql`${valoEvents.createdAt} > clock_timestamp() - interval '1 minute'`,
        ),
      )
      .limit(1);
    if (recent.length)
      throw new ValoProblem(
        409,
        "Checkout is already starting for this order. Check its status before retrying.",
      );
    await limit(tx, actor);
    // Keep status='created' until Paystack actually returns checkoutUrl in the follow-up transaction;
    // checkout.starting + lockCheckoutWorkspace prevent concurrent duplicate starts without trapping
    // an order in status='pending' (checkoutUrl IS NULL) if provider initialisation fails.
    await audit(tx, actor.workspaceId, actor.identityId, "checkout.starting", id);
    return order;
  });
}

/**
 * Cancels an unpaid saved order that has never been sent to Paystack (`status === 'created'` and
 * `checkoutUrl === null`), freeing the buyer to switch between single-template and bundle offers.
 */
export async function cancelOrder(actor: WorkspaceActor, id: string) {
  return db.transaction(async (tx) => {
    await lockCheckoutWorkspace(tx, actor.workspaceId);
    const order = await ownedOrder(tx, actor, id);
    if (order.status !== "created" || order.checkoutUrl !== null || order.providerTransactionId !== null) {
      throw new ValoProblem(
        409,
        "Only an unpaid saved order that has not started checkout can be cancelled.",
      );
    }
    const recent = await tx
      .select({ id: valoEvents.id })
      .from(valoEvents)
      .where(
        and(
          eq(valoEvents.workspaceId, actor.workspaceId),
          eq(valoEvents.entityId, id),
          eq(valoEvents.action, "checkout.starting"),
          sql`${valoEvents.createdAt} > clock_timestamp() - interval '1 minute'`,
        ),
      )
      .limit(1);
    if (recent.length) {
      throw new ValoProblem(
        409,
        "Checkout is starting for this order. Wait a moment and check its status before cancelling.",
      );
    }
    const updated = singleRow(
      await tx
        .update(valoOrders)
        .set({ status: "abandoned" })
        .where(
          and(
            eq(valoOrders.id, id),
            eq(valoOrders.workspaceId, actor.workspaceId),
            eq(valoOrders.status, "created"),
            isNull(valoOrders.checkoutUrl),
          ),
        )
        .returning(),
    );
    await audit(tx, actor.workspaceId, actor.identityId, "order.cancelled", id);
    return presentOrder(tx, updated);
  });
}
