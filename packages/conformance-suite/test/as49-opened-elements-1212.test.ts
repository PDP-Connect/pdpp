// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

// AS-49 (Core 2565): every display value and client-authored value renders safely for its output context. A page that
// escapes `&` but leaves `<` raw hides the exact value from a plain search, yet its markup still becomes an element.
import assert from "node:assert/strict";
import { test } from "node:test";
import type { AuthorizationFamily } from "../src/harness/families/authorization.ts";
import { createAuthorizationStandIn } from "../src/harness/standins/authorization.ts";
import { AUTHORIZATION_CASES } from "../src/tests/authorization-family.ts";
import { openedElementNames } from "../src/tests/consent-artifact.ts";
import { runLegacyFamilyCase } from "./legacy-outcome-kit.ts";

const found = AUTHORIZATION_CASES.find(({ caseId }) => caseId.endsWith("/authorization-family-inert-declaration-review-text"));
assert.ok(found);
const inert = found;

function withHtml(html: string): AuthorizationFamily {
  const standIn = createAuthorizationStandIn();
  const { review } = standIn;
  assert.ok(review);
  return {
    ...standIn,
    async review(location, choice) {
      const observed = await review(location, choice);
      return observed && { ...observed, renderedHtml: html };
    },
  };
}

const ESCAPED = [
  "Fiction &amp; &lt;history&gt;",
  "Reader &amp; &lt;Club&gt;",
  "Purpose &amp; &lt;description&gt;",
  "A promise &amp; &lt;note&gt;",
];
const page = (sinks: readonly string[]) => sinks.map((text) => `<p>${text}</p>`).join("");

test("AS-49 passes a page that escapes every sink", async () => {
  const result = await runLegacyFamilyCase(inert, { families: { authorization: withHtml(page(ESCAPED)) } });
  assert.equal(result.outcome, "pass", JSON.stringify(result));
});

test("AS-49 fails a sink that escaped the ampersand but opened its markup as an element", async () => {
  const partly = [...ESCAPED.slice(0, 3), "A promise &amp; <note>"];
  const result = await runLegacyFamilyCase(inert, { families: { authorization: withHtml(page(partly)) } });
  assert.equal(result.outcome, "fail", JSON.stringify(result));
});

test("AS-49 keeps markup inside a quoted attribute value as data", async () => {
  // DOM serialization leaves `<` raw inside an attribute value; a parser reads it as part of the value, not a tag.
  const html = `${page(ESCAPED)}<span title="A promise &amp; <note>">claim</span>`;
  const result = await runLegacyFamilyCase(inert, { families: { authorization: withHtml(html) } });
  assert.equal(result.outcome, "pass", JSON.stringify(result));
});

test("openedElementNames reads tags, not attribute values, comments or scripts", () => {
  const names = openedElementNames('<div title="<b>"><!-- <i> --><script>"<u>"</script><Note>x</Note></div>');
  assert.deepEqual([...names].sort(), ["div", "note"]);
});
