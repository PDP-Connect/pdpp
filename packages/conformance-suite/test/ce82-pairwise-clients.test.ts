// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Core 1429 (7.4-1, 7.4-2): the run's two registered clients are compared on the identifiers each is served.
// Two clients served the same subject or instance handle is a Fail; distinct ones are a Pass; one client's own
// identifiers must stay the same across its grants.

import assert from "node:assert/strict";
import { test } from "node:test";
import type { AuthorizationFamily, AuthorizationFault } from "../src/harness/families/authorization.ts";
import { runFamilyAssertions } from "../src/harness/runner.ts";
import { createAuthorizationStandIn } from "../src/harness/standins/authorization.ts";
import { AUTHORIZATION_CASES } from "../src/tests/authorization-family.ts";

const SHARED_HANDLE = /instance handle issued to the first client/u;

interface Grant {
  streams?: { instance_ids?: string[] }[];
  subject?: { id?: string };
}

function standIn(fault?: AuthorizationFault): AuthorizationFamily {
  const stand = createAuthorizationStandIn();
  stand.fault(fault);
  return stand;
}

const isToken = (request: Request) => request.method === "POST" && new URL(request.url).pathname === "/token";

/** The stand-in with the grant of the nth successful token response (1-based) changed. */
function changingGrant(nth: number, change: (grant: Grant, seen: Grant[]) => void): AuthorizationFamily {
  const base = standIn();
  const seen: Grant[] = [];
  let tokens = 0;
  return {
    ...base,
    request: async (request) => {
      const response = await base.request(request);
      if (!(isToken(request) && response.status === 200)) {
        return response;
      }
      tokens += 1;
      const body = (await response.json()) as { authorization_details?: { grant?: Grant }[] };
      const grant = body.authorization_details?.[0]?.grant;
      if (grant) {
        if (tokens === nth) {
          change(grant, seen);
        }
        seen.push(structuredClone(grant));
      }
      return new Response(JSON.stringify(body), { status: 200, headers: response.headers });
    },
  };
}

async function outcome(recordId: string, family: AuthorizationFamily) {
  const testCase = AUTHORIZATION_CASES.find(({ caseId }) => caseId.startsWith("AS-29a/authorization-family-"));
  assert.ok(testCase);
  const results = await runFamilyAssertions(testCase, { families: { authorization: family } });
  const own = results.find(({ caseId }) => caseId.endsWith(`@${recordId}`));
  assert.ok(own, recordId);
  return own;
}

test("7.4-1 and 7.4-2 pass when the two clients are served distinct identifiers and each keeps its own", async () => {
  assert.equal((await outcome("7.4-1", standIn())).outcome, "pass");
  assert.equal((await outcome("7.4-2", standIn())).outcome, "pass");
});

test("7.4-1 fails when two clients are served the same instance handle for one instance", async () => {
  // Grants arrive: first client, first client again, second client. The second client gets the first client's handle.
  const family = changingGrant(3, (grant, seen) => {
    const stream = grant.streams?.[0];
    if (stream) {
      stream.instance_ids = seen[0]?.streams?.[0]?.instance_ids ?? [];
    }
  });
  const result = await outcome("7.4-1", family);
  assert.equal(result.outcome, "fail", JSON.stringify(result));
  assert.match(JSON.stringify(result), SHARED_HANDLE);
});

test("7.4-1 fails when two clients are served the same subject.id", async () => {
  assert.equal((await outcome("7.4-1", standIn("AS-29a"))).outcome, "fail");
});

test("7.4-2 fails when a client's instance handle changes between its grants, and 7.4-1 is not blamed", async () => {
  const family = changingGrant(2, (grant) => {
    const stream = grant.streams?.[0];
    if (stream) {
      stream.instance_ids = ["handle-changed-between-grants"];
    }
  });
  assert.equal((await outcome("7.4-2", family)).outcome, "fail");
  assert.equal((await outcome("7.4-1", family)).outcome, "pass");
});
