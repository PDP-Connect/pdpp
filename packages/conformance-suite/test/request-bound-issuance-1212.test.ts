// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// AS-24a and AS-13b read each issued grant against the request that produced it. These tests run the cases
// against the stand-in and show that a grant answering a different request fails, where a pair-level check passed.

import assert from "node:assert/strict";
import { test } from "node:test";
import type { AuthorizationFamily } from "../src/harness/families/authorization.ts";
import {
  SELECTION_FIXTURE as FIXTURE,
  DECLARATION_SELECTION_FIXTURE as SEEDS,
} from "../src/harness/selection-fixture.ts";
import { createAuthorizationStandIn } from "../src/harness/standins/authorization.ts";
import { AUTHORIZATION_CASES } from "../src/tests/authorization-family.ts";
import { runLegacyFamilyAssertions } from "./legacy-outcome-kit.ts";

type Row = Record<string, unknown>;
interface TokenBody {
  authorization_details?: { grant?: { streams?: Row[] } }[];
}

/** A target whose token responses carry the grant rows that `change` returns, everything else unchanged. */
function rewritingGrants(change: (row: Row) => Row): AuthorizationFamily {
  const base = createAuthorizationStandIn();
  return {
    ...base,
    request: async (request) => {
      const response = await base.request(request);
      const token = request.method === "POST" && new URL(request.url).pathname === "/token";
      if (!(token && response.status === 200)) {
        return response;
      }
      const body = (await response.json()) as TokenBody;
      for (const detail of body.authorization_details ?? []) {
        if (detail.grant?.streams) {
          detail.grant.streams = detail.grant.streams.map(change);
        }
      }
      return new Response(JSON.stringify(body), { status: 200, headers: response.headers });
    },
  };
}

async function outcome(caseId: string, record: string, family: AuthorizationFamily) {
  const testCase = AUTHORIZATION_CASES.find((entry) => entry.caseId === caseId);
  assert.ok(testCase, caseId);
  const results = await runLegacyFamilyAssertions(testCase, { families: { authorization: family } });
  const own = results.find((result) => result.caseId.endsWith(`@${record}`));
  assert.ok(own, record);
  return own.outcome;
}

const AS24 = AUTHORIZATION_CASES.find((entry) => entry.caseId.startsWith("AS-24a/"))?.caseId ?? "";
const AS13 = "AS-13a/authorization-family-resolved-views-and-frozen-sort";

test("AS-24a passes on the clean stand-in", async () => {
  assert.equal(await outcome(AS24, "AS-24a", createAuthorizationStandIn()), "pass");
});

test("AS-24a fails when an approval issues the other approval's selection", async () => {
  const sameSelection = rewritingGrants((row) =>
    row.name === FIXTURE.stream ? { ...row, fields: [FIXTURE.floor, FIXTURE.minimum] } : row
  );
  assert.equal(await outcome(AS24, "AS-24a", sameSelection), "fail");
});

test("AS-13b passes on the clean stand-in", async () => {
  assert.equal(await outcome(AS13, "AS-13b", createAuthorizationStandIn()), "pass");
});

test("AS-13b fails when each non-temporal cursor grant answers the other request", async () => {
  const { stream, cursor } = SEEDS.cursorOnly;
  const swapped = rewritingGrants((row) => {
    if (row.name !== stream || !Array.isArray(row.fields)) {
      return row;
    }
    const fields = row.fields.includes(cursor) ? row.fields.filter((field) => field !== cursor) : [...row.fields, cursor];
    return { ...row, fields };
  });
  assert.equal(await outcome(AS13, "AS-13b", swapped), "fail");
});
