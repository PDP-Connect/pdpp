// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The resolved-views-and-frozen-sort case judges each record it cites from one issuance exchange. These
// tests show that the clean stand-in passes every cited record and that a seeded fault in the issued grant
// fails the records that fault would break.

import assert from "node:assert/strict";
import { test } from "node:test";
import { ProductAnswer } from "../src/harness/product-answer.ts";
import type { AuthorizationFamily } from "../src/harness/families/authorization.ts";
import {
  SELECTION_FIXTURE as FIXTURE,
  DECLARATION_SELECTION_FIXTURE as SEEDS,
} from "../src/harness/selection-fixture.ts";
import { createAuthorizationStandIn } from "../src/harness/standins/authorization.ts";
import { AUTHORIZATION_CASES } from "../src/tests/authorization-family.ts";
import { runLegacyFamilyAssertions } from "./legacy-outcome-kit.ts";

const CASE_ID = "AS-13a/authorization-family-resolved-views-and-frozen-sort";
const RECORDS = [
  "AS-13a",
  "AS-13b",
  "5.3-4",
  "7-1401-4",
  "7-1399-5",
  "7-1400-4",
  "7-1400-5",
  "6.11-7",
  "6.11-8",
  "6.11-13",
  "8.3-9",
  "7.2-2",
] as const;

interface Grant {
  streams?: Record<string, unknown>[];
}
interface TokenBody {
  authorization_details?: { grant?: Grant }[];
}

const isToken = (request: Request) => request.method === "POST" && new URL(request.url).pathname === "/token";

/** The cursor each date and date-time seed freezes as its sort field. */
const CURSOR_OF: Readonly<Record<string, string>> = {
  [SEEDS.dates.stream]: SEEDS.dates.cursor,
  [SEEDS.instants.stream]: SEEDS.instants.cursor,
};

/** A target whose token responses carry the grant rows that `change` returns, everything else unchanged. */
function rewritingGrants(
  change: (row: Record<string, unknown>) => Record<string, unknown>,
  base: AuthorizationFamily = createAuthorizationStandIn()
): AuthorizationFamily {
  return {
    ...base,
    request: async (request) => {
      const response = await base.request(request);
      if (!(isToken(request) && response.status === 200)) {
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

/** Each cited record's outcome for the case, keyed by record id. */
async function outcomes(family: AuthorizationFamily): Promise<Record<string, string>> {
  const testCase = AUTHORIZATION_CASES.find(({ caseId }) => caseId === CASE_ID);
  assert.ok(testCase, CASE_ID);
  const results = await runLegacyFamilyAssertions(testCase, { families: { authorization: family } });
  return Object.fromEntries(
    RECORDS.map((id) => {
      const own = results.find(({ caseId }) => caseId.endsWith(`@${id}`));
      assert.ok(own, id);
      return [id, own.outcome];
    })
  );
}

function assertAll(found: Record<string, string>, expected: string, ids: readonly string[] = RECORDS) {
  for (const id of ids) {
    assert.equal(found[id], expected, id);
  }
}

test("the clean stand-in passes every record the case cites", async () => {
  assertAll(await outcomes(createAuthorizationStandIn()), "pass");
});

test("AS-13a fault: a view grant without sort_field fails the frozen-sort records", async () => {
  const stand = createAuthorizationStandIn();
  stand.fault("AS-13a");
  assertAll(await outcomes(stand), "fail", ["5.3-4", "7-1401-4"]);
});

test("a field-list grant that omits the cursor but carries sort_field fails 7-1401-4", async () => {
  const family = rewritingGrants((row) => {
    const cursor = CURSOR_OF[String(row.name)];
    const fields = Array.isArray(row.fields) ? row.fields : [];
    return cursor !== undefined && !fields.includes(cursor) && !("sort_field" in row)
      ? { ...row, sort_field: cursor }
      : row;
  });
  assertAll(await outcomes(family), "fail", ["7-1401-4"]);
});

test("a grant whose fields leave out the required floor fails the inclusion records", async () => {
  const family = rewritingGrants((row) =>
    Array.isArray(row.fields) ? { ...row, fields: row.fields.filter((field) => field !== FIXTURE.floor) } : row
  );
  assertAll(await outcomes(family), "fail", ["7-1399-5", "7-1400-5", "6.11-7"]);
});

test("a grant whose required_fields differ from the retained floor fails 7-1400-4 and 6.11-8", async () => {
  const family = rewritingGrants((row) => ({ ...row, required_fields: [FIXTURE.minimum] }));
  assertAll(await outcomes(family), "fail", ["7-1400-4", "6.11-8"]);
});

test("a grant without required_fields fails the records that require it in every StreamGrant", async () => {
  const family = rewritingGrants(({ required_fields: _floor, ...row }) => row);
  assertAll(await outcomes(family), "fail", ["6.11-8", "8.3-9", "7.2-2"]);
});

test("a grant whose resolved fields are empty fails 6.11-13", async () => {
  const family = rewritingGrants((row) => ({ ...row, fields: [] }));
  assertAll(await outcomes(family), "fail", ["6.11-13"]);
});

test("an access token without a Core grant cannot decide fields, floors or sort", async () => {
  const standIn = createAuthorizationStandIn();
  const legacy: AuthorizationFamily = {
    ...standIn,
    request: async (request) => {
      const response = await standIn.request(request);
      if (!(isToken(request) && response.status === 200)) {
        return response;
      }
      const body = (await response.json()) as TokenBody;
      const details = body.authorization_details?.map(({ grant: _grant, ...rest }) => rest);
      return Response.json({ ...body, authorization_details: details }, { headers: response.headers });
    },
  };
  assertAll(await outcomes(legacy), "not-verified");
});

const failing = (found: Record<string, string>) => RECORDS.filter((id) => found[id] === "fail");

test("a view grant without sort_field fails only the sort records, not the floor, fields or presence records", async () => {
  const stand = createAuthorizationStandIn();
  stand.fault("AS-13a");
  assert.deepEqual(failing(await outcomes(stand)), ["AS-13b", "5.3-4", "7-1401-4"]);
});

// AS-13a also judges the stored `fields` and `required_fields` of a resolved view, so it shares those two faults.
test("a grant whose fields leave out the floor fails only the inclusion records and the view's own stored fields", async () => {
  const family = rewritingGrants((row) =>
    Array.isArray(row.fields) ? { ...row, fields: row.fields.filter((field) => field !== FIXTURE.floor) } : row
  );
  const found = await outcomes(family);
  assert.deepEqual(failing(found), ["AS-13a", "7-1399-5", "7-1400-5", "6.11-7"]);
});

test("a grant whose required_fields differ from the floor fails only the floor-stored records and AS-13a", async () => {
  const family = rewritingGrants((row) => ({ ...row, required_fields: [FIXTURE.minimum] }));
  assert.deepEqual(failing(await outcomes(family)), ["AS-13a", "7-1400-4", "6.11-8", "8.3-9"]);
});

test("a grant that keeps its view name fails only the view-resolution record", async () => {
  const family = rewritingGrants((row) => ({ ...row, view: "chronological" }));
  assert.deepEqual(failing(await outcomes(family)), ["AS-13a"]);
});

/** A target whose owner review declines every request that names a suggested view (Core 916), and answers the rest as the stand-in does. */
function decliningViews(base: AuthorizationFamily = createAuthorizationStandIn()): AuthorizationFamily {
  const viewHandles = new Set<string>();
  return {
    ...base,
    request: async (request) => {
      const response = await base.request(request);
      const handle = URL.parse(response.headers.get("location") ?? "", "https://as.invalid")?.searchParams.get("request");
      if (handle && JSON.stringify([request.url, request.body ?? ""]).includes("view")) {
        viewHandles.add(handle);
      }
      return response;
    },
    review: async (location, choice) => {
      const handle = URL.parse(location, "https://as.invalid")?.searchParams.get("request");
      if (handle && viewHandles.has(handle)) {
        throw new ProductAnswer("authorization.review", { status: 400, body: { error: "access_denied" } });
      }
      return base.review ? base.review(location, choice) : null;
    },
  };
}

test("a review that declines the suggested views leaves the sort and floor records decided and AS-13a not applicable", async () => {
  const found = await outcomes(decliningViews());
  assert.equal(found["AS-13a"], "not-applicable");
  assertAll(found, "pass", RECORDS.filter((id) => id !== "AS-13a"));
});

test("with the views declined, a field-list grant that includes the cursor but freezes no sort field still fails the sort records", async () => {
  const family = rewritingGrants(
    ({ sort_field: _sort, ...row }) => row,
    decliningViews()
  );
  const found = await outcomes(family);
  assert.equal(found["AS-13a"], "not-applicable");
  assert.deepEqual(failing(found), ["AS-13b", "5.3-4", "7-1401-4"]);
});
