import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { and, asc, eq } from "drizzle-orm";
import {
  CreateCommerceOrderResponse,
  CreatePremiumManualTemplateDraftResponse,
  GetCustomerPurchasesResponse,
  GetManualLibraryRevisionResponse,
  PreviewOwnerBundleResponse,
  PreviewOwnerPriceResponse,
  RecordOwnerBundleResponse,
  RecordOwnerPriceResponse,
} from "@workspace/api-zod";
import type { ValoOrderLine } from "@workspace/db";
import { wordFromText } from "../modules/manual-library/files";
import { withStandInPaystack } from "./manual-premium-template";
import type { RouteCall } from "./route-call";
import { grantSyntheticOwner } from "./synthetic-owner";
import { libraryAction, templateDetails } from "./template-details";

/**
 * Buying a bundle (docs/architecture/commercial-settings.md, slice 4c; ADM-006, PAY-005) against the real
 * staff library: the owner records a bundle of two released premium templates; checkout offers it while
 * each template is on sale, and not while one is held; a bundle's order copies the bundle's terms and each
 * template's edition; its settlement grants each edition once; both templates then download, the workspace
 * is not sold either again, and a later edition carries under the order's rule. The owner's next version
 * leaves the order's amount, licence and editions as they were, and a reversal ends both grants together.
 *
 * PAY-001 (docs/architecture/order-safety.md, slice 2): along the way, an order made directly for the
 * bundle is taken by the database only with the amount and the line of the bundle's version in effect,
 * naming the released edition of each of its templates.
 *
 * PAY-007 (docs/architecture/reconciliation.md, slice 1): and the daily check's look at a paid order finds
 * the grant of each edition a bundle's order names.
 */
export async function exerciseBundlePurchase(call: RouteCall, editor: string) {
  const { db, runInWorkspaceScope, valoBundles, valoEntitlements, valoOrders } =
    await import("@workspace/db");
  const { resolveWorkspace } = await import("../modules/workspaces");
  const { createOrder, settleVerifiedOrder } = await import("../modules/commerce");
  const { bundleOrderTerms } = await import("../modules/commerce/checkout-editions");
  const { paidOrderFindings } = await import("../modules/commerce/valo-payment-reconciliation");
  const id = randomUUID(),
    mark = id.slice(0, 8);
  const { owner, revoke } = await grantSyntheticOwner({
    id,
    ownerPrefix: "synthetic-bundle-buy-owner-",
    assignmentReason: "Synthetic bundle purchase test",
    auditReason: "Synthetic bundle purchase owner fixture",
  });
  try {
    const library = (itemId: string) => "/admin/manual-library/" + itemId;
    const revision = async (response: Response) => {
      const body: unknown = await response.json();
      assert.equal(response.status, 200, JSON.stringify(body));
      return GetManualLibraryRevisionResponse.parse(body);
    };
    const release = async (itemId: string, title: string, baseVersion = 0) => {
      const draft = await revision(
        await call(
          library(itemId) + "/drafts",
          {
            kind: "premium_template",
            title,
            body: "Public description of " + title + ".",
            industry: null,
            requestId: randomUUID(),
            baseVersion,
            ...(baseVersion
              ? { fileMode: "keep" }
              : {
                  fileMode: "upload",
                  upload: {
                    format: "docx",
                    base64: wordFromText(title, "Only its buyers may read this sentence.").bytes.toString(
                      "base64",
                    ),
                  },
                }),
            ...templateDetails,
          },
          editor,
        ),
      );
      return revision(await call(library(itemId) + "/actions", libraryAction("publish", draft), editor));
    };
    const agreementItem = randomUUID(),
      policyItem = randomUUID();
    const agreementTitle = `Synthetic bundled agreement ${mark}`,
      policyTitle = `Synthetic bundled policy ${mark}`;
    const agreement = await release(agreementItem, agreementTitle);
    const policy = await release(policyItem, policyTitle);
    const holding = (itemId: string, action: "hold" | "lift", edition: { version: number; digest: string }) =>
      call(
        library(itemId) + "/holds",
        {
          action,
          version: edition.version,
          digest: edition.digest,
          reason:
            action === "hold"
              ? "Synthetic: held while its payment clause is checked against the Act."
              : "Synthetic: the payment clause was checked and needs no change.",
        },
        editor,
      );

    // The owner records the bundle, as on the owner's screen.
    const licenceText = "Synthetic bundle licence for one business's own use only.";
    const record = async (amount: string, reference: string, vat = "0") => {
      const terms = {
        bundle: "synthetic-buy-" + mark,
        title: "Synthetic starter bundle",
        items: [agreementItem, policyItem],
        amount,
        licenceVersion: "synthetic-bundle-1",
        licenceText,
        taxTreatment: "Synthetic tax treatment",
        vat,
        from: "now",
      };
      const preview = PreviewOwnerBundleResponse.parse(
        await (await call("/admin/owner-bundles/previews", terms, owner)).json(),
      );
      const recorded = await call(
        "/admin/owner-bundles",
        { ...terms, reference, confirm: preview.checksum },
        owner,
      );
      assert.equal(recorded.status, 200);
      return { ...RecordOwnerBundleResponse.parse(await recorded.json()), preview };
    };
    // Its amount includes VAT, which an order copies (docs/architecture/live-payments.md, slice 2b). The owner's
    // confirmation named it: 600,000 kobo × 750 ÷ 10,750 is 41,860.47 kobo, so 41,860.
    const first = await record("6000.00", "synthetic-owner-bundle-approval-1", "7.5");
    assert.deepEqual(first.preview.vat, { basisPoints: 750, vatKobo: 41_860, withoutVatKobo: 558_140 });

    const purchases = async (identity: string) => {
      const response = await call("/workspace/purchases", undefined, identity);
      const body = await response.text();
      assert.equal(response.status, 200, body);
      return GetCustomerPurchasesResponse.parse(JSON.parse(body));
    };
    const offered = async (identity: string) =>
      (await purchases(identity)).bundles.filter((bundle) => bundle.bundle === "synthetic-buy-" + mark);
    const download = async (edition: string, identity: string) =>
      (await call("/workspace/manual-premium-templates/" + edition + "/download", undefined, identity))
        .status;
    const buyer = await resolveWorkspace("synthetic-bundle-buyer-" + id);
    const order = (body: Record<string, unknown>) =>
      runInWorkspaceScope(buyer.workspaceId, () =>
        createOrder(buyer, {
          bundleId: first.bundleId,
          acceptedLicenceVersion: "synthetic-bundle-1",
          acceptedCarriesToLaterEditions: true,
          requestKey: randomUUID(),
          ...body,
        }),
      );

    // Checkout offers the bundle with each template's released edition, by title.
    assert.deepEqual(
      (await offered(buyer.identityId)).map((bundle) => [bundle.id, bundle.amountKobo, bundle.templates]),
      [
        [
          first.bundleId,
          600000,
          [
            { edition: agreement.id, title: agreementTitle },
            { edition: policy.id, title: policyTitle },
          ],
        ],
      ],
    );
    // While one of its templates is held, the bundle is neither offered nor ordered.
    assert.equal((await holding(policyItem, "hold", policy)).status, 200);
    assert.deepEqual(await offered(buyer.identityId), []);
    await assert.rejects(order({}), /A template in this bundle is not available for purchase now/);
    assert.equal((await holding(policyItem, "lift", policy)).status, 200);
    // An order names one template or one bundle, with the licence and the access rule its buyer was shown.
    await assert.rejects(order({ priceId: randomUUID() }), /Choose one template or one bundle/);
    await assert.rejects(order({ acceptedLicenceVersion: "synthetic-bundle-0" }), /The licence changed/);
    await assert.rejects(
      order({ acceptedCarriesToLaterEditions: false }),
      /What a purchase includes has changed/,
    );
    await assert.rejects(order({ bundleId: randomUUID() }), /This bundle is not on sale now/);

    // A bundle's order copies the bundle's terms and the edition of each of its templates.
    const made = await order({});
    assert.equal(made.amountKobo, 600000);
    // The same VAT as the owner's confirmation named.
    assert.deepEqual(made.vat, first.preview.vat);
    assert.equal(made.contentVersionId, null);
    assert.deepEqual(made.editions, [
      { contentVersionId: agreement.id, title: agreementTitle },
      { contentVersionId: policy.id, title: policyTitle },
    ]);
    const [stored] = await db.select().from(valoOrders).where(eq(valoOrders.id, made.id));
    assert.deepEqual(
      [stored?.priceId, stored?.bundleId, stored?.vatBasisPoints],
      [null, first.bundleId, 750],
    );
    const terms = stored?.line;
    // PAY-001: the database checks a bundle's new order against the bundle's version in effect. Made
    // directly, an order is taken with exactly the bundle's amount and line, its templates' released
    // editions in any order, and refused with anything else.
    assert.ok(stored);
    const direct = await resolveWorkspace("synthetic-bundle-direct-" + id);
    const bundleLine = stored.line as Extract<ValoOrderLine, { bundle: string }>;
    const [one, two] = bundleLine.editions;
    assert.ok(one && two);
    const placed = (change: Record<string, unknown> = {}) => {
      const orderId = randomUUID();
      return db.insert(valoOrders).values({
        id: orderId,
        workspaceId: direct.workspaceId,
        requestedBy: direct.identityId,
        requestKey: randomUUID(),
        reference: "valo-test-" + orderId,
        bundleId: stored.bundleId,
        amountKobo: stored.amountKobo,
        currency: stored.currency,
        vatBasisPoints: stored.vatBasisPoints,
        line: bundleLine,
        ...(change as Partial<typeof valoOrders.$inferInsert>),
      });
    };
    const refused = (pattern: RegExp) => (error: Error) =>
      pattern.test(String((error as { cause?: Error }).cause?.message ?? error.message));
    const notTheBundles = refused(/An order is made with the amount and the line its bundle gives/);
    const { editions: _named, ...withoutEditions } = bundleLine;
    for (const [what, change] of Object.entries({
      "a kobo less": { amountKobo: stored.amountKobo - 1 },
      "another licence text": { line: { ...bundleLine, licenceText: "Other terms." } },
      "another bundle's name": { line: { ...bundleLine, bundle: "synthetic-another-bundle" } },
      "a template left out": { line: { ...bundleLine, editions: [one] } },
      "a template in the other's place": { line: { ...bundleLine, editions: [one, one] } },
      "a template named twice": { line: { ...bundleLine, editions: [one, two, two] } },
      "something more said of a template": {
        line: { ...bundleLine, editions: [one, { ...two, discountKobo: 1 }] },
      },
      "a template added": {
        line: {
          ...bundleLine,
          editions: [one, two, { contentVersionId: randomUUID(), title: "Synthetic other template" }],
        },
      },
      "another title for a template": {
        line: { ...bundleLine, editions: [one, { ...two, title: "Synthetic other title" }] },
      },
      "another edition of a template": {
        line: { ...bundleLine, editions: [one, { ...two, contentVersionId: randomUUID() }] },
      },
      "words where its editions are listed": { line: { ...bundleLine, editions: "none" } },
      "no list of editions": { line: withoutEditions },
    }))
      await assert.rejects(placed(change), notTheBundles, `an order was made for the bundle with ${what}`);
    // An order of another VAT than the bundle's is refused, the previous release's among them: it names no
    // rate, and takes nought (slice 2b).
    for (const vatBasisPoints of [0, 749, 751])
      await assert.rejects(
        placed({ vatBasisPoints }),
        refused(/An order is made with the VAT its bundle includes/),
        `an order was made for the bundle with VAT of ${vatBasisPoints} basis points`,
      );
    // Nor does the bundle's version change its VAT in place: another rate needs a new version.
    await assert.rejects(
      db.update(valoBundles).set({ vatBasisPoints: 0 }).where(eq(valoBundles.id, first.bundleId)),
      refused(/A bundle's version never changes in place/),
    );
    // In another order of its templates, it is the same line.
    await placed({ line: { ...bundleLine, editions: [two, one] } });
    // Nothing is granted before a verified payment, and asking again returns the same order.
    assert.equal(await download(agreement.id, buyer.identityId), 403);
    const again = await runInWorkspaceScope(buyer.workspaceId, () =>
      createOrder(buyer, {
        bundleId: first.bundleId,
        acceptedLicenceVersion: "synthetic-bundle-1",
        acceptedCarriesToLaterEditions: true,
        requestKey: randomUUID(),
      }),
    );
    assert.equal(again.id, made.id);

    // PAY-005: a verified payment grants each edition once, however often it is reported.
    const verified = {
      id: String(Number.parseInt(randomUUID().replaceAll("-", "").slice(0, 12), 16)),
      domain: "test" as const,
      status: "success" as const,
      reference: made.reference,
      amount: made.amountKobo,
      currency: "NGN" as const,
      metadata: { valoOrderId: made.id, workspaceId: buyer.workspaceId },
    };
    await settleVerifiedOrder(made.id, verified);
    await settleVerifiedOrder(made.id, verified);
    const grants = async () =>
      (
        await db
          .select({ edition: valoEntitlements.contentVersionId, status: valoEntitlements.status })
          .from(valoEntitlements)
          .where(eq(valoEntitlements.orderId, made.id))
          .orderBy(asc(valoEntitlements.contentVersionId))
      ).map((grant) => [grant.edition, grant.status]);
    assert.deepEqual(
      await grants(),
      [agreement.id, policy.id].sort().map((edition) => [edition, "active"]),
    );
    for (const edition of [agreement.id, policy.id])
      assert.equal(await download(edition, buyer.identityId), 200);
    // PAY-007: the daily check's look at this paid order finds nothing wanting. With either template's
    // grant suspended and nothing on record to explain it, it reports a difference.
    assert.deepEqual(await paidOrderFindings(made.id), []);
    for (const edition of [agreement.id, policy.id]) {
      const grant = and(
        eq(valoEntitlements.orderId, made.id),
        eq(valoEntitlements.contentVersionId, edition),
      );
      await db.update(valoEntitlements).set({ status: "suspended" }).where(grant);
      assert.deepEqual(await paidOrderFindings(made.id), ["ENTITLEMENT_DIFFERENCE"]);
      await db.update(valoEntitlements).set({ status: "active" }).where(grant);
    }
    assert.deepEqual(await paidOrderFindings(made.id), []);
    // Both templates are the workspace's own now, and the bundle is no longer offered to it.
    const bought = await purchases(buyer.identityId);
    const byEdition = (a: string[], b: string[]) => a[0]!.localeCompare(b[0]!);
    assert.deepEqual(
      bought.ownedDownloads
        .filter((file) => [agreement.id, policy.id].includes(file.edition))
        .map((file) => [file.edition, file.title, file.downloadPath])
        .sort(byEdition),
      [
        [
          agreement.id,
          agreementTitle,
          "/api/workspace/manual-premium-templates/" + agreement.id + "/download",
        ],
        [policy.id, policyTitle, "/api/workspace/manual-premium-templates/" + policy.id + "/download"],
      ].sort(byEdition),
    );
    assert.deepEqual(await offered(buyer.identityId), []);
    await assert.rejects(order({}), /already owns every template in this bundle/);
    // Another workspace is offered the bundle, and holds nothing of it.
    const stranger = await resolveWorkspace("synthetic-bundle-stranger-" + id);
    assert.equal((await offered(stranger.identityId)).length, 1);
    assert.equal(await download(agreement.id, stranger.identityId), 403);

    // Phase 2D: purchased manual premium templates also render a branded PDF and unlock an editable workspace copy.
    const buyerPdf = await call(
      "/workspace/manual-premium-templates/" + agreement.id + "/files/pdf",
      undefined,
      buyer.identityId,
    );
    assert.equal(buyerPdf.status, 200);
    assert.equal(buyerPdf.headers.get("content-type"), "application/pdf");
    const buyerPdfBytes = Buffer.from(await buyerPdf.arrayBuffer());
    assert.equal(buyerPdfBytes.subarray(0, 5).toString("ascii"), "%PDF-");
    assert.equal(
      (
        await call(
          "/workspace/manual-premium-templates/" + agreement.id + "/files/pdf",
          undefined,
          stranger.identityId,
        )
      ).status,
      403,
    );
    const buyerCopy = await call(
      "/workspace/manual-premium-templates/" + agreement.id + "/draft",
      {},
      buyer.identityId,
    );
    assert.equal(buyerCopy.status, 201);
    const copiedDoc = CreatePremiumManualTemplateDraftResponse.parse(await buyerCopy.json());
    assert.ok(
      copiedDoc.content.blocks.some((b) => b.text.includes("Only its buyers may read this sentence.")),
    );
    assert.equal(
      (await call("/workspace/manual-premium-templates/" + agreement.id + "/draft", {}, stranger.identityId))
        .status,
      403,
    );

    // PAY-006 (docs/architecture/order-safety.md, slice 4): before another order for the bundle, the
    // provider is asked again about an earlier one whose payment page its buyer left. Paid since, it is
    // settled, both templates are granted, and no second order is made. Paystack is stood in for.
    const looker = await resolveWorkspace("synthetic-bundle-looker-" + id);
    const bundleOrder = () =>
      call(
        "/workspace/orders",
        {
          bundleId: first.bundleId,
          acceptedLicenceVersion: "synthetic-bundle-1",
          acceptedCarriesToLaterEditions: true,
          requestKey: randomUUID(),
        },
        looker.identityId,
      );
    const left = CreateCommerceOrderResponse.parse(await (await bundleOrder()).json());
    const leftVerify = "/transaction/verify/" + encodeURIComponent(left.reference);
    const transaction = String(Number.parseInt(randomUUID().replaceAll("-", "").slice(0, 12), 16));
    let paid = false;
    const asked: string[] = [];
    await withStandInPaystack(
      (path) => {
        asked.push(path);
        if (path === "/transaction/initialize")
          return {
            authorization_url: "https://checkout.paystack.com/synthetic-" + left.id.slice(0, 8),
            reference: left.reference,
          };
        if (path !== leftVerify) return undefined;
        return {
          id: transaction,
          domain: "test",
          status: paid ? "success" : "abandoned",
          reference: left.reference,
          amount: left.amountKobo,
          currency: "NGN",
          metadata: { valoOrderId: left.id, workspaceId: looker.workspaceId },
        };
      },
      async () => {
        const at = "/workspace/orders/" + left.id;
        assert.equal((await call(at + "/checkout", {}, looker.identityId)).status, 200);
        const refreshed = await call(at + "/refresh", {}, looker.identityId);
        assert.equal(((await refreshed.json()) as { status: string }).status, "abandoned");
        paid = true;
        asked.length = 0;
        const another = await bundleOrder();
        assert.deepEqual(
          [another.status, ((await another.json()) as { error: string }).error],
          [
            409,
            "Your workspace already owns every template in this bundle. Check your purchases. No order was created.",
          ],
        );
        assert.deepEqual(asked, [leftVerify]);
      },
    );
    assert.deepEqual(
      (
        await db
          .select({ id: valoOrders.id, status: valoOrders.status })
          .from(valoOrders)
          .where(eq(valoOrders.workspaceId, looker.workspaceId))
      ).map((row) => [row.id, row.status]),
      [[left.id, "verified_success"]],
    );
    for (const edition of [agreement.id, policy.id])
      assert.equal(await download(edition, looker.identityId), 200);

    // ADM-006: the owner's next version of the bundle leaves the order's amount, licence and editions.
    const second = await record("7500.00", "synthetic-owner-bundle-approval-2");
    assert.deepEqual(second.closed, [{ bundleId: first.bundleId, amountKobo: 600000 }]);
    const [kept] = await db.select().from(valoOrders).where(eq(valoOrders.id, made.id));
    assert.deepEqual([kept?.amountKobo, kept?.bundleId, kept?.line], [600000, first.bundleId, terms]);
    // The first version has closed: no order is made from it any more, whatever it says.
    await assert.rejects(placed(), refused(/An order is made from a bundle in effect/));
    assert.equal(await download(policy.id, buyer.identityId), 200);
    assert.deepEqual(
      (await offered(stranger.identityId)).map((bundle) => [bundle.id, bundle.amountKobo]),
      [[second.bundleId, 750000]],
    );

    // Under the access rule the order recorded, its purchase carries to a template's next edition.
    const nextAgreement = await release(agreementItem, agreementTitle, 1);
    assert.equal(await download(nextAgreement.id, buyer.identityId), 200);
    assert.equal(await download(nextAgreement.id, stranger.identityId), 403);

    // Phase 2D: "Complete your bundle" proration — a workspace that owns 1 of 2 templates in the active
    // bundle sees a 50% proration credit and can order only the remaining unowned template at the exact
    // server-prorated kobo amount, enforced by valo_order_made_from_price_book().
    const singlePriceTerms = {
      edition: nextAgreement.id,
      amount: "4000.00",
      licenceVersion: "synthetic-single-1",
      licenceText,
      taxTreatment: "Synthetic tax treatment",
      vat: "0",
      from: "now",
      carries: true,
    };
    const singlePreview = PreviewOwnerPriceResponse.parse(
      await (await call("/admin/owner-prices/previews", singlePriceTerms, owner)).json(),
    );
    const singleRecordedRes = await call(
      "/admin/owner-prices",
      { ...singlePriceTerms, reference: "synthetic-single-approval-1", confirm: singlePreview.checksum },
      owner,
    );
    assert.equal(singleRecordedRes.status, 200);
    const singlePrice = RecordOwnerPriceResponse.parse(await singleRecordedRes.json());
    const upgrader = await resolveWorkspace("synthetic-bundle-upgrader-" + id);
    const singleOrder = await runInWorkspaceScope(upgrader.workspaceId, () =>
      createOrder(upgrader, {
        priceId: singlePrice.priceId,
        acceptedLicenceVersion: "synthetic-single-1",
        acceptedCarriesToLaterEditions: true,
        requestKey: randomUUID(),
      }),
    );
    await settleVerifiedOrder(singleOrder.id, {
      id: String(Number.parseInt(randomUUID().replaceAll("-", "").slice(0, 12), 16)),
      domain: "test",
      status: "success",
      reference: singleOrder.reference,
      amount: singleOrder.amountKobo,
      currency: "NGN",
      metadata: { valoOrderId: singleOrder.id, workspaceId: upgrader.workspaceId },
    });
    const proratedOffers = await offered(upgrader.identityId);
    assert.equal(proratedOffers.length, 1);
    assert.equal(proratedOffers[0]!.id, second.bundleId);
    assert.equal(proratedOffers[0]!.fullAmountKobo, 750000);
    assert.equal(proratedOffers[0]!.creditKobo, 375000);
    assert.equal(proratedOffers[0]!.amountKobo, 375000);
    assert.equal(proratedOffers[0]!.ownedCount, 1);
    assert.deepEqual(proratedOffers[0]!.ownedEditions, [nextAgreement.id]);
    const upgradeOrder = await runInWorkspaceScope(upgrader.workspaceId, () =>
      createOrder(upgrader, {
        bundleId: second.bundleId,
        acceptedLicenceVersion: "synthetic-bundle-1",
        acceptedCarriesToLaterEditions: true,
        requestKey: randomUUID(),
      }),
    );
    assert.equal(upgradeOrder.amountKobo, 375000);
    assert.deepEqual(upgradeOrder.editions, [{ contentVersionId: policy.id, title: policyTitle }]);
    await settleVerifiedOrder(upgradeOrder.id, {
      id: String(Number.parseInt(randomUUID().replaceAll("-", "").slice(0, 12), 16)),
      domain: "test",
      status: "success",
      reference: upgradeOrder.reference,
      amount: upgradeOrder.amountKobo,
      currency: "NGN",
      metadata: { valoOrderId: upgradeOrder.id, workspaceId: upgrader.workspaceId },
    });
    assert.equal(await download(policy.id, upgrader.identityId), 200);
    assert.deepEqual(await offered(upgrader.identityId), []);
    // A new order for the bundle names the agreement's next edition, which is the released one now: the
    // database refuses the one it replaced.
    const [inEffect] = await db.select().from(valoBundles).where(eq(valoBundles.id, second.bundleId));
    assert.ok(inEffect);
    const from = (agreementEdition: string) =>
      bundleOrderTerms(inEffect, [
        { edition: agreementEdition, title: agreementTitle },
        { edition: policy.id, title: policyTitle },
      ]);
    await assert.rejects(placed(from(agreement.id)), notTheBundles);
    await placed(from(nextAgreement.id));

    // A reversed payment ends both grants together.
    await settleVerifiedOrder(made.id, { ...verified, status: "reversed" });
    assert.deepEqual(
      await grants(),
      [agreement.id, policy.id].sort().map((edition) => [edition, "suspended"]),
    );
    for (const edition of [nextAgreement.id, policy.id])
      assert.equal(await download(edition, buyer.identityId), 403);

    // A bundle one of whose templates has no released edition has nothing whole to sell: with the policy
    // withdrawn, the database refuses an order for the bundle, whatever its line says.
    const withdrawn = await revision(
      await call(library(policyItem) + "/actions", libraryAction("withdraw", policy), editor),
    );
    assert.equal(withdrawn.state, "withdrawn");
    await assert.rejects(
      placed(from(nextAgreement.id)),
      refused(/An order is made from a bundle whose templates each have a released edition/),
    );
  } finally {
    await revoke();
  }
}
