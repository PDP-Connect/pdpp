// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import { runInNewContext } from "node:vm";
import { stopEvidence, stopOutcomeOf } from "../src/harness/case-stop.ts";
import { OwnerPageRefusal, ownerPageNotice, readOwnerPageNotice } from "../src/harness/owner-page-notice.ts";
import { ProductAnswer } from "../src/harness/product-answer.ts";
import { publishedFailure } from "../src/harness/published-failure.ts";
import { stepped } from "../src/tests/selection-resolution.ts";
import { openedByOwner } from "../src/tests/authorization-family-review.ts";

const attrs = {
  refusalCodeAttribute: "data-pdpp-error-code",
  refusalStageAttribute: "data-pdpp-stage",
  refusalKindAttribute: "data-pdpp-failure-kind",
  refusalStatusAttribute: "data-pdpp-http-status",
};

type Elements = ReadonlyArray<Readonly<Record<string, string>>>;
function page(elements: Elements, reads: string[] = []) {
  return async (expression: string): Promise<unknown> => runInNewContext(expression, {
    getComputedStyle: () => ({ visibility: "visible" }),
    document: {
      querySelectorAll: (selector: string) => {
        assert.equal(selector, '[data-refusal], [data-error]');
        return elements.map((values) => ({
          getClientRects: () => values.hidden === "true" ? [] : [{}],
          hasAttribute: (name: string) => Object.hasOwn(values, name),
          getAttribute: (name: string) => {
            reads.push(name);
            return values[name] ?? null;
          },
        }));
      },
    },
  });
}

test("reads four configured values from the one matched notice and never reads arbitrary attributes", async () => {
  const reads: string[] = [];
  const error = await readOwnerPageNotice(page([
    { "data-pdpp-stage": "unrelated", "data-pdpp-http-status": "499" },
    { "data-pdpp-error-code": "temporarily_unavailable", "data-pdpp-stage": "owner-token", "data-pdpp-failure-kind": "http", "data-pdpp-http-status": "503", "data-private": "do not read or publish" },
  ], reads), '[data-refusal], [data-error]', attrs);
  assert.deepEqual(error, { via: "owner-page", code: "temporarily_unavailable", stage: "owner-token", kind: "http", status: 503 });
  assert.deepEqual(reads, Object.values(attrs));
});

test("does not borrow a stage or a status from a different matching element", async () => {
  const error = await readOwnerPageNotice(page([
    { "data-pdpp-error-code": "access_denied" },
    { "data-pdpp-stage": "review", "data-pdpp-http-status": "403" },
  ]), '[data-refusal], [data-error]', attrs);
  assert.deepEqual(error, { via: "owner-page", code: "access_denied" });
});

test("a hidden coded placeholder never wins over a visible notice", async () => {
  const hidden = { hidden: "true", "data-pdpp-error-code": "invalid_request" };
  const shown = { "data-pdpp-error-code": "access_denied", "data-pdpp-stage": "review" };
  assert.equal(await readOwnerPageNotice(page([hidden]), '[data-refusal], [data-error]', attrs), undefined);
  assert.deepEqual(await readOwnerPageNotice(page([hidden, shown]), '[data-refusal], [data-error]', attrs), {
    via: "owner-page", code: "access_denied", stage: "review",
  });
});

test("status must be a real integer in 100 through 599", () => {
  for (const status of [0, 99, 600, "abc", "0", "99", "600", "503.0", 503.5, " 503", Number.POSITIVE_INFINITY]) {
    assert.deepEqual(ownerPageNotice({ status, code: "temporarily_unavailable" }), { via: "owner-page", code: "temporarily_unavailable" });
  }
  for (const status of [100, "100", 599, "599"]) assert.equal(ownerPageNotice({ status }).status, Number(status));
});

test("drops oversized, non-printable and free-text fields and keeps code-only notices", async () => {
  assert.deepEqual(ownerPageNotice({ stage: "a".repeat(129), kind: "foo\nbar", code: "a phrase", private: "unused" }), { via: "owner-page" });
  assert.deepEqual(ownerPageNotice({ error: "access_denied" }), { via: "owner-page", code: "access_denied" });
  assert.deepEqual(await readOwnerPageNotice(page([{}]), '[data-refusal], [data-error]', {}), { via: "owner-page" });
  assert.equal(await readOwnerPageNotice(page([]), '[data-refusal], [data-error]', attrs), undefined);
});

test("a notice is a non-wire, not-run stop even if the page reports status 400", async () => {
  const error = new OwnerPageRefusal("issueGrant", { stage: "authorize", kind: "http", status: "400", code: "access_denied" });
  const outcome = stopOutcomeOf(error);
  assert.equal(outcome.outcome, "not-run");
  assert.deepEqual(stopEvidence(error), []);
  assert.ok(!(error instanceof ProductAnswer));
  for (const line of [publishedFailure(error), outcome.reason.text]) {
    assert.match(line, /shown on the owner's page.*reported upstream status 400.*code access_denied/u);
    assert.doesNotMatch(line, /HTTP 400/u);
  }
  const unregistered = new OwnerPageRefusal("issueGrant", {
    code: "private_extension", stage: "OpaqueOwnerMarker", kind: "OpaqueCorrelationMarker",
  });
  assert.doesNotMatch(JSON.stringify([publishedFailure(unregistered), stopOutcomeOf(unregistered)]),
    /private_extension|OpaqueOwnerMarker|OpaqueCorrelationMarker/u);
  assert.match(publishedFailure(error), /stage authorize; kind http/u);

  const review = new OwnerPageRefusal("authorization.review", error.notice);
  const stopped = await stepped("required arm", async () => { throw review; });
  assert.ok("refused" in stopped && "notice" in stopped.refused);
  assert.ok(!("status" in stopped.refused));

  const wire = new ProductAnswer("issueGrant", { status: 400, body: { error: "access_denied" } });
  assert.match(publishedFailure(wire), /HTTP 400 access_denied/u);
  assert.equal(stopEvidence(wire).length, 1);
});

test("AS-52b owner-open observation accepts only decisive document status, without manufacturing a code", async () => {
  const location = "https://broker.invalid/owner";
  const response = () => new Response(null, { status: 302, headers: { location } });
  const run = (error?: unknown) => openedByOwner({
    client: { redirectUri: "https://client.invalid/callback" },
    review: async (_url: string, _choice: unknown, _callback: unknown, documentRefusal: boolean) => {
      assert.equal(documentRefusal, true);
      if (error !== undefined) throw error;
      return { finish: async () => new Response(null) };
    },
  } as unknown as Parameters<typeof openedByOwner>[0], response());
  assert.equal(await run(new OwnerPageRefusal("authorization.review", { status: 400 }, { documentStatusObserved: true })), "refused");
  assert.equal(await run(new OwnerPageRefusal("authorization.review", { code: "invalid_request" })), "refused");
  assert.equal(await run(new ProductAnswer("authorization.review", { status: 400, body: { error: "invalid_request" } })), "refused");
  assert.equal(await run(), "reviewed");
  for (const status of [0, 200, 401, 408, 429, 503]) {
    assert.equal(await run(new OwnerPageRefusal("authorization.review", { status }, { documentStatusObserved: true })), undefined);
  }
  assert.equal(await run(new OwnerPageRefusal("authorization.review", { status: 400, code: "access_denied" }, { documentStatusObserved: true })), undefined);
  assert.equal(await run(new OwnerPageRefusal("authorization.review", { status: 400 })), undefined, "declared attribute is not a navigation status");
});
