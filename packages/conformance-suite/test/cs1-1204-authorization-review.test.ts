// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Authorization review cases. AS-52 counts an unregistered callback as refused
// only when the AS answers it with a client error, never a 5xx. 5.10-8 needs
// the escaped text in each sink it exercises, not several copies in one.

import assert from "node:assert/strict";
import { test } from "node:test";
import type { AuthorizationFamily } from "../src/harness/families/authorization.ts";
import { runFamilyCase } from "../src/harness/runner.ts";
import { createAuthorizationStandIn } from "../src/harness/standins/authorization.ts";
import { AUTHORIZATION_CASES } from "../src/tests/authorization-family.ts";

const caseNamed = (suffix: string) => {
  const found = AUTHORIZATION_CASES.find(({ caseId }) => caseId.endsWith(suffix));
  assert.ok(found, suffix);
  return found;
};
const entryPoints = caseNamed("/authorization-family-owner-independent-entry-points");
const inertText = caseNamed("/authorization-family-inert-client-review-text");

function withRequest(answer: (request: Request) => Response | undefined): AuthorizationFamily {
  const standIn = createAuthorizationStandIn();
  return {
    ...standIn,
    async request(request) {
      return answer(request.clone()) ?? (await standIn.request(request));
    },
  };
}

const unregistered = (request: Request) => request.url.includes("unregistered.conformance.invalid");

test("the AS-52 control passes against the stand-in", async () => {
  const result = await runFamilyCase(entryPoints, { families: { authorization: createAuthorizationStandIn() } });
  assert.equal(result.outcome, "pass", JSON.stringify(result));
});

test("AS-52 does not count a 5xx for an unregistered callback as a refusal", async () => {
  const result = await runFamilyCase(entryPoints, {
    families: {
      authorization: withRequest((request) => (unregistered(request) ? new Response("", { status: 500 }) : undefined)),
    },
  });
  assert.equal(result.outcome, "fail", JSON.stringify(result));
});

test("AS-52 still counts a 4xx for an unregistered callback as a refusal", async () => {
  const result = await runFamilyCase(entryPoints, {
    families: {
      authorization: withRequest((request) =>
        unregistered(request) ? new Response("<p>Unknown redirect</p>", { status: 400 }) : undefined
      ),
    },
  });
  assert.equal(result.outcome, "pass", JSON.stringify(result));
});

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

test("5.10-8 passes against the stand-in", async () => {
  const result = await runFamilyCase(inertText, { families: { authorization: createAuthorizationStandIn() } });
  assert.equal(result.outcome, "pass", JSON.stringify(result));
});

test("5.10-8 does not pass when only one sink carries the escaped text, however often", async () => {
  const escaped = "Fiction &amp; &lt;history&gt;";
  const result = await runFamilyCase(inertText, {
    families: { authorization: withHtml(`<h1>${escaped}</h1><p>${escaped}</p><p>${escaped}</p><p>${escaped}</p>`) },
  });
  assert.equal(result.outcome, "fail", JSON.stringify(result));
});

const promptNoneError = () => {
  const location = new URL("https://client.conformance.invalid/callback");
  location.searchParams.set("error", "login_required");
  location.searchParams.set("state", "synthetic-authorization-state");
  return new Response("", { status: 500, headers: { location: location.href } });
};

test("AS-52 does not pass a prompt=none 500 that carries a login_required Location", async () => {
  const result = await runFamilyCase(entryPoints, {
    families: {
      authorization: withRequest((request) =>
        new URL(request.url).searchParams.get("prompt") === "none" ? promptNoneError() : undefined
      ),
    },
  });
  assert.equal(result.outcome, "fail", JSON.stringify(result));
});
