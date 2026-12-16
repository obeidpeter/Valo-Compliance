import assert from "node:assert/strict";
import test from "node:test";
import { safeExternalHref, safeInternalHref } from "./safe-href";

test("external links drawn from saved data allow only credential-free https URLs (SEC-003)", () => {
  assert.equal(safeExternalHref("https://www.cac.gov.ng"), "https://www.cac.gov.ng");
  assert.equal(safeExternalHref("https://www.cac.gov.ng/"), "https://www.cac.gov.ng/");
  assert.equal(safeExternalHref("https://www.cac.gov.ng/resources/"), "https://www.cac.gov.ng/resources/");
  assert.equal(
    safeExternalHref("  https://ndpc.gov.ng/Files/NDPA.pdf?v=1#page=2  "),
    "https://ndpc.gov.ng/Files/NDPA.pdf?v=1#page=2",
  );
  for (const unsafe of [
    "",
    "   ",
    null,
    undefined,
    "javascript:alert(1)",
    "JAVASCRIPT:alert(1)",
    "java\tscript:alert(1)",
    "data:text/html,<script>alert(1)</script>",
    "vbscript:msgbox(1)",
    "http://www.cac.gov.ng/",
    "file:///etc/passwd",
    "//www.cac.gov.ng/",
    "https://user@www.cac.gov.ng/",
    "https://user:pass@www.cac.gov.ng/",
    "https://www.cac.gov.ng/\r\nSet-Cookie: a=1",
    "/workspace/documents",
  ]) {
    assert.equal(safeExternalHref(unsafe), undefined, String(unsafe));
  }
});

test("internal links allow only root-relative paths and in-page fragments", () => {
  assert.equal(safeInternalHref("/library/invoice"), "/library/invoice");
  assert.equal(safeInternalHref("#private-exports"), "#private-exports");
  for (const unsafe of [
    "",
    null,
    undefined,
    "//evil.example/phish",
    "https://evil.example/",
    "javascript:alert(1)",
    "/path\\..\\secret",
    "/path\nheader",
  ]) {
    assert.equal(safeInternalHref(unsafe), undefined, String(unsafe));
  }
});
