import test from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { premiumPriceTerms, premiumPriceTermsId } from "../modules/commerce/premium-prices";

const run = promisify(execFile);

/**
 * The price command (`src/scripts/premium-price.ts`; docs/architecture/commercial-settings.md) as the owner runs it:
 * its preview reads each option into the exact terms it describes and the checksum the owner then confirms, and
 * writes nothing. The VAT the amount includes is one of them (docs/architecture/live-payments.md, slice 2b; PAY-009).
 * The preview opens no database connection, so the address given is never reached.
 */
test("the price command's preview reads each option, the VAT among them, into the terms it describes and their checksum", async () => {
  const folder = await mkdtemp(join(tmpdir(), "valo-price-command-"));
  try {
    const licenceText = "Synthetic licence for one business's own use only.";
    const licenceFile = join(folder, "licence.txt");
    await writeFile(licenceFile, licenceText);
    const given = {
      edition: "00000000-0000-4000-8000-0000000000a1",
      amount: "2500.00",
      licenceVersion: "synthetic-premium-1",
      taxTreatment: "Synthetic tax treatment",
      vat: "7.5",
      from: "2026-12-01T09:00:00+01:00",
      carries: "yes",
    };
    const { stdout } = await run(
      process.execPath,
      [
        "--import",
        "tsx",
        "src/scripts/premium-price.ts",
        "preview",
        "--edition",
        given.edition,
        "--amount",
        given.amount,
        "--licence-version",
        given.licenceVersion,
        "--licence-file",
        licenceFile,
        "--tax",
        given.taxTreatment,
        "--vat",
        given.vat,
        "--from",
        given.from,
        "--carries",
        given.carries,
      ],
      {
        env: {
          PATH: process.env.PATH,
          NODE_ENV: "development",
          DATABASE_URL: "postgresql://synthetic-unused@127.0.0.1:1/synthetic-unused",
        },
      },
    );
    const terms = premiumPriceTerms({ ...given, licenceText });
    assert.equal(terms.vatBasisPoints, 750);
    const lines = stdout.split("\n");
    for (const line of [
      `edition:         ${given.edition}`,
      "amount:          ₦2,500.00",
      "licence version: synthetic-premium-1",
      `licence text:    ${licenceText.length} characters, starting "${licenceText}"`,
      "tax treatment:   Synthetic tax treatment",
      // 250,000 kobo × 750 ÷ 10,750 is 17,442.36 kobo, so 17,442.
      "VAT included:    7.5%, ₦174.42 of the amount; ₦2,325.58 without it",
      `starts:          ${terms.from}`,
      "later editions:  carries to each one as it is released",
      `checksum:        ${premiumPriceTermsId(terms)}`,
    ])
      assert.ok(lines.includes(line), line);
    assert.match(stdout, /Nothing was written\./);
    // Another rate makes other terms, with another checksum.
    assert.notEqual(
      premiumPriceTermsId(premiumPriceTerms({ ...given, licenceText, vat: "0" })),
      premiumPriceTermsId(terms),
    );
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
});
