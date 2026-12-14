// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import type { AuthorizationFamily } from "../src/harness/families/authorization.ts";
import { clientEntryExpected, entryParametersSha256 } from "../src/harness/real-client-entry.ts";
import type { RealClientEntryCapture } from "../src/harness/real-client-entry.ts";
import { createAuthorizationStandIn } from "../src/harness/standins/authorization.ts";
import { AUTHORIZATION_CASES } from "../src/tests/authorization-family.ts";
import { runLegacyFamilyAssertions } from "./legacy-outcome-kit.ts";

// Core 2514 (AS-1): the AS accepts selection requests in the RFC 9396 envelope. A deployment whose metadata sets
// `require_pushed_authorization_requests` (RFC 9126 section 5) accepts no direct request and the case sends none. Its
// client's real entry is the push and then the owner's GET with the push's `request_uri` (section 4). A product whose account page is
// the entry is such a deployment. The case reads that GET the way it reads a direct one, and does not weaken the rule: with the
// target's reader missing, or with a refused push, AS-1 is still not passed.

type Mode = "qualified" | "unread" | "different-continuation" | "refused-push";

async function runPushedOnly(mode: Mode) {
  const picked = AUTHORIZATION_CASES.find(({ caseId }) => caseId.endsWith("-rar-envelope"));
  assert.ok(picked);
  const standIn = createAuthorizationStandIn();
  const gets = new Map<Response, Request>();
  const pushes: Request[] = [];
  const family: AuthorizationFamily = {
    ...standIn,
    async request(request) {
      const url = new URL(request.url);
      if (request.url === standIn.metadataUrl) {
        const metadata = (await (await standIn.request(request)).json()) as Record<string, unknown>;
        return Response.json({ ...metadata, require_pushed_authorization_requests: true });
      }
      if (request.method === "POST" && url.pathname.endsWith("/par")) pushes.push(request);
      if (mode === "refused-push" && request.method === "POST" && url.pathname.endsWith("/par")) {
        return Response.json({ error: "invalid_request" }, { status: 400 });
      }
      const response = await standIn.request(request);
      if (request.method === "GET" && url.searchParams.has("request_uri")) gets.set(response, request);
      return response;
    },
    ...{
          async realClientEntry(response: Response) {
            if (mode === "unread") return null;
            const sent = gets.get(response);
            if (!sent) return null;
            const expected = await clientEntryExpected(sent, response);
            if (!expected) return null;
            const capture: RealClientEntryCapture = {
              provenance: "independent-signed-out-client-entry",
              method: "GET",
              requestSha256: expected.requestSha256,
              status: expected.status,
              responseSha256: expected.responseSha256,
              locationSha256: expected.locationSha256,
              surface: "sign-in-redirect",
              parametersExposure: "none",
              dataExposure: "none",
              continuation: {
                mode: "next-hop",
                parametersSha256:
                  mode === "different-continuation"
                    ? entryParametersSha256(new URLSearchParams("client_id=a-fixture&request_uri=urn:example:other"))
                    : expected.parametersSha256,
              },
            };
            return [capture];
          },
        },
  };
  const result = await runLegacyFamilyAssertions(picked, { families: { ["authorization"]: family } });
  return { as1: result.find(({ caseId }) => caseId.endsWith("@AS-1")), pushes, gets };
}

test("a deployment that requires pushed requests passes AS-1 on the client's pushed request and its owner GET", async () => {
  const { as1, pushes, gets } = await runPushedOnly("qualified");
  assert.equal(as1?.outcome, "pass");
  assert.ok(pushes.length >= 1);
  assert.equal(pushes[0]?.credentials, "omit", "the push is a back-channel request with no browser credential");
  assert.ok([...gets.values()].every((get) => get.redirect === "manual" && new URL(get.url).searchParams.has("client_id")));
});

test("a pushed-only deployment whose real entry the target did not capture leaves AS-1 not verified", async () => {
  const { as1 } = await runPushedOnly("unread");
  assert.equal(as1?.outcome, "not-verified");
  assert.match(JSON.stringify(as1), /real-signed-out-client-entry|real client entry|signed-out/u);
});

test("a pushed-only deployment that changes the owner GET's parameters fails AS-1", async () => {
  const { as1 } = await runPushedOnly("different-continuation");
  assert.equal(as1?.outcome, "fail");
});

test("a refused push is judged by the ordinary refusal of a valid control, not passed on the entry read", async () => {
  const { as1 } = await runPushedOnly("refused-push");
  assert.notEqual(as1?.outcome, "pass");
});
