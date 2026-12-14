// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import type { AuthorizationFamily } from "../src/harness/families/authorization.ts";
import { createAuthorizationStandIn } from "../src/harness/standins/authorization.ts";
import { AUTHORIZATION_CASES } from "../src/tests/authorization-family.ts";
import { runLegacyFamilyAssertions } from "./legacy-outcome-kit.ts";

// Core 1236 (Authorization privacy boundary): requests that differ only in protected owner state get "equivalent
// pre-authentication status, response structure, redirects, headers, and transaction-state behavior". It states no status
// code for the entry and no single-use rule for a request URI. A deployment whose entry is a sign-in page (an account page)
// answers the owner's GET with a redirect that is not 302 and answers a reload of that page the same way, so the case
// judges the equivalence of those answers and not their literal value.

/**
 * The stand-in's authorization endpoint as a sign-in page would answer it: the owner's GET with a request URI is sent on
 * with `status`, and a second GET of the same request URI is answered as the first was (a reload sends the owner on again).
 */
async function judged(status: number, reload: (url: string, first: Response) => Response | undefined = () => undefined) {
  const probe = AUTHORIZATION_CASES.find(({ caseId }) => caseId.endsWith("-owner-independent-entry-points"));
  assert.ok(probe);
  const base = createAuthorizationStandIn();
  const opened = new Map<string, Response>();
  const family: AuthorizationFamily = {
    ...base,
    async request(request) {
      const url = new URL(request.url);
      if (request.url === base.metadataUrl) {
        const metadata = (await (await base.request(request)).json()) as Record<string, unknown>;
        return Response.json({ ...metadata, require_pushed_authorization_requests: true });
      }
      if (request.method === "GET" && url.searchParams.has("request_uri")) {
        const first = opened.get(request.url);
        if (first) {
          return reload(request.url, first) ?? new Response(null, { status, headers: first.headers });
        }
        const answer = await base.request(request);
        const sent = new Response(answer.body, { status: answer.status === 302 ? status : answer.status, headers: answer.headers });
        opened.set(request.url, sent.clone());
        return sent;
      }
      return base.request(request);
    },
  };
  const verdicts = await runLegacyFamilyAssertions(probe, { families: { authorization: family } });
  return Object.fromEntries(verdicts.map(({ caseId, outcome }) => [caseId.split("@").at(-1), outcome]));
}

test("a sign-in redirect that is not 302, answered again on a reload, does not fail AS-52", async () => {
  const result = await judged(307);
  assert.equal(result["AS-52a"], "pass");
  assert.equal(result["AS-52b"], "pass");
  assert.equal(result["AS-52c"], "pass");
});

test("an entry that answers a reload by owner state still fails AS-52", async () => {
  // Every second request URI's reload is refused: the client sees a difference between two otherwise equal requests.
  let reloads = 0;
  const result = await judged(307, (_url, first) => {
    reloads += 1;
    return reloads % 2 === 0 ? new Response(null, { status: 410 }) : new Response(null, { status: 307, headers: first.headers });
  });
  assert.notEqual(result["AS-52a"], "pass");
});
