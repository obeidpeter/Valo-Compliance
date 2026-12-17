import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { execFileSync } from "node:child_process";
import { readFile } from "node:fs/promises";
import { expect, type Page } from "@playwright/test";
import { strFromU8, unzipSync } from "fflate";
import { assertWordFileOpens } from "../lib/word-file-check";
import { ready, startApp } from "../test-support/app-in-browser";
import { startRealApi } from "../test-support/real-api-in-browser";

// Print the active view in Chromium without the PDF worker or a native system dialog.
async function browserPrint(page: Page) {
  await page.evaluate("document.fonts.ready.then(() => true)");
  const pdf = await page.pdf({
    format: "A4",
    margin: { top: "10mm", right: "10mm", bottom: "10mm", left: "10mm" },
  });
  return execFileSync("pdftotext", ["-layout", "-", "-"], { input: pdf, encoding: "utf8" }).trim();
}

// Two separate browser contexts. Only the synthetic identity and the server-side records are shared.
// No checkout, payment service, export queue or external delivery is involved.
test(
  "a recorded deposit and its editable receipt can be reopened on another device from the same private sales book",
  { skip: process.env.VALO_RUN_DB_TESTS !== "synthetic-development-only", timeout: 120_000 },
  async (t) => {
    assert.equal(process.env.VALO_WORKER_TOPOLOGY, "replit-autoscale-web");
    const identity = "synthetic-sales-phone-" + randomUUID();
    const api = await startRealApi(t, [identity]);
    t.after(() => api.close());
    const app = await startApp("signed-in", { workerPaused: true });
    const previous = process.env.VALO_TRUSTED_ORIGIN;
    process.env.VALO_TRUSTED_ORIGIN = app.origin;
    try {
      const open = (width: number) =>
        app.open("/workspace/sales", api.through(identity), {
          viewport: { width, height: 844 },
          reducedMotion: "reduce",
        });
      const phone = await open(390);
      let receiptPath: string;
      try {
        const page = phone.page;
        await ready(page);
        const form = page.getByTestId("sales-form");
        const submit = () => form.getByTestId("sales-save").click({ timeout: 10000 });
        const row = page.getByTestId("sales-record");
        const act = (name: string) =>
          row.getByRole("button", { name, exact: true }).click({ timeout: 10000 });
        await page.getByRole("button", { name: "New invoice", exact: true }).click();
        await form.getByLabel("Name", { exact: true }).fill("Synthetic market");
        await submit();
        await form.getByLabel("Description").fill("Example cartons");
        await form.getByLabel("Quantity").fill("3");
        await form.getByLabel("Unit price").fill("25000.50");
        await submit();
        await act("Mark as sent");
        await submit();
        await act("Record payment");
        await form.getByLabel("Amount received").fill("30000");
        await form.getByLabel("Payment reference").fill("Test deposit");
        await submit();
        await expect(row).toContainText("₦45,001.50 due");
        await act("Create editable receipt");
        await expect(page.getByTestId("input-title")).toHaveValue(/^Payment receipt .*RCT-/);
        receiptPath = new URL(page.url()).pathname;
        assert.match(receiptPath, /^\/workspace\/documents\/[0-9a-f-]{36}$/);
        const answer = (name: string) => page.getByTestId("input-g-" + name);
        await expect(answer("recipientName")).toHaveValue("Synthetic market");
        await expect(answer("receivedKobo")).toHaveValue(/^30000(?:\.00)?$/);
        await expect(answer("paymentReference")).toHaveValue("Test deposit");
        await expect(answer("notes")).toHaveValue(/₦45,001.50/);
        await expect(answer("paymentMethod")).toHaveValue("");
        await expect(answer("acknowledgement")).not.toBeChecked();
        assert.match(await browserPrint(page), /INCOMPLETE DRAFT/);
        await answer("issuerName").fill("Synthetic producers");
        await answer("issuerAddress").fill("Example street");
        await answer("issueDate").fill(await answer("paymentDate").inputValue());
        await answer("paymentMethod").selectOption("transfer");
        const completion = page.getByTestId("status-guided-issues");
        await expect(completion).toContainText("1 answer needs attention");
        await answer("acknowledgement").check();
        await expect(completion).toHaveText("All shown answers are complete");
        const tools = page.getByTestId("document-tools");
        await tools.click();
        const section = tools.locator("..");
        await section.getByLabel("Business heading").fill("Synthetic producers");
        const stored = page.waitForResponse(
          (response) =>
            response.request().method() === "PATCH" &&
            new URL(response.url()).pathname === "/api" + receiptPath &&
            response.request().postData()?.includes("Example author") === true,
        );
        await section.getByLabel("Typed sign-off").fill("Example author");
        assert.ok((await stored).ok());
        await expect(page.getByTestId("status-save")).toHaveText(/^Saved · version (?:[2-9]|\d{2,})$/, {
          timeout: 15000,
        });
        assert.deepEqual([...phone.errors, ...phone.unknown, ...api.refused()], []);
      } finally {
        await api.closePage(phone.close);
      }
      const desktop = await open(1280);
      try {
        const page = desktop.page;
        await ready(page);
        const row = page.getByTestId("sales-record");
        await expect(row).toContainText("₦45,001.50 due");
        await row.locator(":scope > summary").click();
        await expect(row).toContainText("Test deposit");
        const link = row.getByRole("link", { name: "Open receipt" });
        await expect(link).toHaveAttribute("href", receiptPath);
        await link.click();
        await expect(page.getByTestId("status-guided-issues")).toHaveText("All shown answers are complete");
        await expect(page.getByTestId("input-g-acknowledgement")).toBeChecked();
        await expect(page.getByTestId("input-g-paymentMethod")).toHaveValue("transfer");
        await expect(page.getByTestId("finished-file")).toContainText("can be made as a finished file");
        const tools = page.getByTestId("document-tools");
        await tools.click();
        await expect(page.getByLabel("Business heading")).toHaveValue("Synthetic producers");
        await expect(page.getByLabel("Typed sign-off")).toHaveValue("Example author");
        const files = page.getByTestId("private-exports");
        await expect(files).toContainText("Make a Word file or a PDF from your saved version below");
        await expect(files.getByTestId("button-finished-pdf")).toBeVisible();
        await expect(files.getByTestId("button-print-preview")).toBeVisible();
        await files.getByTestId("button-finished-docx").click();
        const word = files.getByRole("link", { name: "Download the Word file" });
        await expect(word).toBeVisible({ timeout: 20000 });
        const [download] = await Promise.all([page.waitForEvent("download"), word.click()]);
        const path = await download.path();
        assert.ok(path);
        const bytes = await readFile(path);
        assertWordFileOpens(bytes);
        const xml = strFromU8(unzipSync(bytes)["word/document.xml"]!);
        await files.getByTestId("button-finished-pdf").click();
        const pdfLink = files.getByRole("link", { name: "Download the PDF file" });
        await expect(pdfLink).toBeVisible({ timeout: 20000 });
        const [pdfDownload] = await Promise.all([page.waitForEvent("download"), pdfLink.click()]);
        const pdfPath = await pdfDownload.path();
        assert.ok(pdfPath);
        const pdfBytes = await readFile(pdfPath);
        assert.equal(pdfBytes.subarray(0, 5).toString(), "%PDF-");
        const exportedPdfText = execFileSync("pdftotext", ["-layout", "-", "-"], {
          input: pdfBytes,
          encoding: "utf8",
        }).trim();
        await page.evaluate(
          "window.print = () => { document.documentElement.dataset.printRequested = 'yes' }",
        );
        await files.getByTestId("button-print-preview").click();
        await expect(page.locator("html")).toHaveAttribute("data-print-requested", "yes");
        const printed = await browserPrint(page);
        assert.equal(printed.split("\f").length, 1, "The sign-off fits on the same page");
        assert.match(printed, /Prepared with Valo/);
        assert.match(exportedPdfText, /Prepared with Valo/);
        assert.doesNotMatch(printed, /\bdraft\b|Your own document|From your answers|Added by Valo/i);
        assert.doesNotMatch(exportedPdfText, /INCOMPLETE DRAFT/);
        for (const term of [
          "₦30,000.00",
          "₦45,001.50",
          "Test deposit",
          "Synthetic producers",
          "Prepared by Example author",
        ]) {
          assert.ok(xml.includes(term), term);
          assert.ok(printed.replace(/\s+/g, "").includes(term.replace(/\s+/g, "")), term);
          assert.ok(exportedPdfText.replace(/\s+/g, "").includes(term.replace(/\s+/g, "")), term);
        }
        assert.ok(!xml.includes("INCOMPLETE DRAFT"));
        assert.deepEqual([...desktop.errors, ...desktop.unknown, ...api.refused()], []);
        assert.equal(api.made.length, 0);
      } finally {
        await api.closePage(desktop.close);
      }
      const statementView = await open(390);
      try {
        const page = statementView.page;
        await ready(page);
        const row = page.getByTestId("sales-record");
        await row.locator(":scope > summary").click();
        const form = page.getByTestId("sales-form");
        const record = async (cash: string, withheld: string, ref: string) => {
          await row.getByRole("button", { name: "Record payment", exact: true }).click();
          if (cash) await form.getByLabel("Amount received").fill(cash);
          await form.getByLabel("Payment reference").fill(ref);
          await form.getByText("Withholding tax (WHT) deducted by customer", { exact: false }).click();
          await form.getByLabel("WHT deducted").fill(withheld);
          if (!cash) await expect(form.getByLabel("Payment method")).toBeDisabled();
          await form.getByTestId("sales-save").click();
          await expect(row).toContainText(ref);
        };
        await record("10000", "1000", "Mixed deposit");
        await record("", "4000", "Withholding only");
        await expect(row).toContainText("WHT credit WHT-");
        await expect(row).toContainText("Outstanding ₦30,001.50");
        await expect(row.getByRole("link", { name: "Open receipt" })).toHaveCount(1);
        await expect(row.getByRole("button", { name: "Create editable receipt" })).toHaveCount(1);
        await expect(row.getByRole("button", { name: "Reverse entry" })).toHaveCount(3);
        await row.getByRole("button", { name: "Customer statement" }).click();
        const statement = page.getByTestId("customer-statement");
        await expect(statement.getByText("Received ₦40,000.00", { exact: true })).toBeVisible();
        await expect(statement.getByText("WHT withheld ₦5,000.00", { exact: true })).toBeVisible();
        await expect(statement.getByText("Outstanding", { exact: true }).locator("..")).toContainText(
          "₦30,001.50",
        );
        await expect(statement.getByText(/^WHT credit/)).toHaveCount(2);
        await expect(statement.getByText(/^Receipt /)).toHaveCount(2);
        assert.deepEqual([...statementView.errors, ...statementView.unknown, ...api.refused()], []);
        assert.equal(api.made.length, 0);
      } finally {
        await api.closePage(statementView.close);
      }
    } finally {
      if (previous === undefined) delete process.env.VALO_TRUSTED_ORIGIN;
      else process.env.VALO_TRUSTED_ORIGIN = previous;
      await app.close();
    }
  },
);
