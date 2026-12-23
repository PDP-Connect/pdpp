import assert from "node:assert/strict";
import { test } from "node:test";
import { unapprovedLogoVerdict } from "../src/tests/authorization-family-review.ts";

test("only the specified logo URL is an observed request, not a sibling asset", () => {
  const logo = "https://assets.example.invalid/logo.svg";
  const html = "<html><main>Final review</main></html>";
  const base = { complete: true, logoPolicy: "denied" as const, visibleIconUrl: null };
  assert.notEqual(unapprovedLogoVerdict(html, logo, { ...base, requestedUrls: ["https://assets.example.invalid/favicon.ico"] }).outcome, "fail");
  assert.equal(unapprovedLogoVerdict(html, logo, { ...base, requestedUrls: [logo] }).outcome, "fail");
  assert.equal(unapprovedLogoVerdict(html, logo, { ...base, complete: false, requestedUrls: [logo] }).outcome, "fail");
});
